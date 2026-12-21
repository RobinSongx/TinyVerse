import * as THREE from 'three/webgpu';
import {
  attachOutline,
  createManagedMaterial,
  createSharedOutlineMaterial,
  type ContainerMetrics,
  type EngineBuildContext,
  type EngineTopperFactory,
} from '@tinyverse/engine';
import type { ContainerSpec, TopperSpec } from '@tinyverse/schema';

function extractInkHex(ctx: EngineBuildContext): string {
  const meta = ctx.outlineMat.userData?.outlineSpec as { inkHex?: string } | undefined;
  return meta?.inkHex ?? '#1F1A17';
}

function matchesPaletteHex(hex: string | undefined, targetHex: string | undefined): boolean {
  if (!hex) return true;
  if (!targetHex) return false;
  return hex.trim().toLowerCase() === targetHex.trim().toLowerCase();
}

function resolveBoxMetrics(container: ContainerSpec, override?: ContainerMetrics): ContainerMetrics {
  if (override && override.width !== undefined && override.depth !== undefined) {
    return override;
  }
  if (container.shape === 'rounded_box') {
    const r = Math.min(container.width, container.depth) * 0.5;
    return {
      topY: container.height,
      topRadius: r,
      bottomRadius: r,
      height: container.height,
      width: container.width,
      depth: container.depth,
    };
  }
  if (container.shape === 'frustum') {
    return {
      topY: container.height,
      topRadius: container.topRadius,
      bottomRadius: container.bottomRadius,
      height: container.height,
      width: container.topRadius * 2,
      depth: container.topRadius * 2,
    };
  }
  return {
    topY: 0.36,
    topRadius: 0.18,
    bottomRadius: 0.18,
    height: 0.36,
    width: 0.36,
    depth: 0.32,
  };
}

function appendBoxAccessories(
  group: THREE.Group,
  topper: TopperSpec,
  width: number,
  depth: number,
  inkHex: string,
  ctx: EngineBuildContext,
  softOutline: THREE.Material,
): void {
  const accMatchesPalette = matchesPaletteHex(topper.accessoryColor, ctx.palette?.accent);
  const accMat = createManagedMaterial({
    kind: 'toon',
    color: topper.accessoryColor ?? '#E85D75',
    uniforms: ctx.uniforms,
    paletteRole: accMatchesPalette ? 'accent' : undefined,
  });

  if (topper.accessories.includes('flag')) {
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.004, 0.004, 0.11, 8),
      createManagedMaterial({
        kind: 'toon',
        color: inkHex,
        uniforms: ctx.uniforms,
        paletteRole: 'ink',
      }),
    );
    pole.name = 'box_gift_tag_pole';
    pole.position.set(width * 0.28, 0.055, -depth * 0.22);
    group.add(pole);

    const tag = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.042, 0.006), accMat);
    tag.name = 'box_gift_tag';
    tag.position.set(width * 0.28 + 0.036, 0.088, -depth * 0.22);
    tag.rotation.y = Math.PI / 6;
    attachOutline(tag, softOutline);
    group.add(tag);
  }

  if (topper.accessories.includes('sprinkles')) {
    const colors = [topper.accessoryColor ?? '#F5C443', '#F7A8C4', '#6BC5F8', '#FFFDF8'];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const rx = Math.cos(a) * width * 0.34;
      const rz = Math.sin(a) * depth * 0.34;
      const conf = new THREE.Mesh(
        new THREE.BoxGeometry(0.018, 0.008, 0.012),
        createManagedMaterial({
          kind: 'toon',
          color: colors[i % colors.length],
          uniforms: ctx.uniforms,
          paletteRole: i % colors.length === 0 && accMatchesPalette ? 'accent' : undefined,
        }),
      );
      conf.position.set(rx, 0.022 + (i % 3) * 0.004, rz);
      conf.rotation.set(0.2, a, 0.15 * ((i % 3) - 1));
      group.add(conf);
    }
  }
}

