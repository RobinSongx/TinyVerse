import * as THREE from 'three/webgpu';
import {
  attachOutline,
  createManagedMaterial,
  createSharedOutlineMaterial,
  type EngineBuildContext,
  type EngineTopperFactory,
  type PaletteRole,
} from '@tinyverse/engine';
import type { ContainerSpec, TopperSpec } from '@tinyverse/schema';
import {
  CURVED_STAIR_ANCHORS,
  isoPos,
  resolveContainerMetrics,
} from './parts/index';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function extractInkHex(ctx: EngineBuildContext): string {
  const meta = ctx.outlineMat.userData?.outlineSpec as { inkHex?: string } | undefined;
  return meta?.inkHex ?? '#1F1A17';
}

function matchesPaletteHex(hex: string | undefined, targetHex: string | undefined): boolean {
  if (!hex) return true;
  if (!targetHex) return false;
  return hex.trim().toLowerCase() === targetHex.trim().toLowerCase();
}

function appendTopperAccessories(
  group: THREE.Group,
  topper: TopperSpec,
  r: number,
  inkHex: string,
  ctx: EngineBuildContext,
): void {
  const { type, accessories, accessoryColor } = topper;
  const accMat = createManagedMaterial({
    kind: 'toon',
    color: accessoryColor ?? '#4DA3D9',
    uniforms: ctx.uniforms,
    paletteRole: matchesPaletteHex(accessoryColor, ctx.palette?.accent) ? 'accent' : undefined,
  });

  if (accessories.includes('chimney')) {
    const chim = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.092, 0.062), accMat);
    chim.name = 'topper_chimney';
    chim.position.set(-0.088, 0.092, 0.058);
    attachOutline(chim, ctx.outlineMat);
    group.add(chim);

    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.02, 0.08),
      createManagedMaterial({ kind: 'toon', color: '#B09E8C', uniforms: ctx.uniforms }),
    );
    cap.position.set(-0.088, 0.142, 0.058);
    attachOutline(cap, ctx.outlineMat);
    group.add(cap);

    const flue = new THREE.Mesh(
      new THREE.BoxGeometry(0.044, 0.006, 0.044),
      createManagedMaterial({
        kind: 'toon',
        color: '#2B2420',
        uniforms: ctx.uniforms,
        paletteRole: 'ink',
      }),
    );
    flue.position.set(-0.088, 0.152, 0.058);
    group.add(flue);
  }

  if (accessories.includes('stopper')) {
    const plug = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.009, 0.042, 10), accMat);
    plug.position.set(r * 0.42, 0.068, r * 0.42);
    attachOutline(plug, ctx.outlineMat);
    group.add(plug);

    const tab = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.01, 14), accMat);
    tab.scale.set(0.95, 1.0, 1.25);
    tab.rotation.order = 'YXZ';
    tab.rotation.y = Math.PI / 4;
    tab.rotation.x = Math.PI / 2 - 0.14;
    tab.position.set(r * 0.42, 0.098, r * 0.42);
    attachOutline(tab, ctx.outlineMat);
    group.add(tab);
  }

  if (accessories.includes('straw')) {
    const straw = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.26, 12), accMat);
    if (type === 'dome_lid') {
      straw.position.set(0.016, 0.145, -0.01);
      straw.rotation.z = -0.18;
      straw.rotation.x = -0.08;
    } else {
      straw.position.set(r * 0.65, 0.1, -r * 0.3);
      straw.rotation.z = -0.32;
    }
    attachOutline(straw, ctx.outlineMat);
    group.add(straw);
  }

  if (accessories.includes('flag')) {
    const flagBase = isoPos(r * 0.42, 0.056, -r * 0.14);
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.006, 0.006, 0.155, 8),
      createManagedMaterial({
        kind: 'toon',
        color: inkHex,
        uniforms: ctx.uniforms,
        paletteRole: 'ink',
      }),
    );
    pole.position.set(flagBase.x, flagBase.y + 0.078, flagBase.z);
    group.add(pole);

    const flag = new THREE.Mesh(new THREE.BoxGeometry(0.086, 0.052, 0.008), accMat);
    const flagPos = isoPos(r * 0.42 + 0.042, 0.056 + 0.122, -r * 0.14);
    flag.position.copy(flagPos);
    flag.rotation.y = Math.PI / 4;
    attachOutline(flag, ctx.outlineMat);
    group.add(flag);
  }
}

