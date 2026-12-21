import * as THREE from 'three/webgpu';
import {
  isoTuple,
  polarTuple,
  type AttachmentSpec,
  type ContainerSpec,
  type SignboardSpec,
  type SlotTransform,
  type TinySceneSpec,
} from '@tinyverse/schema';
import {
  attachOutline,
  bakeStaticSubtree,
  createManagedMaterial,
  createSharedOutlineMaterial,
  type ContainerMetrics,
  type EngineBuildContext,
  type EnginePartFactory,
} from '@tinyverse/engine';

// ---------------------------------------------------------------------------
// Offline SVG Data-URI Helper
// ---------------------------------------------------------------------------

export function svgToDataUri(svg: string): string {
  const compact = svg.replace(/\s+/g, ' ').trim();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(compact)}`;
}

// ---------------------------------------------------------------------------
// Single Source of Truth: DrinkDiora Anchors & Slots
// ---------------------------------------------------------------------------

export const FRONT_HERO_SAFE_ZONE = {
  centerTheta: Math.PI / 4,
  halfAngleRad: 0.87,
  minY: 0.14,
} as const;

const ANNEX_SLIDE_TOP = isoTuple(0.235, 0.144, 0.11);
const ANNEX_SLIDE_MID = isoTuple(0.235, 0.072, 0.228);
const ANNEX_SLIDE_BOT = isoTuple(0.235, 0.016, 0.345);

export const ANNEX_SLIDE_ANCHORS = {
  leftAnnex: { r: -0.25, f: 0.02, w: 0.17, h: 0.112, d: 0.15, deckY: 0.13 },
  rightAnnex: { r: 0.275, f: 0.02, w: 0.22, h: 0.126, d: 0.18, deckY: 0.144 },
  upperDeck: { r: 0.255, f: -0.06, w: 0.15, d: 0.12, y: 0.27 },
  slideTop: ANNEX_SLIDE_TOP,
  slideMid: ANNEX_SLIDE_MID,
  slideBot: ANNEX_SLIDE_BOT,
  stairR: 0.345,
  stairStartF: 0.125,
  stairStepF: 0.034,
  stairCount: 5,
  signboard: { r: -0.255, f: 0.255 },
  slots: {
    lid_edge: {
      position: [0.095, 0.056, -0.06] as [number, number, number],
      yawDeg: 45,
      relativeToContainerTop: true,
    },
    slide_top: { position: ANNEX_SLIDE_TOP, yawDeg: 45 },
    balcony_left: { position: isoTuple(-0.25, 0.13, 0.045), yawDeg: 45 },
    balcony_right: { position: isoTuple(0.26, 0.278, -0.055), yawDeg: 45 },
    door_front: { position: isoTuple(-0.11, 0, 0.39), yawDeg: 45 },
    corner_left: { position: isoTuple(-0.37, 0, 0.14), yawDeg: 40 },
    corner_front_left: { position: isoTuple(0.05, 0, 0.455), yawDeg: 50 },
    corner_front_right: { position: isoTuple(0.47, 0, 0.02), yawDeg: 35 },
    rear_right: { position: [0.08, 0.0, -0.37] as [number, number, number], yawDeg: -135 },
  } satisfies Record<string, SlotTransform>,
};

const CS_START_THETA = Math.PI / 4 + 0.56;
const CS_END_THETA = CS_START_THETA + 1.02;
const CS_BALC_THETA = CS_END_THETA + 0.18;
const CS_BALC_RADIUS = 0.265;
const CS_BALC_Y = 0.21;
const CS_ROOF_BALC_CENTER = Math.PI / 4 + 0.48;

export const CURVED_STAIR_ANCHORS = {
  startTheta: CS_START_THETA,
  endTheta: CS_END_THETA,
  balcTheta: CS_BALC_THETA,
  balcRadius: CS_BALC_RADIUS,
  balcY: CS_BALC_Y,
  stepCount: 9,
  roofBalconyCenter: CS_ROOF_BALC_CENTER,
  patio: { r: -0.23, f: 0.13 },
  signboard: { r: 0.14, f: 0.31 },
  slots: {
    lid_edge: {
      position: polarTuple(CS_ROOF_BALC_CENTER, 0.027, 0.182),
      yawDeg: 45,
      relativeToContainerTop: true,
    },
    balcony_upper: {
      position: polarTuple(CS_BALC_THETA, CS_BALC_Y + 0.012, CS_BALC_RADIUS),
      yawDeg: 45,
    },
    patio_front: { position: isoTuple(-0.22, 0, 0.26), yawDeg: 45 },
    door_front: { position: isoTuple(-0.02, 0, 0.39), yawDeg: 45 },
    corner_left: { position: isoTuple(0.28, 0, 0.22), yawDeg: 45 },
    corner_right: { position: isoTuple(0.35, 0, -0.18), yawDeg: 35 },
    corner_front_left: { position: isoTuple(-0.36, 0, 0.22), yawDeg: 45 },
    rear_left: { position: [-0.36, 0.0, -0.14] as [number, number, number], yawDeg: -135 },
  } satisfies Record<string, SlotTransform>,
};

export const CURVED_STAIR_FLAT_SLOTS: Record<string, SlotTransform> = {
  ...CURVED_STAIR_ANCHORS.slots,
  lid_edge: {
    position: isoTuple(0.025, 0.058, 0.02),
    yawDeg: 45,
    relativeToContainerTop: true,
  },
  lid_prop: {
    position: isoTuple(-0.075, 0.058, -0.02),
    yawDeg: 45,
    relativeToContainerTop: true,
  },
};

export const DRINK_SLOTS: Record<string, Record<string, SlotTransform>> = {
  annex_slide: ANNEX_SLIDE_ANCHORS.slots,
  curved_stair_cream: CURVED_STAIR_ANCHORS.slots,
  curved_stair_flat: CURVED_STAIR_FLAT_SLOTS,
};

// ---------------------------------------------------------------------------
// Coordinate & Container Metrics Helpers
// ---------------------------------------------------------------------------

export function isoPos(right: number, up: number, forward: number): THREE.Vector3 {
  const [x, y, z] = isoTuple(right, up, forward);
  return new THREE.Vector3(x, y, z);
}

export function resolveContainerMetrics(
  container: ContainerSpec,
  override?: ContainerMetrics,
): ContainerMetrics {
  if (override) return override;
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
  if (container.shape === 'parametric_tiers') {
    const height = container.tiers.reduce((acc, t) => acc + t.height, 0);
    const maxR = container.tiers.reduce((acc, t) => Math.max(acc, t.radius), 0.16);
    const topR = container.tiers[container.tiers.length - 1]?.radius ?? maxR;
    return { topY: height, topRadius: topR, bottomRadius: maxR, height, width: maxR * 2, depth: maxR * 2 };
  }
  const h = container.targetHeight ?? 0.4;
  return { topY: h, topRadius: 0.2, bottomRadius: 0.2, height: h, width: 0.4, depth: 0.4 };
}

export function cupSurfaceTransform(
  metrics: ContainerMetrics,
  theta: number,
  y: number,
  radialOffset = 0.006,
): { position: THREE.Vector3; rotationY: number; rotationX: number; radius: number } {
  const t = Math.max(0, Math.min(1, y / Math.max(1e-4, metrics.height)));
  const r = metrics.bottomRadius + (metrics.topRadius - metrics.bottomRadius) * t + radialOffset;
  const slopeTilt = Math.atan2(metrics.topRadius - metrics.bottomRadius, metrics.height);
  return {
    position: new THREE.Vector3(Math.sin(theta) * r, y, Math.cos(theta) * r),
    rotationY: theta,
    rotationX: slopeTilt,
    radius: r,
  };
}

// ---------------------------------------------------------------------------
// Canvas Textures (browser-safe, gracefully return null in headless Node)
// ---------------------------------------------------------------------------

export function createHangingDrinkTexture(
  cupHex: string,
  topHex: string,
  ink: string,
  variant: 'cream' | 'flat' = 'cream',
  label?: string,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFF8EE';
  ctx.fillRect(0, 0, 160, 192);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 140, 172);

  if (variant === 'cream') {
    ctx.fillStyle = topHex;
    ctx.beginPath();
    ctx.arc(80, 76, 30, Math.PI, 0);
    ctx.arc(68, 72, 20, Math.PI, 0);
    ctx.arc(92, 72, 20, Math.PI, 0);
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.fillStyle = cupHex;
    ctx.beginPath();
    ctx.moveTo(46, 78);
    ctx.lineTo(114, 78);
    ctx.lineTo(102, 152);
    ctx.lineTo(58, 152);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.fillStyle = cupHex;
    ctx.fillRect(22, 22, 116, 112);
    ctx.lineWidth = 6;
    ctx.strokeRect(22, 22, 116, 112);
    ctx.fillStyle = topHex;
    ctx.beginPath();
    ctx.moveTo(52, 62);
    ctx.lineTo(108, 62);
    ctx.lineTo(98, 118);
    ctx.lineTo(62, 118);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFDF8';
    ctx.fillRect(46, 48, 68, 16);
    ctx.strokeRect(46, 48, 68, 16);
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    const hangText = (label ?? 'CAFE').slice(0, 12).toUpperCase();
    ctx.font = hangText.length > 8 ? 'bold 15px sans-serif' : 'bold 20px sans-serif';
    ctx.fillText(hangText, 80, 164);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData.ownsTexture = true;
  tex.needsUpdate = true;
  return tex;
}

export function createEasterEggTexture(
  text: string,
  bg: string,
  ink: string,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 256, 160);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 240, 144);
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText(text.slice(0, 14), 128, 78);
  ctx.font = '20px sans-serif';
  ctx.fillText('★ SECRET BACK ★', 128, 118);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData.ownsTexture = true;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Architectural Parts (all use public @tinyverse/engine facade + paletteRole)
// ---------------------------------------------------------------------------

export function makeStripedAwningCanopy(
  width: number,
  depth: number,
  spec: TinySceneSpec,
  ctx: EngineBuildContext,
  thinOutline: THREE.Material,
  stripeCount = 6,
): THREE.Group {
  const awning = new THREE.Group();
  const stripeW = width / stripeCount;
  const mats = [
    createManagedMaterial({
      kind: 'toon',
      color: spec.palette.awning[0],
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.55,
      receiveSnow: true,
      paletteRole: 'awning0',
    }),
    createManagedMaterial({
      kind: 'toon',
      color: spec.palette.awning[1],
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.55,
      receiveSnow: true,
      paletteRole: 'awning1',
    }),
  ];
  const inkMat = createManagedMaterial({
    kind: 'toon',
    color: spec.palette.ink,
    uniforms: ctx.uniforms,
    preserveMapBrightness: 0.4,
    receiveSnow: false,
    paletteRole: 'ink',
  });

  const slopeGroup = new THREE.Group();
  slopeGroup.rotation.x = 0.34;
  const stripeGeo = new THREE.BoxGeometry(stripeW - 0.001, 0.016, depth);
  const tabGeo = new THREE.BoxGeometry(stripeW - 0.002, 0.01, 0.01);
  const lobeGeo = new THREE.CylinderGeometry(stripeW * 0.46, stripeW * 0.46, 0.01, 10);
  lobeGeo.rotateX(Math.PI / 2);

  for (let i = 0; i < stripeCount; i++) {
    const sx = -width * 0.5 + (i + 0.5) * stripeW;
    const mat = mats[i % 2];
    const strip = new THREE.Mesh(stripeGeo, mat);
    strip.position.set(sx, 0.004, 0);
    attachOutline(strip, thinOutline);
    slopeGroup.add(strip);

    const tab = new THREE.Mesh(tabGeo, mat);
    tab.position.set(sx, -0.015, depth * 0.48);
    awning.add(tab);

    const lobe = new THREE.Mesh(lobeGeo, mat);
    lobe.position.set(sx, -0.018, depth * 0.48);
    attachOutline(lobe, thinOutline);
    awning.add(lobe);
  }
  awning.add(slopeGroup);

  const crease = new THREE.Mesh(new THREE.BoxGeometry(width + 0.002, 0.005, 0.006), inkMat);
  crease.position.set(0, -0.01, depth * 0.49);
  awning.add(crease);

  return awning;
}

export function makeRoundWindow(
  radius: number,
  frameHex: string,
  ctx: EngineBuildContext,
  thinOutline: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const frameMat = createManagedMaterial({
    kind: 'toon',
    color: frameHex,
    uniforms: ctx.uniforms,
    paletteRole: 'secondary',
  });
  const frame = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.2, 8, 22), frameMat);
  attachOutline(frame, thinOutline);
  g.add(frame);

  const pane = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 0.9, 20),
    createManagedMaterial({
      kind: 'toon',
      color: '#FFCF70',
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.78,
      receiveSnow: false,
    }),
  );
  pane.position.z = 0.002;
  pane.name = 'window_pane';
  g.add(pane);

  const barV = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.14, radius * 1.78, 0.006), frameMat);
  barV.position.z = 0.005;
  g.add(barV);
  const barH = new THREE.Mesh(new THREE.BoxGeometry(radius * 1.78, radius * 0.14, 0.006), frameMat);
  barH.position.z = 0.005;
  g.add(barH);
  return g;
}

export function makeBoxWindow(
  w: number,
  h: number,
  frameHex: string,
  ctx: EngineBuildContext,
  thinOutline: THREE.Material,
  withMullions = true,
): THREE.Group {
  const g = new THREE.Group();
  const frameMat = createManagedMaterial({
    kind: 'toon',
    color: frameHex,
    uniforms: ctx.uniforms,
  });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, h + 0.02, 0.016), frameMat);
  attachOutline(frame, thinOutline);
  g.add(frame);

  const pane = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    createManagedMaterial({
      kind: 'toon',
      color: '#FFCF70',
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.78,
      receiveSnow: false,
    }),
  );
  pane.position.z = 0.01;
  pane.name = 'window_pane';
  g.add(pane);

  if (withMullions) {
    const barV = new THREE.Mesh(new THREE.BoxGeometry(0.008, h, 0.005), frameMat);
    barV.position.z = 0.012;
    g.add(barV);
    const barH = new THREE.Mesh(new THREE.BoxGeometry(w, 0.008, 0.005), frameMat);
    barH.position.z = 0.012;
    g.add(barH);
  }
  return g;
}

export function makeRailingSegment(
  length: number,
  height: number,
  mat: THREE.Material,
  thinOutline: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(length, 0.01, 0.012), mat);
  top.position.y = height;
  attachOutline(top, thinOutline);
  g.add(top);
  const mid = new THREE.Mesh(new THREE.BoxGeometry(length, 0.007, 0.009), mat);
  mid.position.y = height * 0.5;
  g.add(mid);
  const count = Math.max(2, Math.round(length / 0.045) + 1);
  for (let i = 0; i < count; i++) {
    const x = -length * 0.5 + (i / (count - 1)) * length;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.009, height, 0.009), mat);
    post.position.set(x, height * 0.5, 0);
    g.add(post);
  }
  return g;
}

export function makeStepBlock(
  w: number,
  h: number,
  d: number,
  treadHex: string,
  riserHex: string,
  inkHex: string,
  ctx: EngineBuildContext,
  thinOutline: THREE.Material,
  leadingEdge: '+z' | '-x' = '+z',
): THREE.Group {
  const g = new THREE.Group();
  const treadMat = createManagedMaterial({
    kind: 'toon',
    color: treadHex,
    uniforms: ctx.uniforms,
    preserveMapBrightness: 0.72,
  });
  const riserMat = createManagedMaterial({
    kind: 'toon',
    color: riserHex,
    uniforms: ctx.uniforms,
    preserveMapBrightness: 0.55,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [
    riserMat,
    riserMat,
    treadMat,
    riserMat,
    riserMat,
    riserMat,
  ]);
  attachOutline(body, thinOutline);
  g.add(body);

  const inkMat = createManagedMaterial({
    kind: 'toon',
    color: inkHex,
    uniforms: ctx.uniforms,
    preserveMapBrightness: 0.95,
    receiveSnow: false,
    paletteRole: 'ink',
  });
  const nosing =
    leadingEdge === '+z'
      ? new THREE.Mesh(new THREE.BoxGeometry(w + 0.002, 0.0055, 0.006), inkMat)
      : new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.0055, d + 0.002), inkMat);
  if (leadingEdge === '+z') {
    nosing.position.set(0, h * 0.5 + 0.001, d * 0.5 + 0.001);
  } else {
    nosing.position.set(-w * 0.5 - 0.001, h * 0.5 + 0.001, 0);
  }
  nosing.raycast = () => {};
  g.add(nosing);
  return g;
}

export function makeSmoothSlide(
  slideCurve: THREE.CatmullRomCurve3,
  bedMat: THREE.Material,
  railMat: THREE.Material,
  thinOutline: THREE.Material,
  bedW = 0.068,
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'drink_slide';

  const samples = 20;
  const pts = slideCurve.getPoints(samples);
  const rightVec = isoPos(1, 0, 0).normalize();
  const halfW = bedW * 0.5;
  const thick = 0.016;

  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= samples; i++) {
    const p = pts[i];
    const tl = p.clone().addScaledVector(rightVec, -halfW);
    const tr = p.clone().addScaledVector(rightVec, halfW);
    const bl = tl.clone().setY(tl.y - thick);
    const br = tr.clone().setY(tr.y - thick);
    positions.push(tl.x, tl.y, tl.z, tr.x, tr.y, tr.z, bl.x, bl.y, bl.z, br.x, br.y, br.z);
    if (i < samples) {
      const a = i * 4;
      const b = a + 4;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
      indices.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
      indices.push(a, a + 2, b, a + 2, b + 2, b);
      indices.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3);
    }
  }
  indices.push(0, 1, 2, 1, 3, 2);
  const last = samples * 4;
  indices.push(last, last + 2, last + 1, last + 1, last + 2, last + 3);

  const chuteGeo = new THREE.BufferGeometry();
  chuteGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  chuteGeo.setIndex(indices);
  chuteGeo.computeVertexNormals();
  const chute = new THREE.Mesh(chuteGeo, bedMat);
  attachOutline(chute, thinOutline);
  g.add(chute);

  const railR = 0.011;
  for (const side of [-1, 1] as const) {
    const railPts = pts.map((p) =>
      p
        .clone()
        .addScaledVector(rightVec, side * (halfW - 0.002))
        .add(new THREE.Vector3(0, 0.012, 0)),
    );
    const rail = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(railPts), 22, railR, 8, false),
      railMat,
    );
    attachOutline(rail, thinOutline);
    g.add(rail);

    for (const endPt of [railPts[0], railPts[railPts.length - 1]]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(railR, 8, 8), railMat);
      cap.position.copy(endPt);
      attachOutline(cap, thinOutline);
      g.add(cap);
    }
  }

  return g;
}

export function makeBushCluster(
  scale: number,
  baseHex: string,
  ctx: EngineBuildContext,
  thinOutline: THREE.Material,
  flowerHex?: string,
): THREE.Group {
  const g = new THREE.Group();
  const shades = [baseHex, '#7EC259', '#9BE072'];
  const puffs: Array<[number, number, number, number]> = [
    [0, 0.036, 0, 0.046],
    [-0.034, 0.026, 0.016, 0.034],
    [0.036, 0.028, 0.01, 0.036],
    [0.006, 0.024, -0.03, 0.034],
  ];
  puffs.forEach(([x, y, z, r], i) => {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(r, 12, 10),
      createManagedMaterial({ kind: 'toon', color: shades[i % shades.length], uniforms: ctx.uniforms }),
    );
    m.position.set(x, y, z);
    m.scale.set(1.08, 0.86, 1.08);
    attachOutline(m, thinOutline);
    g.add(m);
  });
  if (flowerHex) {
    const fMat = createManagedMaterial({ kind: 'toon', color: flowerHex, uniforms: ctx.uniforms });
    for (const [x, y, z] of [
      [-0.018, 0.068, 0.02],
      [0.028, 0.056, 0.022],
      [0.008, 0.072, -0.014],
    ] as const) {
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.013, 8, 6), fMat);
      f.position.set(x, y, z);
      g.add(f);
    }
  }
  g.scale.setScalar(scale);
  return g;
}

export function makePottedPlant(
  scale: number,
  ctx: EngineBuildContext,
  thinOutline: THREE.Material,
  potHex = '#D97A4A',
  leafHex = '#74C458',
): THREE.Group {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.02, 0.036, 10),
    createManagedMaterial({ kind: 'toon', color: potHex, uniforms: ctx.uniforms }),
  );
  pot.position.y = 0.018;
  attachOutline(pot, thinOutline);
  g.add(pot);

  const leafMat = createManagedMaterial({ kind: 'toon', color: leafHex, uniforms: ctx.uniforms });
  for (const [x, y, z, r] of [
    [0, 0.056, 0, 0.026],
    [-0.018, 0.048, 0.01, 0.018],
    [0.018, 0.048, -0.008, 0.018],
  ] as const) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), leafMat);
    s.position.set(x, y, z);
    attachOutline(s, thinOutline);
    g.add(s);
  }
  g.scale.setScalar(scale);
  return g;
}

export function makeLeafyTree(
  scale: number,
  leafHex: string,
  ctx: EngineBuildContext,
  thinOutline: THREE.Material,
  flowerHex?: string,
): THREE.Group {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.024, 0.14, 10),
    createManagedMaterial({ kind: 'toon', color: '#8C5B3E', uniforms: ctx.uniforms }),
  );
  trunk.position.y = 0.07;
  attachOutline(trunk, thinOutline);
  g.add(trunk);

  const crown = makeBushCluster(1.45, leafHex, ctx, thinOutline, flowerHex);
  crown.position.y = 0.115;
  g.add(crown);
  g.scale.setScalar(scale);
  return g;
}

export function makeCafeTableSet(
  ctx: EngineBuildContext,
  thinOutline: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const wood = createManagedMaterial({
    kind: 'toon',
    color: '#C98D54',
    uniforms: ctx.uniforms,
    paletteRole: 'secondary',
  });
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.012, 16), wood);
  top.position.y = 0.056;
  attachOutline(top, thinOutline);
  g.add(top);

  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.012, 0.054, 8), wood);
  leg.position.y = 0.027;
  g.add(leg);

  for (const dir of [-1, 1] as const) {
    const cx = dir * 0.068;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.008, 0.036), wood);
    seat.position.set(cx, 0.032, 0);
    attachOutline(seat, thinOutline);
    g.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.042, 0.036), wood);
    back.position.set(cx + dir * 0.015, 0.052, 0);
    attachOutline(back, thinOutline);
    g.add(back);
    const cLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.03, 6), wood);
    cLeg.position.set(cx, 0.015, 0);
    g.add(cLeg);
  }
  return g;
}

function readSignboardSpec(spec: TinySceneSpec): SignboardSpec {
  const raw = spec.surfaces.signboard?.textCanvas;
  if (raw) return raw;
  return {
    title: spec.id.replace(/^tpl-/, '').toUpperCase().slice(0, 12) || 'TINY CAFE',
    subtitle: 'Daily Special',
    date: '2026-12-21',
    note: '',
    rating: 5,
  };
}

export function makeAFrameSignboard(
  spec: TinySceneSpec,
  ctx: EngineBuildContext,
  thinOutline: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'signboard';
  const woodMat = createManagedMaterial({
    kind: 'toon',
    color: '#C98D54',
    uniforms: ctx.uniforms,
    paletteRole: 'secondary',
  });
  const boardGeo = new THREE.BoxGeometry(0.105, 0.125, 0.014);
  const board = new THREE.Mesh(boardGeo, woodMat);
  board.position.set(0, 0.062, 0.016);
  board.rotation.x = -0.22;
  attachOutline(board, thinOutline);
  g.add(board);

  const faceMat = createManagedMaterial({
    kind: 'toon',
    color: '#2B3034',
    uniforms: ctx.uniforms,
    preserveMapBrightness: 0.9,
    receiveSnow: false,
  });
  faceMat.userData.isSignboardFace = true;
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.086, 0.104), faceMat);
  face.name = 'signboard_face';
  face.userData.isSignboardFace = true;
  face.position.set(0, 0.063, 0.025);
  face.rotation.x = -0.22;
  g.add(face);

  const back = new THREE.Mesh(boardGeo, woodMat);
  back.position.set(0, 0.062, -0.016);
  back.rotation.x = 0.22;
  attachOutline(back, thinOutline);
  g.add(back);

  ctx.registerSignboardTarget?.(face, 'signboard');
  ctx.updateSignboardCanvas?.(face, readSignboardSpec(spec));

  return g;
}

interface RearEasterEggMeta {
  type?: 'takeout_window' | 'note_wall' | 'sticker';
  text?: string;
}

export function makeRearEasterEgg(
  spec: TinySceneSpec,
  metrics: ContainerMetrics,
  ctx: EngineBuildContext,
  thinOutline: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  g.name = 'rear_easter_egg';
  const meta = (spec.metadata?.rearEasterEgg as RearEasterEggMeta | undefined) ?? {};
  const eggType = meta.type ?? 'takeout_window';
  const text = meta.text ?? 'SECRET';
  const surf = cupSurfaceTransform(metrics, Math.PI / 4 + Math.PI, 0.17, 0.014);

  if (eggType === 'takeout_window') {
    g.add(makeBoxWindow(0.14, 0.1, '#7B5B3E', ctx, thinOutline));
    const sill = new THREE.Mesh(
      new THREE.BoxGeometry(0.17, 0.018, 0.048),
      createManagedMaterial({
        kind: 'toon',
        color: '#D4A373',
        uniforms: ctx.uniforms,
        paletteRole: 'secondary',
      }),
    );
    sill.position.set(0, -0.06, 0.022);
    attachOutline(sill, thinOutline);
    g.add(sill);
    const tex = createEasterEggTexture(text, '#FFF3D6', spec.palette.ink);
    if (tex) ctx.registerTexture?.(tex);
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.052, 0.012),
      createManagedMaterial({
        kind: 'toon',
        color: tex ? '#FFFFFF' : '#FFF3D6',
        map: tex,
        uniforms: ctx.uniforms,
        preserveMapBrightness: 0.9,
        receiveSnow: false,
      }),
    );
    sign.name = 'rear_easter_egg_sign';
    sign.position.set(0, 0.095, 0.008);
    attachOutline(sign, thinOutline);
    g.add(sign);
  } else {
    const tex = createEasterEggTexture(text, '#FCE1EC', spec.palette.ink);
    if (tex) ctx.registerTexture?.(tex);
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.115, 0.012),
      createManagedMaterial({
        kind: 'toon',
        color: tex ? '#FFFFFF' : '#FCE1EC',
        map: tex,
        uniforms: ctx.uniforms,
        preserveMapBrightness: 0.9,
        receiveSnow: false,
      }),
    );
    board.name = 'rear_easter_egg_sign';
    board.position.set(0, 0.01, 0.008);
    attachOutline(board, thinOutline);
    g.add(board);
  }

  g.position.copy(surf.position);
  g.rotation.order = 'YXZ';
  g.rotation.y = surf.rotationY;
  g.rotation.x = surf.rotationX;
  return g;
}

// ---------------------------------------------------------------------------
// Reusable procedural_3d Part Factories
// ---------------------------------------------------------------------------

function makePartOutlineMaterial(ctx: EngineBuildContext): THREE.Material {
  const inkHex =
    ctx.palette?.ink ??
    (ctx.outlineMat.userData?.outlineSpec as { inkHex?: string } | undefined)?.inkHex ??
    '#1F1A17';
  return createSharedOutlineMaterial(inkHex, ctx.uniforms);
}

export const DRINK_PARTS: Record<string, EnginePartFactory> = {
  potted_plant: (attachment: AttachmentSpec, ctx: EngineBuildContext) => {
    const partOutline = makePartOutlineMaterial(ctx);
    const plant = makePottedPlant(attachment.transform?.scale ?? 1.0, ctx, partOutline);
    plant.name = `part_${attachment.id}`;
    bakeStaticSubtree(plant, new Set(), { uniforms: ctx.uniforms });
    return plant;
  },
  bush_cluster: (attachment: AttachmentSpec, ctx: EngineBuildContext) => {
    const partOutline = makePartOutlineMaterial(ctx);
    const bush = makeBushCluster(attachment.transform?.scale ?? 1.0, '#72B84A', ctx, partOutline, '#FFFDF8');
    bush.name = `part_${attachment.id}`;
    bakeStaticSubtree(bush, new Set(), { uniforms: ctx.uniforms });
    return bush;
  },
  cafe_table: (attachment: AttachmentSpec, ctx: EngineBuildContext) => {
    const partOutline = makePartOutlineMaterial(ctx);
    const table = makeCafeTableSet(ctx, partOutline);
    table.scale.setScalar(attachment.transform?.scale ?? 1.0);
    table.name = `part_${attachment.id}`;
    bakeStaticSubtree(table, new Set(), { uniforms: ctx.uniforms });
    return table;
  },
};