export const buildRibbonBowTopper: EngineTopperFactory = (
  topper: TopperSpec,
  container: ContainerSpec,
  ctx: EngineBuildContext,
): THREE.Group => {
  const metrics = resolveBoxMetrics(container, ctx.metrics);
  const width = metrics.width ?? 0.34;
  const depth = metrics.depth ?? 0.3;
  const heightScale = topper.heightScale ?? 1.0;
  const inkHex = extractInkHex(ctx);
  const softOutline = createSharedOutlineMaterial(inkHex, ctx.uniforms, 0.72);

  const group = new THREE.Group();
  group.name = 'topper_ribbon_bow';
  group.position.y = metrics.topY;

  const lidMat = createManagedMaterial({
    kind: 'toon',
    color: topper.color,
    uniforms: ctx.uniforms,
    paletteRole: matchesPaletteHex(topper.color, ctx.palette?.secondary) ? 'secondary' : undefined,
  });
  const ribbonMat = createManagedMaterial({
    kind: 'toon',
    color: topper.accessoryColor ?? '#D94E6B',
    uniforms: ctx.uniforms,
    preserveMapBrightness: 0.28,
    paletteRole: matchesPaletteHex(topper.accessoryColor, ctx.palette?.accent) ? 'accent' : undefined,
  });

  // Slightly overhanging gift-box lid cap
  const capH = 0.032 * heightScale;
  const cap = new THREE.Mesh(new THREE.BoxGeometry(width + 0.018, capH, depth + 0.018), lidMat);
  cap.name = 'ribbon_lid_cap';
  cap.position.y = capH * 0.25;
  attachOutline(cap, ctx.outlineMat);
  group.add(cap);

  // Satin cross ribbon straps wrapping over the lid cap
  const strapW = Math.min(0.044, Math.min(width, depth) * 0.16);
  const strapX = new THREE.Mesh(new THREE.BoxGeometry(width + 0.024, capH + 0.006, strapW), ribbonMat);
  strapX.position.y = capH * 0.28;
  attachOutline(strapX, softOutline);
  group.add(strapX);

  const strapZ = new THREE.Mesh(new THREE.BoxGeometry(strapW, capH + 0.006, depth + 0.024), ribbonMat);
  strapZ.position.y = capH * 0.28;
  attachOutline(strapZ, softOutline);
  group.add(strapZ);

  // Sculptural 4-loop ribbon bow + center knot + tails
  const bowY = capH * 0.78 + 0.01;
  const bow = new THREE.Group();
  bow.name = 'ribbon_bow_cluster';
  bow.position.y = bowY;

  const loopGeo = new THREE.TorusGeometry(0.034 * heightScale, 0.011, 10, 18);
  const loopSpecs: Array<[number, number, number, number, number]> = [
    [-0.032, 0.018, 0.0, 0.12, 0.48],
    [0.032, 0.018, 0.0, 0.12, -0.48],
    [0.0, 0.014, -0.028, -0.42, 0.0],
    [0.0, 0.014, 0.028, 0.42, 0.0],
  ];
  for (const [lx, ly, lz, rx, rz] of loopSpecs) {
    const loop = new THREE.Mesh(loopGeo, ribbonMat);
    loop.position.set(lx, ly, lz);
    loop.rotation.set(rx, Math.PI * 0.25, rz);
    attachOutline(loop, softOutline);
    bow.add(loop);
  }

  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 10), ribbonMat);
  knot.scale.set(1.1, 0.9, 1.1);
  knot.position.y = 0.012;
  attachOutline(knot, softOutline);
  bow.add(knot);

  // Curling front ribbon tails resting cleanly inside box top bounds
  for (const side of [-1, 1] as const) {
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.006, 0.072), ribbonMat);
    tail.position.set(side * 0.026, -0.004, depth * 0.24);
    tail.rotation.y = side * -0.42;
    tail.rotation.x = 0.08;
    attachOutline(tail, softOutline);
    bow.add(tail);
  }
  group.add(bow);

  appendBoxAccessories(group, topper, width, depth, inkHex, ctx, softOutline);
  return group;
};