export const buildCreamMountainTopper: EngineTopperFactory = (
  topper: TopperSpec,
  container: ContainerSpec,
  ctx: EngineBuildContext,
): THREE.Group => {
  const metrics = resolveContainerMetrics(container, ctx.metrics);
  const group = new THREE.Group();
  group.name = 'topper_cream_mountain';
  group.position.y = metrics.topY;

  const inkHex = extractInkHex(ctx);
  const r = metrics.topRadius;
  const heightScale = topper.heightScale ?? 1.0;
  const rng = mulberry32(hashString(`cream:${topper.color}:${heightScale}`));

  const baseCol = new THREE.Color(topper.color);
  const creamShades = [
    topper.color,
    `#${baseCol.clone().lerp(new THREE.Color('#FFFFFF'), 0.28).getHexString()}`,
    `#${baseCol.clone().lerp(new THREE.Color('#5A3A3A'), 0.14).getHexString()}`,
    `#${baseCol.clone().lerp(new THREE.Color('#FFFFFF'), 0.46).getHexString()}`,
  ];
  const lidMat = createManagedMaterial({
    kind: 'toon',
    color: topper.color,
    uniforms: ctx.uniforms,
    paletteRole: matchesPaletteHex(topper.color, ctx.palette?.accent) ? 'accent' : undefined,
  });
  const shadeMats = creamShades.map((shade) =>
    createManagedMaterial({
      kind: 'toon',
      color: shade,
      uniforms: ctx.uniforms,
    }),
  );
  const softOutline = createSharedOutlineMaterial(inkHex, ctx.uniforms, 0.72);
  const baseH = 0.23 * heightScale;

  const bed = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.94, r * 0.96, 0.025, 28), lidMat);
  bed.position.y = 0.01;
  group.add(bed);

  const core = new THREE.Mesh(new THREE.ConeGeometry(r * 0.86, baseH * 0.96, 20), lidMat);
  core.position.y = baseH * 0.46;
  attachOutline(core, softOutline);
  group.add(core);

  const balconyCenter = CURVED_STAIR_ANCHORS.roofBalconyCenter;
  const tiers = 4;
  for (let tier = 0; tier < tiers; tier++) {
    const t = tier / tiers;
    const count = 9 - tier;
    const ringR = r * (0.66 - t * 0.46);
    const blobR = r * (0.33 - t * 0.06);
    const y = 0.036 + t * baseH * 0.72;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + tier * 0.72 + (rng() - 0.5) * 0.14;
      const dAng = Math.abs(Math.atan2(Math.sin(angle - balconyCenter), Math.cos(angle - balconyCenter)));
      const tuck = tier === 0 && dAng < 0.72 ? 0.62 : tier === 1 && dAng < 0.55 ? 0.84 : 1.0;

      const mat = shadeMats[Math.floor(rng() * shadeMats.length)];
      const geo = new THREE.SphereGeometry(blobR * (0.92 + rng() * 0.18), 16, 14);
      const blob = new THREE.Mesh(geo, mat);
      blob.position.set(
        Math.sin(angle) * ringR * tuck,
        y + (rng() - 0.5) * 0.012,
        Math.cos(angle) * ringR * tuck,
      );
      blob.scale.set(1.12, 0.8, 1.12);
      attachOutline(blob, softOutline);
      group.add(blob);
    }
  }

  const tip = new THREE.Mesh(new THREE.ConeGeometry(r * 0.25, r * 0.36, 14), lidMat);
  tip.position.set(-0.008, baseH * 1.01, -0.008);
  tip.rotation.z = 0.2;
  attachOutline(tip, softOutline);
  group.add(tip);

  if (topper.accessories.includes('sprinkles')) {
    const spColors = [topper.accessoryColor ?? '#86C15A', '#FFF2A6', '#F06292', '#D99B52', '#FFFFFF'];
    for (let i = 0; i < 20; i++) {
      const a = rng() * Math.PI * 2;
      const elev = 0.42 + rng() * 0.52;
      const sr = r * (0.86 - elev * 0.56);
      const sp = new THREE.Mesh(
        new THREE.BoxGeometry(0.018, 0.011, 0.011),
        createManagedMaterial({ kind: 'toon', color: spColors[i % spColors.length], uniforms: ctx.uniforms }),
      );
      sp.position.set(Math.sin(a) * sr, elev * baseH + 0.024, Math.cos(a) * sr);
      sp.rotation.set(rng() * 3, rng() * 3, rng() * 3);
      group.add(sp);
    }
  }

  appendTopperAccessories(group, topper, r, inkHex, ctx);
  return group;
};

