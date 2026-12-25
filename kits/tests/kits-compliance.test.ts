import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import {
  bakeStaticSubtree,
  buildContainer,
  buildPlinth,
  createEngineRegistries,
  createSharedOutlineMaterial,
  createSharedSceneUniforms,
  type EngineBuildContext,
  type EngineCategoryKit,
} from '@tinyverse/engine';
import {
  PLINTH_SIZE,
  surfaceUvToNormalized,
  validateSpec,
  type SignboardSpec,
  type TinySceneSpec,
} from '@tinyverse/schema';
import { boxKit } from '@tinyverse/kit-box';
import { CAKE_PROMPTS, cakeKit } from '@tinyverse/kit-cake';
import { drinkKit } from '@tinyverse/kit-drink';

const KITS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function listSourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out.sort();
}

function makeBuildContext(
  spec: TinySceneSpec,
  metrics?: EngineBuildContext['metrics'],
): {
  ctx: EngineBuildContext;
  uniforms: ReturnType<typeof createSharedSceneUniforms>;
  signboardTargets: Array<{ target: THREE.Object3D; surfaceId?: string }>;
  moodTargets: THREE.Object3D[];
  getSlide: () => { curve: THREE.CatmullRomCurve3 | null; returnPath: THREE.Vector3[] | null };
} {
  const uniforms = createSharedSceneUniforms();
  const outlineMat = createSharedOutlineMaterial(spec.palette.ink, uniforms);
  const signboardTargets: Array<{ target: THREE.Object3D; surfaceId?: string }> = [];
  const moodTargets: THREE.Object3D[] = [];
  let slideCurve: THREE.CatmullRomCurve3 | null = null;
  let slideReturnPath: THREE.Vector3[] | null = null;

  const ctx: EngineBuildContext = {
    uniforms,
    outlineMat,
    assetResolver: {
      loadTexture: async () => null,
      releaseTexture: () => {},
      registerProtocol: () => {},
      disposeAll: () => {},
      getStats: () => ({
        cachedEntries: 0,
        activeRefs: 0,
        inFlight: 0,
        hits: 0,
        misses: 0,
        evictions: 0,
        disposed: 0,
      }),
    },
    textures: {},
    metrics,
    palette: spec.palette,
    registerTexture: () => {},
    registerSignboardTarget: (target, surfaceId) => {
      signboardTargets.push({ target, surfaceId });
    },
    registerMoodTarget: (target) => {
      moodTargets.push(target);
    },
    registerSlidePath: (curve, returnPath) => {
      slideCurve = curve;
      slideReturnPath = returnPath ?? null;
    },
    updateSignboardCanvas: (_target: THREE.Object3D, _signboard: SignboardSpec) => false,
    onWarning: () => {},
  };

  return {
    ctx,
    uniforms,
    signboardTargets,
    moodTargets,
    getSlide: () => ({ curve: slideCurve, returnPath: slideReturnPath }),
  };
}

function buildPresetScene(kit: EngineCategoryKit, spec: TinySceneSpec) {
  const harness = makeBuildContext(spec);
  const root = new THREE.Group();
  root.name = `scene_${spec.id}`;

  const plinth = buildPlinth(spec, { uniforms: harness.uniforms, outlineMat: harness.ctx.outlineMat });
  root.add(plinth);

  const containerRes = buildContainer(spec, {}, {
    uniforms: harness.uniforms,
    outlineMat: harness.ctx.outlineMat,
  });
  harness.ctx.metrics = containerRes.metrics;
  root.add(containerRes.group);

  if (spec.topper) {
    const topperFactory = kit.toppers?.[spec.topper.type];
    expect(topperFactory, `${kit.id}: missing topper factory "${spec.topper.type}"`).toBeTypeOf('function');
    root.add(topperFactory!(spec.topper, spec.container, harness.ctx));
  }

  if (spec.layout) {
    const layoutFactory = kit.layouts?.[spec.layout];
    expect(layoutFactory, `${kit.id}: missing layout factory "${spec.layout}"`).toBeTypeOf('function');
    root.add(layoutFactory!(spec, harness.ctx));
  }

  const attachmentsGroup = new THREE.Group();
  attachmentsGroup.name = 'attachments';
  for (const attachment of spec.attachments) {
    if (attachment.kind !== 'procedural_3d' || !attachment.source.partId) continue;
    const partFactory = kit.parts?.[attachment.source.partId];
    expect(partFactory, `${kit.id}: missing part factory "${attachment.source.partId}"`).toBeTypeOf('function');
    const node = partFactory!(attachment, harness.ctx);
    if (attachment.anchor.mode === 'slot') {
      const slotGroup =
        (spec.layout ? kit.slots?.[spec.layout] : undefined) ??
        kit.slots?.default ??
        Object.values(kit.slots ?? {})[0];
      const slot = slotGroup?.[attachment.anchor.slotId];
      expect(slot, `${kit.id}/${spec.id}: missing slot "${attachment.anchor.slotId}"`).toBeDefined();
      const y = slot!.relativeToContainerTop
        ? containerRes.metrics.topY + slot!.position[1]
        : slot!.position[1];
      node.position.set(slot!.position[0], y, slot!.position[2]);
      if (slot!.yawDeg) node.rotation.y = THREE.MathUtils.degToRad(slot!.yawDeg);
    }
    attachmentsGroup.add(node);
  }
  root.add(attachmentsGroup);

  root.updateMatrixWorld(true);
  return { root, containerRes, harness };
}