export const buildTuckFlapTopper: EngineTopperFactory = (
  topper: TopperSpec,
  container: ContainerSpec,
  ctx: EngineBuildContext,
): THREE.Group => {
  const metrics = resolveBoxMetrics(container, ctx.metrics);
  const width = metrics.width ?? 0.34;
  const depth = metrics.depth ?? 0.3;
  const heightScale = topper.heightScale ?? 1.0;
  const inkHex = extractInkHex(ctx);
  const softOutline = createSharedOutlineMaterial(inkHex, ctx.uniforms, 0.72);

  const group = new THREE.Group();
  group.name = 'topper_tuck_flap';
  group.position.y = metrics.topY;

  const boxMat = createManagedMaterial({
    kind: 'toon',
    color: topper.color,
    uniforms: ctx.uniforms,
    paletteRole: matchesPaletteHex(topper.color, ctx.palette?.secondary) ? 'secondary' : undefined,
  });
  const accentMat = createManagedMaterial({
    kind: 'toon',
    color: topper.accessoryColor ?? '#FFB703',
    uniforms: ctx.uniforms,
    paletteRole: matchesPaletteHex(topper.accessoryColor, ctx.palette?.accent) ? 'accent' : undefined,
  });
  const inkMat = createManagedMaterial({
    kind: 'toon',
    color: inkHex,
    uniforms: ctx.uniforms,
    paletteRole: 'ink',
  });

  // Top folding lip & front tuck crease tab
  const rim = new THREE.Mesh(new THREE.BoxGeometry(width + 0.008, 0.012, depth + 0.008), boxMat);
  rim.position.y = 0.004;
  attachOutline(rim, softOutline);
  group.add(rim);

  const tuckTab = new THREE.Mesh(new THREE.BoxGeometry(width * 0.42, 0.014, 0.022), accentMat);
  tuckTab.position.set(0, 0.008, depth * 0.46);
  attachOutline(tuckTab, softOutline);
  group.add(tuckTab);

  // Angled collector blind-box display header flap rising along rear edge
  const headerH = 0.135 * heightScale;
  const header = new THREE.Mesh(new THREE.BoxGeometry(width * 0.94, headerH, 0.014), boxMat);
  header.name = 'tuck_flap_header';
  header.position.set(0, headerH * 0.48, -depth * 0.42);
  header.rotation.x = -0.18;
  attachOutline(header, ctx.outlineMat);
  group.add(header);

  // Decorative accent banner across header flap
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.82, headerH * 0.28, 0.018),
    accentMat,
  );
  banner.position.set(0, headerH * 0.16, 0.002);
  attachOutline(banner, softOutline);
  header.add(banner);

  // Punch-hole retail hang slot
  const slot = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.014, 0.02), inkMat);
  slot.position.set(0, headerH * 0.36, 0.002);
  header.add(slot);

  // Side dust-flap ears peeking out neatly within box footprint
  for (const side of [-1, 1] as const) {
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.042, depth * 0.56), boxMat);
    ear.position.set(side * (width * 0.46), 0.024, -depth * 0.08);
    ear.rotation.z = side * -0.22;
    attachOutline(ear, softOutline);
    group.add(ear);
  }

  // Cute star medallion stamp on front half of the lid
  const medallion = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.008, 6), accentMat);
  medallion.position.set(0, 0.013, depth * 0.08);
  attachOutline(medallion, softOutline);
  group.add(medallion);

  appendBoxAccessories(group, topper, width, depth, inkHex, ctx, softOutline);
  return group;
};