export const buildDomeLidTopper: EngineTopperFactory = (
  topper: TopperSpec,
  container: ContainerSpec,
  ctx: EngineBuildContext,
): THREE.Group => {
  const metrics = resolveContainerMetrics(container, ctx.metrics);
  const group = new THREE.Group();
  group.name = 'topper_dome_lid';
  group.position.y = metrics.topY;

  const inkHex = extractInkHex(ctx);
  const r = metrics.topRadius;
  const softOutline = createSharedOutlineMaterial(inkHex, ctx.uniforms, 0.72);
  const liquidHex = container.shape === 'frustum' && container.liquidColor ? container.liquidColor : '#C8A27A';
  const foamHex = `#${new THREE.Color(liquidHex).lerp(new THREE.Color('#FFFBF2'), 0.42).getHexString()}`;

  const liquidColorOverride = container.shape === 'frustum' ? container.liquidColor : undefined;
  const liquidDisc = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 0.96, r * 0.96, 0.012, 32),
    createManagedMaterial({
      kind: 'toon',
      color: liquidHex,
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.45,
      paletteRole: matchesPaletteHex(liquidColorOverride, ctx.palette?.primary) ? 'primary' : undefined,
    }),
  );
  liquidDisc.name = 'dome_liquid_surface';
  liquidDisc.position.y = 0.004;
  group.add(liquidDisc);

  const foamRing = new THREE.Mesh(
    new THREE.CircleGeometry(r * 0.68, 24),
    createManagedMaterial({ kind: 'toon', color: foamHex, uniforms: ctx.uniforms, preserveMapBrightness: 0.55 }),
  );
  foamRing.rotation.x = -Math.PI / 2;
  foamRing.position.y = 0.011;
  group.add(foamRing);

  const iceMat = createManagedMaterial({
    kind: 'toon',
    color: '#E6F5FF',
    uniforms: ctx.uniforms,
    preserveMapBrightness: 0.65,
  });
  const icePositions: Array<[number, number, number, number]> = [
    [-0.055, 0.022, 0.045, 0.35],
    [0.052, 0.02, -0.025, -0.45],
    [-0.005, 0.024, -0.068, 0.82],
  ];
  for (const [ix, iy, iz, rotY] of icePositions) {
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.036, 0.052), iceMat);
    cube.name = 'dome_ice_cube';
    cube.position.set(ix, iy, iz);
    cube.rotation.set(0.14, rotY, -0.1);
    attachOutline(cube, softOutline);
    group.add(cube);
  }

  const flange = new THREE.Mesh(
    new THREE.CylinderGeometry(r * 1.07, r * 1.09, 0.022, 36),
    createManagedMaterial({
      kind: 'toon',
      color: '#F5F8FA',
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.6,
    }),
  );
  flange.name = 'dome_rim_flange';
  flange.position.y = 0.011;
  attachOutline(flange, ctx.outlineMat);
  group.add(flange);

  const domeGeo = new THREE.SphereGeometry(r * 1.01, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2);
  const domeMat = createManagedMaterial({
    kind: 'glass',
    color: inkHex,
    uniforms: ctx.uniforms,
    opacity: 0.72,
    paletteRole: 'ink',
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.name = 'dome_shell';
  dome.position.y = 0.018;
  dome.scale.set(1, 0.56, 1);
  dome.renderOrder = 2;
  group.add(dome);

  const holeRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.028, 0.005, 8, 24),
    createManagedMaterial({ kind: 'toon', color: '#E8EFF5', uniforms: ctx.uniforms }),
  );
  holeRing.rotation.x = Math.PI / 2;
  holeRing.position.y = 0.018 + r * 1.01 * 0.56 + 0.002;
  holeRing.renderOrder = 3;
  group.add(holeRing);

  appendTopperAccessories(group, topper, r, inkHex, ctx);
  return group;
};