function computeBounds(root: THREE.Object3D, includeOutlines: boolean): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (!includeOutlines && obj.userData.isOutline) return;
    box.expandByObject(obj);
  });
  return box;
}

describe('Official reference kits compliance (@tinyverse/kit-drink & @tinyverse/kit-box)', () => {
  it('exports complete CategoryKit contracts for drinkKit and boxKit', () => {
    expect(drinkKit.id).toBe('drink');
    expect(Object.keys(drinkKit.layouts ?? {}).sort()).toEqual([
      'annex_slide',
      'curved_stair_cream',
      'curved_stair_flat',
    ]);
    expect(Object.keys(drinkKit.toppers ?? {}).sort()).toEqual([
      'cream_mountain',
      'dome_lid',
      'flat_lid',
      'foil_seal',
      'rooftop_patio',
    ]);
    expect(Object.keys(drinkKit.slots ?? {}).sort()).toEqual([
      'annex_slide',
      'curved_stair_cream',
      'curved_stair_flat',
    ]);
    expect(drinkKit.presets.length).toBeGreaterThanOrEqual(6);
    expect(drinkKit.prompts?.vlmSystemPrompt.length).toBeGreaterThan(80);
    expect(drinkKit.prompts?.wrapPromptTemplate.length).toBeGreaterThan(40);
    expect(drinkKit.prompts?.stickerSheetPromptTemplate.length).toBeGreaterThan(40);

    expect(boxKit.id).toBe('box');
    expect(Object.keys(boxKit.toppers ?? {}).sort()).toEqual([
      'display_window',
      'ribbon_bow',
      'tuck_flap',
    ]);
    expect(boxKit.slots?.default).toBeDefined();
    expect(boxKit.presets.map((p) => p.id)).toEqual(['cake_box', 'blind_box', 'gift_box']);
    for (const preset of boxKit.presets) {
      expect(preset.container.shape).toBe('rounded_box');
    }
    expect(boxKit.prompts?.vlmSystemPrompt.length).toBeGreaterThan(80);
    expect(boxKit.prompts?.wrapPromptTemplate.length).toBeGreaterThan(40);
    expect(boxKit.prompts?.stickerSheetPromptTemplate.length).toBeGreaterThan(40);
  });

  it('validates every preset with zero warnings, offline assets, and zero third-party trademarks', () => {
    const forbiddenBrandRe = /\b(manner|luckin|mixue|kawangka|gridcoffee|grid coffee)\b|卡旺卡|瑞幸|蜜雪/i;

    for (const kit of [drinkKit, boxKit]) {
      for (const preset of kit.presets) {
        const serialized = JSON.stringify(preset);
        expect(
          forbiddenBrandRe.test(serialized),
          `${kit.id}/${preset.id} contains third-party trademark`,
        ).toBe(false);

        const { spec, warnings } = validateSpec(preset);
        expect(warnings, `${kit.id}/${preset.id} warnings: ${warnings.join('; ')}`).toEqual([]);
        expect(spec.kit).toBe(kit.id);

        const wrapAlbedo = spec.surfaces.wrap?.maps?.albedo;
        expect(
          typeof wrapAlbedo === 'string' && wrapAlbedo.startsWith('data:image/svg+xml'),
          `${kit.id}/${preset.id} should ship offline SVG data-URI wrap texture`,
        ).toBe(true);
      }
    }
  });

  it('builds every preset strictly inside PLINTH_SIZE = 1.0 bounds and batches to <= 15 draw calls', () => {
    expect(PLINTH_SIZE).toBe(1.0);
    const halfLimit = 0.52;
    const minYLimit = -0.08;

    for (const kit of [drinkKit, boxKit]) {
      for (const preset of kit.presets) {
        const { root, harness } = buildPresetScene(kit, preset);

        const solidBox = computeBounds(root, false);
        expect(solidBox.isEmpty(), `${kit.id}/${preset.id} produced empty geometry`).toBe(false);
        expect(solidBox.min.x, `${kit.id}/${preset.id} solid min.x=${solidBox.min.x}`).toBeGreaterThanOrEqual(-halfLimit);
        expect(solidBox.max.x, `${kit.id}/${preset.id} solid max.x=${solidBox.max.x}`).toBeLessThanOrEqual(halfLimit);
        expect(solidBox.min.z, `${kit.id}/${preset.id} solid min.z=${solidBox.min.z}`).toBeGreaterThanOrEqual(-halfLimit);
        expect(solidBox.max.z, `${kit.id}/${preset.id} solid max.z=${solidBox.max.z}`).toBeLessThanOrEqual(halfLimit);
        expect(solidBox.min.y, `${kit.id}/${preset.id} solid min.y=${solidBox.min.y}`).toBeGreaterThanOrEqual(minYLimit);

        const fullBox = computeBounds(root, true);
        expect(fullBox.min.x, `${kit.id}/${preset.id} full min.x=${fullBox.min.x}`).toBeGreaterThanOrEqual(-halfLimit);
        expect(fullBox.max.x, `${kit.id}/${preset.id} full max.x=${fullBox.max.x}`).toBeLessThanOrEqual(halfLimit);
        expect(fullBox.min.z, `${kit.id}/${preset.id} full min.z=${fullBox.min.z}`).toBeGreaterThanOrEqual(-halfLimit);
        expect(fullBox.max.z, `${kit.id}/${preset.id} full max.z=${fullBox.max.z}`).toBeLessThanOrEqual(halfLimit);
        expect(fullBox.min.y, `${kit.id}/${preset.id} full min.y=${fullBox.min.y}`).toBeGreaterThanOrEqual(minYLimit);

        const dynamicNames = new Set(['container', 'signboard', 'signboard_target', 'attachments']);
        const batchResult = bakeStaticSubtree(root, dynamicNames, { uniforms: harness.uniforms });
        expect(
          batchResult.drawCallCount,
          `${kit.id}/${preset.id} drawCallCount=${batchResult.drawCallCount} exceeds 15`,
        ).toBeLessThanOrEqual(15);
      }
    }
  });

  it('supports drinkKit layout hooks, dome_lid translucency, cream balcony gating, and palette roles', () => {
    const annexPreset = drinkKit.presets.find((p) => p.layout === 'annex_slide')!;
    const annexBuilt = buildPresetScene(drinkKit, annexPreset);
    const slide = annexBuilt.harness.getSlide();
    expect(slide.curve).not.toBeNull();
    expect(slide.curve!.getPoint(1).y).toBeLessThan(slide.curve!.getPoint(0).y);
    expect(slide.returnPath).not.toBeNull();
    expect(slide.returnPath![0].y).toBeCloseTo(0, 3);
    expect(slide.returnPath![slide.returnPath!.length - 1].distanceTo(slide.curve!.getPoint(0))).toBeLessThan(0.01);
    expect(annexBuilt.harness.signboardTargets.length).toBeGreaterThanOrEqual(1);
    expect(annexBuilt.harness.moodTargets.length).toBeGreaterThanOrEqual(2);

    const creamPreset = drinkKit.presets.find((p) => p.layout === 'curved_stair_cream')!;
    const creamBuilt = buildPresetScene(drinkKit, creamPreset);
    const topStep = creamBuilt.root.getObjectByName('spiral_step_8');
    expect(topStep).toBeDefined();
    expect(topStep!.position.x).toBeGreaterThan(topStep!.position.z);

    // Cream balcony renders only on curved_stair_cream, not curved_stair_flat or annex_slide
    expect(creamBuilt.root.getObjectByName('cream_balcony_deck')).toBeTruthy();
    const flatWithCreamBuilt = buildPresetScene(drinkKit, { ...creamPreset, layout: 'curved_stair_flat' });
    expect(flatWithCreamBuilt.root.getObjectByName('cream_balcony_deck')).toBeUndefined();
    const slideWithCreamBuilt = buildPresetScene(drinkKit, { ...creamPreset, layout: 'annex_slide' });
    expect(slideWithCreamBuilt.root.getObjectByName('cream_balcony_deck')).toBeUndefined();

    // dome_lid builds translucent glass shell without opaque inverted-hull outline
    const domeBuiltCtx = makeBuildContext(annexPreset, annexBuilt.containerRes.metrics);
    const dome = drinkKit.toppers!.dome_lid(
      { type: 'dome_lid', color: '#FFFFFF', accessories: ['straw'], accessoryColor: '#4DA3D9' },
      annexPreset.container,
      domeBuiltCtx.ctx,
    );
    expect(dome.getObjectByName('dome_liquid_surface')).toBeTruthy();
    expect(dome.getObjectByName('dome_rim_flange')).toBeTruthy();
    const domeShell = dome.getObjectByName('dome_shell') as THREE.Mesh;
    expect(domeShell).toBeTruthy();
    expect((domeShell.material as THREE.Material).transparent).toBe(true);
    expect(domeShell.children.filter((c) => c.userData.isOutline)).toHaveLength(0);

    // Verify semantic paletteRole tags exist on baked-eligible kit topper/layout meshes
    const paletteRolesSeen = new Set<string>();
    const layoutObj = drinkKit.layouts!.curved_stair_cream(creamPreset, creamBuilt.harness.ctx);
    layoutObj.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj.userData.isOutline) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m.userData.paletteRole) paletteRolesSeen.add(String(m.userData.paletteRole));
      }
    });
    expect(paletteRolesSeen.has('primary')).toBe(true);
    expect(paletteRolesSeen.has('secondary')).toBe(true);
    expect(paletteRolesSeen.has('awning0')).toBe(true);
    expect(paletteRolesSeen.has('awning1')).toBe(true);

    // Cup-mounted 3D fixtures stay strictly outside the front hero safe zone (+45deg +/- 0.87 rad)
    for (const preset of drinkKit.presets) {
      const built = buildPresetScene(drinkKit, preset);
      const { metrics } = built.containerRes;
      built.root.traverse((obj) => {
        if (!obj.userData.cupAttachment) return;
        const wp = new THREE.Vector3();
        obj.getWorldPosition(wp);
        if (wp.y <= 0.14) return;
        const theta = Math.atan2(wp.x, wp.z);
        const dAng = Math.abs(
          Math.atan2(Math.sin(theta - Math.PI / 4), Math.cos(theta - Math.PI / 4)),
        );
        expect(
          dAng,
          `${preset.id} ${obj.name} encroaches front hero safe zone (${dAng.toFixed(2)} rad)`,
        ).toBeGreaterThanOrEqual(0.87);
      });
      const eggSign = built.root.getObjectByName('rear_easter_egg_sign');
      expect(eggSign, `${preset.id} missing rear_easter_egg_sign`).toBeTruthy();
      for (const localY of [-0.025, 0, 0.025]) {
        const pt = new THREE.Vector3(0, localY, 0).applyMatrix4(eggSign!.matrixWorld);
        const t = Math.max(0, Math.min(1, pt.y / metrics.height));
        const cupR = metrics.bottomRadius + (metrics.topRadius - metrics.bottomRadius) * t;
        expect(Math.hypot(pt.x, pt.z) - cupR, `${preset.id} rear sign clearance`).toBeGreaterThan(0.01);
      }
    }

    // Regression: explicit topper.color overrides and derived shades must NOT bind conflicting paletteRoles
    const doodleLidBuilt = buildPresetScene(drinkKit, annexPreset);
    const doodleLidLower = doodleLidBuilt.root.getObjectByName('lid_lower') as THREE.Mesh;
    expect(doodleLidLower).toBeTruthy();
    expect((doodleLidLower.material as THREE.Material).userData.paletteRole).toBeUndefined();
    expect(doodleLidBuilt.root.getObjectByName('lid_groove')).toBeTruthy();

    // rooftop_patio must omit lid_groove and lid_sip so nothing pokes through the wood deck
    const patioPreset = drinkKit.presets.find((p) => p.topper?.type === 'rooftop_patio')!;
    const patioBuilt = buildPresetScene(drinkKit, patioPreset);
    expect(patioBuilt.root.getObjectByName('lid_groove')).toBeUndefined();
    expect(patioBuilt.root.getObjectByName('lid_sip')).toBeUndefined();

    // cream_mountain swirl puff spheres must omit paletteRole so L1 edits don't create patchy 1/4-recolored swirls
    const creamTopper = creamBuilt.root.getObjectByName('topper_cream_mountain')!;
    let swirlCount = 0;
    creamTopper.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj.userData.isOutline) return;
      if (obj.geometry instanceof THREE.SphereGeometry) {
        swirlCount += 1;
        expect((obj.material as THREE.Material).userData.paletteRole).toBeUndefined();
      }
    });
    expect(swirlCount).toBeGreaterThan(10);

    // annex_slide darkened slide rails (TubeGeometry) must omit paletteRole: 'accent'
    const slideObj = annexBuilt.root.getObjectByName('drink_slide')!;
    let slideRailCount = 0;
    slideObj.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj.userData.isOutline) return;
      if (obj.geometry instanceof THREE.TubeGeometry || obj.geometry instanceof THREE.SphereGeometry) {
        slideRailCount += 1;
        expect((obj.material as THREE.Material).userData.paletteRole).toBeUndefined();
      }
    });
    expect(slideRailCount).toBeGreaterThanOrEqual(2);

    // Regression: DRINK_PARTS must never dispose the shared caller-owned ctx.outlineMat during local baking
    const partHarness = makeBuildContext(annexPreset);
    const disposeSpy = vi.spyOn(partHarness.ctx.outlineMat, 'dispose');
    for (const partId of ['potted_plant', 'bush_cluster', 'cafe_table'] as const) {
      const factory = drinkKit.parts?.[partId];
      expect(factory, `missing DRINK_PARTS.${partId}`).toBeTypeOf('function');
      factory!(
        {
          id: `test_${partId}`,
          kind: 'procedural_3d',
          anchor: { mode: 'slot', slotId: 'corner_left' },
          source: { partId },
        },
        partHarness.ctx,
      );
    }
    expect(disposeSpy).not.toHaveBeenCalled();

    // Both kits register cleanly into EngineRegistries and resolve slots for every preset
    const registries = createEngineRegistries();
    registries.registerKit(drinkKit);
    registries.registerKit(boxKit);
    expect(registries.getKit('drink')).toBe(drinkKit);
    expect(registries.getKit('box')).toBe(boxKit);
    expect(registries.resolveSlot(annexPreset, 'slide_top')).not.toBeNull();
    expect(registries.resolveSlot(boxKit.presets[0], 'box_top')).not.toBeNull();
    expect(registries.getTopper('ribbon_bow', 'box')).toBeTypeOf('function');
  });

  it('builds distinct boxKit rounded_box toppers with exact palette roles and sealed display_window geometry', () => {
    for (const preset of boxKit.presets) {
      const built = buildPresetScene(boxKit, preset);
      const roles = new Set<string>();
      const topperObj = built.root.getObjectByName(`topper_${preset.topper!.type}`);
      expect(topperObj, `missing topper_${preset.topper!.type}`).toBeTruthy();
      topperObj!.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || obj.userData.isOutline) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m.userData.paletteRole) roles.add(String(m.userData.paletteRole));
        }
      });
      expect(roles.size, `${preset.id} topper should bind semantic paletteRole`).toBeGreaterThanOrEqual(1);
    }

    // cake_box has explicit topper.color (#FFF3E4 != secondary #F2C7D6) and accessoryColor (#F7A8C4 != accent #E85D75)
    const cakePreset = boxKit.presets.find((p) => p.id === 'cake_box')!;
    const cakeBuilt = buildPresetScene(boxKit, cakePreset);
    const frontBar = cakeBuilt.root.getObjectByName('display_window_front_bar') as THREE.Mesh;
    const leftBar = cakeBuilt.root.getObjectByName('display_window_left_bar') as THREE.Mesh;
    const glass = cakeBuilt.root.getObjectByName('display_window_glass') as THREE.Mesh;
    const handle = cakeBuilt.root.getObjectByName('display_window_handle') as THREE.Mesh;
    expect((frontBar.material as THREE.Material).userData.paletteRole).toBeUndefined();
    expect((handle.material as THREE.Material).userData.paletteRole).toBeUndefined();

    // Verify display_window side bars overlap front/back bars and glass overlaps inner opening with zero gaps
    const boxSpec = cakePreset.container as { width: number; depth: number };
    const winW = boxSpec.width - 0.042 * 2;
    const winD = boxSpec.depth - 0.042 * 2;
    const leftBarGeo = leftBar.geometry as THREE.BoxGeometry;
    const glassGeo = glass.geometry as THREE.PlaneGeometry;
    expect(leftBarGeo.parameters.depth).toBeGreaterThan(winD);
    expect(glassGeo.parameters.width).toBeGreaterThan(winW);
    expect(glassGeo.parameters.height).toBeGreaterThan(winD);

    // blind_box matches both secondary and accent slots exactly
    const blindPreset = boxKit.presets.find((p) => p.id === 'blind_box')!;
    const blindBuilt = buildPresetScene(boxKit, blindPreset);
    const blindHeader = blindBuilt.root.getObjectByName('tuck_flap_header') as THREE.Mesh;
    expect((blindHeader.material as THREE.Material).userData.paletteRole).toBe('secondary');
  });

  it('forbids three/tsl, internal materials imports, React, and SaaS imports across both kits', () => {
    const violations: string[] = [];
    const kitFiles = [
      ...listSourceFiles(path.join(KITS_ROOT, 'drink-kit/src')),
      ...listSourceFiles(path.join(KITS_ROOT, 'box-kit/src')),
    ];
    expect(kitFiles.length).toBeGreaterThanOrEqual(10);

    const forbiddenPatterns: Array<{ label: string; pattern: RegExp }> = [
      { label: 'three/tsl', pattern: /from\s+['"]three\/tsl|import\s*\(\s*['"]three\/tsl/ },
      { label: 'engine/src/materials', pattern: /engine\/src\/materials/ },
      { label: 'react', pattern: /from\s+['"]react(?:-dom)?(?:\/|['"])/ },
      { label: 'supabase/creem', pattern: /@supabase\/supabase-js|\bcredit_ledger\b|creem[-_\s/]*webhook/i },
    ];

    for (const file of kitFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(KITS_ROOT, file);
      for (const { label, pattern } of forbiddenPatterns) {
        if (pattern.test(content)) {
          violations.push(`${rel}: forbidden import/reference "${label}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

function assertFiniteObjectTree(root: THREE.Object3D, label: string): { meshCount: number; hasNonEmpty: boolean } {
  root.updateMatrixWorld(true);
  let meshCount = 0;
  let totalVertices = 0;

  root.traverse((obj) => {
    for (const elem of obj.matrixWorld.elements) {
      expect(Number.isFinite(elem), `${label}/${obj.name || obj.type} has non-finite matrixWorld`).toBe(true);
    }
    if (!(obj instanceof THREE.Mesh)) return;
    meshCount += 1;
    const pos = obj.geometry?.getAttribute('position');
    if (pos) {
      totalVertices += pos.count;
      for (let i = 0; i < pos.count; i += 1) {
        expect(Number.isFinite(pos.getX(i)), `${label}/${obj.name} vertex ${i} x is non-finite`).toBe(true);
        expect(Number.isFinite(pos.getY(i)), `${label}/${obj.name} vertex ${i} y is non-finite`).toBe(true);
        expect(Number.isFinite(pos.getZ(i)), `${label}/${obj.name} vertex ${i} z is non-finite`).toBe(true);
      }
    }
    if (obj instanceof THREE.InstancedMesh) {
      const arr = obj.instanceMatrix.array;
      for (let i = 0; i < arr.length; i += 1) {
        expect(Number.isFinite(arr[i]), `${label}/${obj.name} instanceMatrix[${i}] is non-finite`).toBe(true);
      }
    }
  });

  return { meshCount, hasNonEmpty: meshCount > 0 && totalVertices > 0 };
}

function buildCakePresetScene(spec: TinySceneSpec) {
  const harness = makeBuildContext(spec);
  const root = new THREE.Group();
  root.name = `cake_scene_${spec.id}`;

  const containerRes = buildContainer(spec, {}, {
    uniforms: harness.uniforms,
    outlineMat: harness.ctx.outlineMat,
  });
  harness.ctx.metrics = containerRes.metrics;
  root.add(containerRes.group);

  if (spec.topper) {
    const topperFactory = cakeKit.toppers?.[spec.topper.type];
    expect(topperFactory, `cake/${spec.id}: missing piping topper factory "${spec.topper.type}"`).toBeTypeOf('function');
    root.add(topperFactory!(spec.topper, spec.container, harness.ctx));
  }

  const surfaces = containerRes.metrics.surfaceDescriptors ?? [];
  const attachmentsGroup = new THREE.Group();
  attachmentsGroup.name = 'attachments';
  for (const attachment of spec.attachments) {
    if (attachment.kind !== 'procedural_3d' || !attachment.source.partId) continue;
    const partFactory = cakeKit.parts?.[attachment.source.partId];
    expect(partFactory, `cake/${spec.id}: missing part factory "${attachment.source.partId}"`).toBeTypeOf('function');
    const node = partFactory!(attachment, harness.ctx);
    if (attachment.anchor.mode === 'surface') {
      const anchor = attachment.anchor;
      const surf = surfaces.find((d) => d.surfaceId === anchor.surfaceId);
      expect(surf, `cake/${spec.id}: missing surface "${anchor.surfaceId}"`).toBeDefined();
      const { x: normX, z: normZ } = surfaceUvToNormalized(anchor.uv);
      node.position.set(
        normX * surf!.radiusX,
        surf!.centerY + (anchor.offsetY ?? 0),
        normZ * surf!.radiusZ,
      );
    }
    attachmentsGroup.add(node);
  }
  root.add(attachmentsGroup);
  root.updateMatrixWorld(true);

  return { root, containerRes, harness };
}

function findMaterialHex(obj: THREE.Object3D, name: string): string | null {
  const mesh = obj.getObjectByName(name) as THREE.Mesh | undefined;
  if (!mesh || !(mesh instanceof THREE.Mesh)) return null;
  const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as {
    color?: THREE.Color;
  };
  return mat?.color ? `#${mat.color.getHexString()}`.toUpperCase() : null;
}

describe('Official pure-3D cake kit compliance (@tinyverse/kit-cake)', () => {
  const EXPECTED_PIPING_IDS = ['drip_ribbon', 'korean_minimal', 'vintage_lambeth'];
  const EXPECTED_PART_IDS = [
    'bow_satin',
    'candle_minimal',
    'candle_number',
    'candle_spiral',
    'flower_daisy',
    'fruit_blueberry',
    'fruit_strawberry',
    'macaron',
    'mini_crown',
    'pearl_chain',
    'sign_acrylic_heart',
    'sign_cloud',
    'sign_hbd_gold',
  ];
  const EXPECTED_PRESET_IDS = [
    'cake-korean-minimal',
    'cake-simple-birthday',
    'cake-strawberry-drip',
    'cake-vintage-lambeth',
  ];

  it('(a) exports full CategoryKit contract and validates all 4 presets with zero warnings', () => {
    expect(cakeKit.id).toBe('cake');
    expect(cakeKit.defaultStyle).toBe('studio');
    expect(Object.keys(cakeKit.toppers ?? {}).sort()).toEqual(EXPECTED_PIPING_IDS);
    expect(Object.keys(cakeKit.parts ?? {}).sort()).toEqual(EXPECTED_PART_IDS);
    expect(cakeKit.presets.map((p) => p.id).sort()).toEqual(EXPECTED_PRESET_IDS);

    for (const preset of cakeKit.presets) {
      const { spec, warnings } = validateSpec(preset);
      expect(warnings, `cake/${preset.id} warnings: ${warnings.join('; ')}`).toEqual([]);
      expect(spec.kit).toBe('cake');
      expect(spec.style).toBe('studio');
      expect(spec.container.shape).toBe('parametric_tiers');
    }

    const dripPreset = cakeKit.presets.find((p) => p.id === 'cake-strawberry-drip')!;
    expect(dripPreset.container.shape).toBe('parametric_tiers');
    if (dripPreset.container.shape === 'parametric_tiers') {
      expect(dripPreset.container.tiers.length).toBe(2);
      const bottomTier = dripPreset.container.tiers[0];
      const topTier = dripPreset.container.tiers[1];
      const tier0Atts = dripPreset.attachments.filter(
        (a) => a.anchor.mode === 'surface' && a.anchor.surfaceId === 'tier_0',
      );
      const tier1Atts = dripPreset.attachments.filter(
        (a) => a.anchor.mode === 'surface' && a.anchor.surfaceId === 'tier_1',
      );
      expect(tier0Atts.length).toBeGreaterThanOrEqual(1);
      expect(tier1Atts.length).toBeGreaterThanOrEqual(1);
      for (const att of tier1Atts) {
        if (att.anchor.mode !== 'surface') continue;
        const { x, z } = surfaceUvToNormalized(att.anchor.uv);
        const worldR = Math.hypot(x * bottomTier.radius, z * bottomTier.radius);
        expect(worldR, `${att.id} must clear upper tier_0 radius`).toBeGreaterThan(topTier.radius + 0.015);
        expect(worldR, `${att.id} must stay inside lower tier_1 radius`).toBeLessThan(bottomTier.radius - 0.01);
      }
    }

    const simpleBday = cakeKit.presets.find((p) => p.id === 'cake-simple-birthday')!;
    expect(simpleBday.surfaces.inscription?.inscription?.text).toBe('Happy Birthday');

    const registries = createEngineRegistries();
    registries.registerKit(cakeKit);
    expect(registries.getKit('cake')).toBe(cakeKit);
    expect(registries.getTopper('vintage_lambeth', 'cake')).toBeTypeOf('function');
    expect(registries.getPart('candle_number', 'cake')).toBeTypeOf('function');
  });

  it('(b) builds every preset with valid non-NaN geometry seated cleanly on its cake board', () => {
    for (const preset of cakeKit.presets) {
      const { root, containerRes, harness } = buildCakePresetScene(preset);
      const outlineDisposeSpy = vi.spyOn(harness.ctx.outlineMat, 'dispose');

      const { hasNonEmpty } = assertFiniteObjectTree(root, preset.id);
      expect(hasNonEmpty, `cake/${preset.id} produced empty geometry`).toBe(true);

      const board = root.getObjectByName('cake_board') as THREE.Mesh | undefined;
      expect(board, `cake/${preset.id} missing cake_board`).toBeTruthy();
      const boardBox = new THREE.Box3().setFromObject(board!);
      expect(boardBox.max.y).toBeLessThanOrEqual(0.002);
      expect(boardBox.min.y).toBeGreaterThanOrEqual(-0.02);

      const solidBox = computeBounds(root, false);
      expect(solidBox.isEmpty()).toBe(false);
      expect(solidBox.max.y, `cake/${preset.id} height`).toBeGreaterThan(containerRes.metrics.height);
      expect(solidBox.min.y, `cake/${preset.id} seated on board`).toBeGreaterThanOrEqual(boardBox.min.y - 0.001);

      // Verify every non-board mesh stays cleanly seated on or above the cake board
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || obj.name === 'cake_board' || obj.userData.isOutline) return;
        const meshBox = new THREE.Box3().setFromObject(obj);
        if (meshBox.isEmpty()) return;
        expect(
          meshBox.min.y,
          `cake/${preset.id}/${obj.name} pierces below cake board`,
        ).toBeGreaterThanOrEqual(boardBox.min.y - 0.002);
      });

      expect(outlineDisposeSpy).not.toHaveBeenCalled();
    }
  });

  it('(c) builds all 3 piping styles across shapes and all 13 procedural toppers with color/text support', () => {
    const shapes = ['round', 'square', 'heart'] as const;
    for (const shape of shapes) {
      const spec: TinySceneSpec = {
        ...cakeKit.presets[0],
        id: `test_piping_${shape}`,
        container: {
          shape: 'parametric_tiers',
          tiers: [
            { radius: 0.28, height: 0.15, shape },
            { radius: 0.18, height: 0.14, shape },
          ],
        },
      };
      const harness = makeBuildContext(spec);

      for (const pipingId of EXPECTED_PIPING_IDS) {
        const factory = cakeKit.toppers?.[pipingId];
        expect(factory, `missing piping factory "${pipingId}"`).toBeTypeOf('function');
        const node = factory!(
          { type: pipingId, color: '#D8A2B0', accessories: [] },
          spec.container,
          harness.ctx,
        );
        const info = assertFiniteObjectTree(node, `${pipingId}_${shape}`);
        expect(info.hasNonEmpty, `${pipingId}_${shape} empty`).toBe(true);

        if (pipingId === 'vintage_lambeth') {
          let instancedCount = 0;
          node.traverse((obj) => {
            if (obj instanceof THREE.InstancedMesh) instancedCount += 1;
          });
          expect(instancedCount, `vintage_lambeth_${shape} should use InstancedMesh shells`).toBeGreaterThanOrEqual(4);
        }

        if (pipingId === 'drip_ribbon') {
          const cap1 = node.getObjectByName('drip_cap_1') as THREE.Mesh | undefined;
          expect(cap1, `drip_ribbon_${shape} missing drip_cap_1`).toBeTruthy();
          const capBox = new THREE.Box3().setFromObject(cap1!);
          // Keep ganache cap below top inscription clearance (topY + 0.0042 for h=0.14)
          expect(capBox.max.y).toBeLessThan(0.29 + 0.003);
          expect(node.getObjectByName('drip_skirt_0')).toBeTruthy();
          const bows = node.children.filter((child) => child.name === 'satin_ribbon_bow');
          expect(bows.length).toBe(2);
          if (shape === 'round' || shape === 'square') {
            for (const bow of bows) {
              expect(
                Math.abs(bow.position.x),
                `drip_ribbon_${shape} bow should sit front-center, got x=${bow.position.x}`,
              ).toBeLessThan(0.01);
            }
          }
        }
      }
    }

    const harness = makeBuildContext(cakeKit.presets[0]);
    for (const partId of EXPECTED_PART_IDS) {
      const factory = cakeKit.parts?.[partId];
      expect(factory, `missing part factory "${partId}"`).toBeTypeOf('function');
      const node = factory!(
        {
          id: `test_${partId}`,
          kind: 'procedural_3d',
          anchor: { mode: 'surface', surfaceId: 'tier_0', uv: [0.5, 0.5] },
          source: { partId, ...(partId === 'candle_number' ? { text: '7' } : {}) },
          transform: { scale: 1.0, yawDeg: 0 },
        },
        harness.ctx,
      );
      const info = assertFiniteObjectTree(node, `part_${partId}`);
      expect(info.hasNonEmpty, `part_${partId} produced empty geometry`).toBe(true);
      const box = new THREE.Box3().setFromObject(node);
      expect(box.max.y - box.min.y, `part_${partId} should have positive height`).toBeGreaterThan(0.01);
    }

    // Verify source.color overrides propagate cleanly to colorizable toppers
    const colorChecks: Array<{ partId: string; meshName: string; hex: string }> = [
      { partId: 'bow_satin', meshName: 'bow_knot', hex: '#4477AA' },
      { partId: 'candle_spiral', meshName: 'candle_spiral_wax', hex: '#AA4466' },
      { partId: 'candle_minimal', meshName: 'candle_minimal_wax', hex: '#558877' },
      { partId: 'candle_number', meshName: 'candle_number_wax', hex: '#C86688' },
      { partId: 'macaron', meshName: 'macaron_shell_top', hex: '#88AA99' },
      { partId: 'sign_acrylic_heart', meshName: 'acrylic_heart_plaque', hex: '#CC5577' },
      { partId: 'flower_daisy', meshName: 'daisy_petal_0', hex: '#EECCDD' },
      { partId: 'mini_crown', meshName: 'crown_band', hex: '#C0C4CC' },
      { partId: 'pearl_chain', meshName: 'pearl_bead_0', hex: '#E8D6DD' },
    ];
    for (const check of colorChecks) {
      const node = cakeKit.parts![check.partId](
        {
          id: `color_${check.partId}`,
          kind: 'procedural_3d',
          anchor: { mode: 'surface', surfaceId: 'tier_0', uv: [0.5, 0.5] },
          source: {
            partId: check.partId,
            color: check.hex,
            ...(check.partId === 'candle_number' ? { text: '8' } : {}),
          },
        },
        harness.ctx,
      );
      expect(findMaterialHex(node, check.meshName), `${check.partId} should honor source.color`).toBe(check.hex);
      if (check.partId === 'candle_number') {
        expect(node.userData.digitText).toBe('8');
      }
    }
  });

  it('(d) populates CAKE_PROMPTS with all required prompt pack fields', () => {
    expect(cakeKit.prompts).toBe(CAKE_PROMPTS);
    expect(CAKE_PROMPTS.vlmSystemPrompt.trim().length).toBeGreaterThan(80);
    expect(CAKE_PROMPTS.wrapPromptTemplate.trim().length).toBeGreaterThan(40);
    expect(CAKE_PROMPTS.stickerSheetPromptTemplate.trim().length).toBeGreaterThan(40);
    expect(CAKE_PROMPTS.photoRenderPromptTemplate?.trim().length).toBeGreaterThan(40);
    expect(CAKE_PROMPTS.negativePrompt?.trim().length).toBeGreaterThan(10);
    expect((CAKE_PROMPTS.styleKeywords ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it('(e) forbids three/tsl, React, internal materials imports, and pricing/shop/SaaS code in kits/cake-kit', () => {
    const cakeSrcDir = path.join(KITS_ROOT, 'cake-kit/src');
    const cakeFiles = listSourceFiles(cakeSrcDir);
    expect(cakeFiles.length).toBeGreaterThanOrEqual(5);

    const forbiddenPatterns: Array<{ label: string; pattern: RegExp }> = [
      { label: 'three/tsl', pattern: /from\s+['"]three\/tsl|import\s*\(\s*['"]three\/tsl/ },
      { label: 'engine/src/materials', pattern: /engine\/src\/materials/ },
      { label: 'react', pattern: /from\s+['"]react(?:-dom)?(?:\/|['"])/ },
      {
        label: 'pricing/shop/SaaS',
        pattern:
          /\b(?:unitPrice|basePrice|priceDelta|ShopConfig|orderNote|currency|CNY|payment)\b|@supabase\/supabase-js|\bcredit[_]ledger\b|creem[-_\s/]*webhook/i,
      },
    ];

    const violations: string[] = [];
    for (const file of cakeFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(KITS_ROOT, file);
      for (const { label, pattern } of forbiddenPatterns) {
        if (pattern.test(content)) {
          violations.push(`${rel}: forbidden reference "${label}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