export const buildDisplayWindowTopper: EngineTopperFactory = (
  topper: TopperSpec,
  container: ContainerSpec,
  ctx: EngineBuildContext,
): THREE.Group => {
  const metrics = resolveBoxMetrics(container, ctx.metrics);
  const width = metrics.width ?? 0.36;
  const depth = metrics.depth ?? 0.32;
  const heightScale = topper.heightScale ?? 1.0;
  const inkHex = extractInkHex(ctx);
  const softOutline = createSharedOutlineMaterial(inkHex, ctx.uniforms, 0.72);

  const group = new THREE.Group();
  group.name = 'topper_display_window';
  group.position.y = metrics.topY;

  const lidMat = createManagedMaterial({
    kind: 'toon',
    color: topper.color,
    uniforms: ctx.uniforms,
    paletteRole: matchesPaletteHex(topper.color, ctx.palette?.secondary) ? 'secondary' : undefined,
  });
  const accentMat = createManagedMaterial({
    kind: 'toon',
    color: topper.accessoryColor ?? '#F7A8C4',
    uniforms: ctx.uniforms,
    paletteRole: matchesPaletteHex(topper.accessoryColor, ctx.palette?.accent) ? 'accent' : undefined,
  });

  // Raised hollow window collar made from 4 beveled frame bars so skylight glass stays crisp
  const frameT = 0.042;
  const collarH = 0.028 * heightScale;
  const winW = Math.max(0.08, width - frameT * 2);
  const winD = Math.max(0.08, depth - frameT * 2);

  const frontBar = new THREE.Mesh(new THREE.BoxGeometry(width + 0.014, collarH, frameT), lidMat);
  frontBar.name = 'display_window_front_bar';
  frontBar.position.set(0, collarH * 0.3, depth * 0.5 - frameT * 0.5 + 0.004);
  attachOutline(frontBar, softOutline);
  group.add(frontBar);

  const backBar = new THREE.Mesh(new THREE.BoxGeometry(width + 0.014, collarH, frameT), lidMat);
  backBar.name = 'display_window_back_bar';
  backBar.position.set(0, collarH * 0.3, -depth * 0.5 + frameT * 0.5 - 0.004);
  attachOutline(backBar, softOutline);
  group.add(backBar);

  const leftBar = new THREE.Mesh(new THREE.BoxGeometry(frameT, collarH, winD + 0.01), lidMat);
  leftBar.name = 'display_window_left_bar';
  leftBar.position.set(-width * 0.5 + frameT * 0.5 - 0.004, collarH * 0.3, 0);
  attachOutline(leftBar, softOutline);
  group.add(leftBar);

  const rightBar = new THREE.Mesh(new THREE.BoxGeometry(frameT, collarH, winD + 0.01), lidMat);
  rightBar.name = 'display_window_right_bar';
  rightBar.position.set(width * 0.5 - frameT * 0.5 + 0.004, collarH * 0.3, 0);
  attachOutline(rightBar, softOutline);
  group.add(rightBar);

  // Translucent top display skylight pane
  const glass = new THREE.Mesh(
    new THREE.PlaneGeometry(winW + 0.012, winD + 0.012),
    createManagedMaterial({
      kind: 'glass',
      color: inkHex,
      uniforms: ctx.uniforms,
      opacity: 0.58,
      paletteRole: 'ink',
    }),
  );
  glass.name = 'display_window_glass';
  glass.rotation.x = -Math.PI / 2;
  glass.position.y = collarH * 0.55;
  group.add(glass);

  // Bakery box arched carry handle straddling top collar
  const handleR = Math.min(width * 0.28, 0.11) * heightScale;
  const handle = new THREE.Mesh(
    new THREE.TorusGeometry(handleR, 0.009, 8, 22, Math.PI),
    accentMat,
  );
  handle.name = 'display_window_handle';
  handle.position.set(0, collarH * 0.65, 0);
  attachOutline(handle, softOutline);
  group.add(handle);

  // Cute frosting rosettes on the 4 frame corners
  const rosetteGeo = new THREE.SphereGeometry(0.015, 10, 8);
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const rosette = new THREE.Mesh(rosetteGeo, accentMat);
      rosette.scale.set(1.1, 0.72, 1.1);
      rosette.position.set(
        sx * (width * 0.5 - frameT * 0.45),
        collarH * 0.85,
        sz * (depth * 0.5 - frameT * 0.45),
      );
      attachOutline(rosette, softOutline);
      group.add(rosette);
    }
  }

  appendBoxAccessories(group, topper, width, depth, inkHex, ctx, softOutline);
  return group;
};

export const BOX_TOPPERS: Record<string, EngineTopperFactory> = {
  ribbon_bow: buildRibbonBowTopper,
  tuck_flap: buildTuckFlapTopper,
  display_window: buildDisplayWindowTopper,
};