function buildStandardLidBase(
  topper: TopperSpec,
  container: ContainerSpec,
  ctx: EngineBuildContext,
): THREE.Group {
  const metrics = resolveContainerMetrics(container, ctx.metrics);
  const group = new THREE.Group();
  group.name = `topper_${topper.type}`;
  group.position.y = metrics.topY;

  const inkHex = extractInkHex(ctx);
  const r = metrics.topRadius;
  const lidRole: PaletteRole = topper.type === 'foil_seal' ? 'accent' : 'secondary';
  const lidMat = createManagedMaterial({
    kind: 'toon',
    color: topper.color,
    uniforms: ctx.uniforms,
    paletteRole: matchesPaletteHex(topper.color, ctx.palette?.[lidRole]) ? lidRole : undefined,
  });

  const lower = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.07, r * 1.09, 0.028, 36), lidMat);
  lower.name = 'lid_lower';
  lower.position.y = 0.012;
  attachOutline(lower, ctx.outlineMat);
  group.add(lower);

  if (topper.type !== 'foil_seal') {
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.92, r * 1.0, 0.032, 36), lidMat);
    upper.name = 'lid_upper';
    upper.position.y = 0.04;
    attachOutline(upper, ctx.outlineMat);
    group.add(upper);

    if (topper.type !== 'rooftop_patio') {
      const groove = new THREE.Mesh(
        new THREE.TorusGeometry(r * 0.78, 0.005, 6, 36),
        createManagedMaterial({ kind: 'toon', color: '#D8CBB8', uniforms: ctx.uniforms }),
      );
      groove.name = 'lid_groove';
      groove.rotation.x = Math.PI / 2;
      groove.position.y = 0.056;
      group.add(groove);

      const sip = new THREE.Mesh(
        new THREE.BoxGeometry(0.055, 0.01, 0.034),
        createManagedMaterial({ kind: 'toon', color: '#8E7B6A', uniforms: ctx.uniforms }),
      );
      sip.name = 'lid_sip';
      sip.position.set(r * 0.44, 0.054, r * 0.44);
      sip.rotation.y = Math.PI / 4;
      group.add(sip);
    }
  }

  const lidTex = ctx.textures.lidTop ?? ctx.textures.lid_top ?? null;
  if (lidTex) {
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(r * 0.94, 32),
      createManagedMaterial({
        kind: 'toon',
        color: '#FFFFFF',
        map: lidTex,
        uniforms: ctx.uniforms,
        preserveMapBrightness: 0.85,
        receiveSnow: false,
      }),
    );
    disc.name = 'topper_lid_disc';
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = topper.type === 'foil_seal' ? 0.028 : 0.058;
    group.add(disc);
  }

  if (topper.type === 'rooftop_patio') {
    const softOutline = createSharedOutlineMaterial(inkHex, ctx.uniforms, 0.68);
    const deckY = 0.056;
    const deck = new THREE.Mesh(
      new THREE.CylinderGeometry(r * 0.82, r * 0.82, 0.008, 28),
      createManagedMaterial({
        kind: 'toon',
        color: '#F0CFA3',
        uniforms: ctx.uniforms,
        paletteRole: matchesPaletteHex('#F0CFA3', ctx.palette?.secondary) ? 'secondary' : undefined,
      }),
    );
    deck.name = 'rooftop_patio_deck';
    deck.position.y = deckY;
    group.add(deck);

    const woodMat = createManagedMaterial({ kind: 'toon', color: '#B07B4A', uniforms: ctx.uniforms });
    const railR = r * 0.78;
    const arcStart = Math.PI / 4 + Math.PI * 0.52;
    const arcSpan = Math.PI * 0.85;
    const railH = 0.04;
    const posts = 6;
    for (let i = 0; i <= posts; i++) {
      const a = arcStart + (i / posts) * arcSpan;
      const px = Math.sin(a) * railR;
      const pz = Math.cos(a) * railR;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.01, railH, 0.01), woodMat);
      post.position.set(px, deckY + railH * 0.5, pz);
      post.rotation.y = a;
      attachOutline(post, softOutline);
      group.add(post);
      if (i < posts) {
        const a2 = arcStart + ((i + 1) / posts) * arcSpan;
        const p1 = new THREE.Vector3(px, 0, pz);
        const p2 = new THREE.Vector3(Math.sin(a2) * railR, 0, Math.cos(a2) * railR);
        const segLen = p1.distanceTo(p2) + 0.006;
        const mid = p1.clone().add(p2).multiplyScalar(0.5);
        const yaw = Math.atan2(p2.x - p1.x, p2.z - p1.z);
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.009, segLen), woodMat);
        bar.position.set(mid.x, deckY + railH, mid.z);
        bar.rotation.y = yaw;
        attachOutline(bar, softOutline);
        group.add(bar);
      }
    }

    const tablePos = isoPos(-r * 0.28, deckY, -r * 0.04);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.115, 8), woodMat);
    pole.position.set(tablePos.x, deckY + 0.058, tablePos.z);
    group.add(pole);

    const canopy = new THREE.Group();
    canopy.name = 'rooftop_patio_umbrella';
    canopy.position.set(tablePos.x, deckY + 0.118, tablePos.z);
    const segs = 8;
    const angleStep = (Math.PI * 2) / segs;
    const umbHex0 = topper.accessoryColor ?? '#F5C443';
    const umbMats = [
      createManagedMaterial({
        kind: 'toon',
        color: umbHex0,
        uniforms: ctx.uniforms,
        preserveMapBrightness: 0.72,
        paletteRole: matchesPaletteHex(umbHex0, ctx.palette?.awning[0]) ? 'awning0' : undefined,
      }),
      createManagedMaterial({
        kind: 'toon',
        color: '#FFFDF8',
        uniforms: ctx.uniforms,
        preserveMapBrightness: 0.72,
        paletteRole: matchesPaletteHex('#FFFDF8', ctx.palette?.awning[1]) ? 'awning1' : undefined,
      }),
    ];
    for (let i = 0; i < segs; i++) {
      const slice = new THREE.Mesh(
        new THREE.ConeGeometry(0.072, 0.034, 2, 1, false, i * angleStep, angleStep),
        umbMats[i % 2],
      );
      attachOutline(slice, softOutline);
      canopy.add(slice);
    }
    group.add(canopy);

    const tabletop = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.038, 0.01, 14),
      createManagedMaterial({
        kind: 'toon',
        color: '#D99B5A',
        uniforms: ctx.uniforms,
        paletteRole: matchesPaletteHex('#D99B5A', ctx.palette?.secondary) ? 'secondary' : undefined,
      }),
    );
    tabletop.position.set(tablePos.x, deckY + 0.032, tablePos.z);
    attachOutline(tabletop, softOutline);
    group.add(tabletop);

    const potPos = isoPos(0.0, deckY, -r * 0.42);
    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.016, 0.032, 10),
      createManagedMaterial({ kind: 'toon', color: '#C97B4B', uniforms: ctx.uniforms }),
    );
    pot.position.set(potPos.x, deckY + 0.016, potPos.z);
    attachOutline(pot, softOutline);
    group.add(pot);
    const bush = new THREE.Mesh(
      new THREE.SphereGeometry(0.03, 10, 8),
      createManagedMaterial({ kind: 'toon', color: '#78C257', uniforms: ctx.uniforms }),
    );
    bush.position.set(potPos.x, deckY + 0.048, potPos.z);
    bush.scale.set(1.05, 0.95, 1.05);
    attachOutline(bush, softOutline);
    group.add(bush);
  }

  appendTopperAccessories(group, topper, r, inkHex, ctx);
  return group;
}

export const buildFlatLidTopper: EngineTopperFactory = buildStandardLidBase;
export const buildFoilSealTopper: EngineTopperFactory = buildStandardLidBase;
export const buildRooftopPatioTopper: EngineTopperFactory = buildStandardLidBase;

export const DRINK_TOPPERS: Record<string, EngineTopperFactory> = {
  flat_lid: buildFlatLidTopper,
  dome_lid: buildDomeLidTopper,
  foil_seal: buildFoilSealTopper,
  cream_mountain: buildCreamMountainTopper,
  rooftop_patio: buildRooftopPatioTopper,
};
