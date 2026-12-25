import * as THREE from 'three/webgpu';
import {
  createDripGanacheMaterial,
  createGoldMaterial,
  createManagedMaterial,
  createPearlMaterial,
  createPipingMaterial,
  createSatinRibbonMaterial,
  type EngineBuildContext,
  type EnginePartFactory,
} from '@tinyverse/engine';
import type { AttachmentSpec } from '@tinyverse/schema';

export const CAKE_TOPPER_IDS = [
  'sign_hbd_gold',
  'sign_cloud',
  'sign_acrylic_heart',
  'candle_spiral',
  'candle_minimal',
  'candle_number',
  'bow_satin',
  'fruit_strawberry',
  'fruit_blueberry',
  'macaron',
  'flower_daisy',
  'pearl_chain',
  'mini_crown',
] as const;

export type CakeTopperId = (typeof CAKE_TOPPER_IDS)[number];

/**
 * Normalizes SweetDraft topper geometry (~0.75 cake radius) down to TinyVerse
 * miniature parametric_tiers proportions (~0.24 cake radius => ~0.32x).
 */
const TOPPER_UNIT_SCALE = 0.32;
const SHADOW_COLOR = '#4A3832';
const SHADOW_OPACITY = 0.16;
const CHAMPAGNE_GOLD = '#DFBC70';
const HEX_COLOR_RE = /^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/;
const NOOP_RAYCAST = () => {};

function resolveHex(candidate: string | undefined, fallback: string): string {
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (HEX_COLOR_RE.test(trimmed)) return trimmed;
  }
  return fallback;
}

function addContactShadow(
  group: THREE.Group,
  radiusX: number,
  radiusZ = radiusX,
  opacity = SHADOW_OPACITY,
): void {
  const geo = new THREE.CircleGeometry(1, 24);
  geo.rotateX(-Math.PI / 2);
  const mat = createManagedMaterial({
    kind: 'unlit',
    color: SHADOW_COLOR,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  const shadow = new THREE.Mesh(geo, mat);
  shadow.name = 'topper_contact_shadow';
  shadow.position.y = 0.002;
  shadow.scale.set(radiusX, 1, radiusZ);
  shadow.raycast = NOOP_RAYCAST;
  group.add(shadow);
}

function groundObject(obj: THREE.Object3D, targetMinY = 0): void {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  if (Number.isFinite(box.min.y)) {
    obj.position.y += targetMinY - box.min.y;
  }
}

function enableShadows(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh && !child.userData.noCastShadow && child.name !== 'topper_contact_shadow') {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

function createCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.ownsTexture = true;
  tex.needsUpdate = true;
  return tex;
}

function createRoundedArchShape(width: number, height: number, cornerRadius: number): THREE.Shape {
  const hw = width / 2;
  const r = Math.min(cornerRadius, hw * 0.6, height * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, 0);
  shape.lineTo(hw - r, 0);
  shape.quadraticCurveTo(hw, 0, hw, r);
  shape.lineTo(hw, height - r);
  shape.quadraticCurveTo(hw, height, hw - r, height);
  shape.lineTo(-hw + r, height);
  shape.quadraticCurveTo(-hw, height, -hw, height - r);
  shape.lineTo(-hw, r);
  shape.quadraticCurveTo(-hw, 0, -hw + r, 0);
  return shape;
}

function createUprightHeartShape(halfWidth: number, height: number): THREE.Shape {
  const shape = new THREE.Shape();
  const segments = 72;
  const rawPts: Array<{ x: number; y: number }> = [];
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < segments; i += 1) {
    const t = (i / segments) * Math.PI * 2;
    const sinT = Math.sin(t);
    const rx = 16 * sinT * sinT * sinT;
    const ry =
      13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    rawPts.push({ x: rx, y: ry });
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
  }

  const rawHeight = Math.max(1e-4, maxY - minY);
  for (let i = 0; i < rawPts.length; i += 1) {
    const px = (rawPts[i].x / 16) * halfWidth;
    const py = ((rawPts[i].y - minY) / rawHeight) * height;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }
  shape.closePath();
  return shape;
}

function createCloudShape(width: number, height: number): THREE.Shape {
  const shape = new THREE.Shape();
  const s = width / 2;
  const h = height;
  shape.moveTo(-s * 0.72, 0);
  shape.lineTo(s * 0.72, 0);
  shape.bezierCurveTo(s * 1.05, 0, s * 1.06, h * 0.56, s * 0.68, h * 0.62);
  shape.bezierCurveTo(s * 0.66, h * 0.96, s * 0.28, h * 1.06, s * 0.14, h * 0.88);
  shape.bezierCurveTo(-s * 0.02, h * 1.12, -s * 0.42, h * 1.04, -s * 0.46, h * 0.74);
  shape.bezierCurveTo(-s * 0.98, h * 0.74, -s * 1.06, 0, -s * 0.72, 0);
  shape.closePath();
  return shape;
}

function createFlameMesh(baseY: number, height: number, radius: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'candle_flame_group';

  const wickPts = [
    new THREE.Vector3(0, baseY - 0.032, 0),
    new THREE.Vector3(0.002, baseY - 0.012, 0.001),
    new THREE.Vector3(0.004, baseY + 0.004, 0.002),
  ];
  const wickCurve = new THREE.CatmullRomCurve3(wickPts);
  const wickGeo = new THREE.TubeGeometry(wickCurve, 8, 0.0032, 6, false);
  const wickMat = createManagedMaterial({ kind: 'standard', color: '#342522', roughness: 0.92 });
  const wick = new THREE.Mesh(wickGeo, wickMat);
  wick.name = 'candle_wick';
  group.add(wick);

  const profile: THREE.Vector2[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const r = Math.max(0.0008, Math.sin(Math.pow(t, 0.68) * Math.PI) * radius * (1 - 0.35 * t));
    profile.push(new THREE.Vector2(r, t * height));
  }
  const flameGeo = new THREE.LatheGeometry(profile, 18);
  flameGeo.computeVertexNormals();
  const flameMat = createManagedMaterial({
    kind: 'standard',
    color: '#FFF4C8',
    roughness: 0.2,
    emissive: '#FF9A36',
    emissiveIntensity: 2.2,
  });
  const flame = new THREE.Mesh(flameGeo, flameMat);
  flame.name = 'candle_flame';
  flame.position.set(0.003, baseY - 0.004, 0.001);
  flame.userData.noCastShadow = true;
  group.add(flame);

  const haloGeo = new THREE.SphereGeometry(radius * 1.45, 14, 12);
  haloGeo.scale(1, 1.8, 1);
  const haloMat = createManagedMaterial({
    kind: 'unlit',
    color: '#FFD07A',
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(haloGeo, haloMat);
  halo.name = 'candle_flame_halo';
  halo.position.set(0.003, baseY + height * 0.38, 0.001);
  halo.userData.noCastShadow = true;
  group.add(halo);

  return group;
}

function buildSignHbdGold(group: THREE.Group, overrideColor?: string, ctx?: EngineBuildContext): void {
  const goldMat = createGoldMaterial(0.2, overrideColor ?? CHAMPAGNE_GOLD);

  const stemGeo = new THREE.CylinderGeometry(0.0068, 0.0062, 0.2, 12);
  for (const sx of [-0.11, 0.11]) {
    const stem = new THREE.Mesh(stemGeo, goldMat);
    stem.name = sx < 0 ? 'sign_stem_left' : 'sign_stem_right';
    stem.position.set(sx, 0.1, 0);
    group.add(stem);
  }

  const plaqueShape = createRoundedArchShape(0.48, 0.2, 0.048);
  const plaqueGeo = new THREE.ExtrudeGeometry(plaqueShape, {
    depth: 0.011,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 3,
  });
  plaqueGeo.translate(0, 0, -0.0055);
  plaqueGeo.computeVertexNormals();
  const plaque = new THREE.Mesh(plaqueGeo, goldMat);
  plaque.name = 'sign_plaque_gold';
  plaque.position.set(0, 0.2, 0);
  group.add(plaque);

  const tex = createCanvasTexture(512, 224, (c, w, h) => {
    const grad = c.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#FFFDF7');
    grad.addColorStop(0.5, '#FAF0DC');
    grad.addColorStop(1, '#F5E4C3');
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);

    c.strokeStyle = '#C99B3B';
    c.lineWidth = 8;
    c.strokeRect(18, 18, w - 36, h - 36);

    c.strokeStyle = 'rgba(201, 155, 59, 0.45)';
    c.lineWidth = 2;
    c.strokeRect(30, 30, w - 60, h - 60);

    c.fillStyle = '#9D7120';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = 'italic 600 62px Georgia, "Times New Roman", serif';
    c.fillText('Happy', w / 2, h * 0.36);
    c.font = 'italic 700 68px Georgia, "Times New Roman", serif';
    c.fillText('Birthday', w / 2, h * 0.69);
  });

  if (tex) {
    ctx?.registerTexture?.(tex);
    const faceMat = createManagedMaterial({
      kind: 'standard',
      color: '#FFFFFF',
      map: tex,
      roughness: 0.34,
      metalness: 0.12,
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.43, 0.165), faceMat);
    face.name = 'sign_plaque_face';
    face.position.set(0, 0.3, 0.011);
    group.add(face);
  } else {
    const trimMat = createPipingMaterial('#FFF6E3', 0.35);
    const inlay = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.15, 0.004), trimMat);
    inlay.name = 'sign_plaque_face_fallback';
    inlay.position.set(0, 0.3, 0.01);
    group.add(inlay);

    const barTop = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.016, 0.005), goldMat);
    barTop.position.set(0, 0.325, 0.012);
    group.add(barTop);
    const barBot = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.016, 0.005), goldMat);
    barBot.position.set(0, 0.275, 0.012);
    group.add(barBot);
  }

  addContactShadow(group, 0.18, 0.08);
}

function buildSignCloud(group: THREE.Group, overrideColor?: string, ctx?: EngineBuildContext): void {
  const stickGeo = new THREE.CylinderGeometry(0.0085, 0.0075, 0.2, 12);
  const stickMat = createManagedMaterial({ kind: 'standard', color: '#D5B48C', roughness: 0.82 });
  const stick = new THREE.Mesh(stickGeo, stickMat);
  stick.name = 'cloud_stick';
  stick.position.set(0, 0.1, 0);
  group.add(stick);

  const cloudShape = createCloudShape(0.44, 0.22);
  const cloudGeo = new THREE.ExtrudeGeometry(cloudShape, {
    depth: 0.014,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.005,
    bevelSegments: 3,
    curveSegments: 16,
  });
  cloudGeo.translate(0, 0, -0.007);
  cloudGeo.computeVertexNormals();

  const trimMat = createGoldMaterial(0.28);
  const trim = new THREE.Mesh(cloudGeo, trimMat);
  trim.name = 'cloud_gold_trim';
  trim.position.set(0, 0.19, -0.005);
  trim.scale.set(1.04, 1.045, 0.85);
  group.add(trim);

  const cloudMat = createPipingMaterial(resolveHex(overrideColor, '#FFFCF6'), 0.64);
  const cloud = new THREE.Mesh(cloudGeo, cloudMat);
  cloud.name = 'cloud_plaque';
  cloud.position.set(0, 0.195, 0.002);
  group.add(cloud);

  const tex = createCanvasTexture(384, 192, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#C97B63';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = 'italic 600 54px Georgia, "Times New Roman", serif';
    c.fillText('Sweet Day', w / 2, h * 0.56);
    c.fillStyle = '#D9B166';
    c.beginPath();
    c.arc(w * 0.14, h * 0.52, 6, 0, Math.PI * 2);
    c.arc(w * 0.86, h * 0.52, 6, 0, Math.PI * 2);
    c.fill();
  });

  if (tex) {
    ctx?.registerTexture?.(tex);
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.14),
      createManagedMaterial({
        kind: 'unlit',
        color: '#FFFFFF',
        map: tex,
        transparent: true,
        depthWrite: false,
      }),
    );
    label.name = 'cloud_label';
    label.position.set(0, 0.295, 0.016);
    group.add(label);
  }

  addContactShadow(group, 0.15, 0.075);
}

function buildSignAcrylicHeart(group: THREE.Group, overrideColor?: string): void {
  const goldMat = createGoldMaterial(0.24);
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.0072, 0.0068, 0.18, 12), goldMat);
  stick.name = 'acrylic_heart_stick';
  stick.position.set(0, 0.09, 0);
  group.add(stick);

  const heartShape = createUprightHeartShape(0.15, 0.26);
  const heartGeo = new THREE.ExtrudeGeometry(heartShape, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 3,
    curveSegments: 1,
  });
  heartGeo.translate(0, 0, -0.006);
  heartGeo.computeVertexNormals();

  const acrylicMat = createManagedMaterial({
    kind: 'standard',
    color: resolveHex(overrideColor, '#F6B6C4'),
    roughness: 0.14,
    metalness: 0.04,
    transparent: true,
    opacity: 0.76,
  });
  const heart = new THREE.Mesh(heartGeo, acrylicMat);
  heart.name = 'acrylic_heart_plaque';
  heart.position.set(0, 0.17, 0);
  group.add(heart);

  const borderPts = heartShape
    .getPoints(72)
    .slice(0, -1)
    .map((p) => new THREE.Vector3(p.x * 1.03, p.y * 1.03 + 0.166, 0));
  const borderCurve = new THREE.CatmullRomCurve3(borderPts, true);
  const rim = new THREE.Mesh(new THREE.TubeGeometry(borderCurve, 72, 0.0048, 8, true), goldMat);
  rim.name = 'acrylic_heart_rim';
  group.add(rim);

  addContactShadow(group, 0.12, 0.065);
}

function buildCandleSpiral(group: THREE.Group, overrideColor?: string): void {
  const goldMat = createGoldMaterial(0.26);
  const holder = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.025, 0.024, 24), goldMat);
  holder.name = 'candle_spiral_holder';
  holder.position.set(0, 0.012, 0);
  group.add(holder);

  const bodyHeight = 0.39;
  const geo = new THREE.CylinderGeometry(0.018, 0.022, bodyHeight, 28, 36);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 1e-4) continue;
    const theta = Math.atan2(z, x);
    const yNorm = (y + bodyHeight / 2) / bodyHeight;
    const edgeTaper = Math.sin(Math.min(1, Math.max(0, yNorm)) * Math.PI);
    const modulation = 1 + 0.17 * edgeTaper * Math.sin(3 * theta + yNorm * Math.PI * 5.5);
    pos.setX(i, x * modulation);
    pos.setZ(i, z * modulation);
  }
  geo.computeVertexNormals();

  const waxMat = createPipingMaterial(resolveHex(overrideColor, '#F4BAC7'), 0.44);
  const body = new THREE.Mesh(geo, waxMat);
  body.name = 'candle_spiral_wax';
  body.position.set(0, 0.02 + bodyHeight / 2, 0);
  group.add(body);

  group.add(createFlameMesh(0.436, 0.072, 0.016));
  addContactShadow(group, 0.06, 0.06);
}

function buildCandleMinimal(group: THREE.Group, overrideColor?: string): void {
  const goldMat = createGoldMaterial(0.24);
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.024, 0.032, 24), goldMat);
  cup.name = 'candle_minimal_holder';
  cup.position.set(0, 0.016, 0);
  group.add(cup);

  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.0032, 10, 28), goldMat);
  lip.rotation.x = Math.PI / 2;
  lip.position.set(0, 0.032, 0);
  group.add(lip);

  const waxGeo = new THREE.CylinderGeometry(0.0155, 0.0168, 0.32, 24);
  const waxMat = createPipingMaterial(resolveHex(overrideColor, '#FBF4E8'), 0.72);
  const wax = new THREE.Mesh(waxGeo, waxMat);
  wax.name = 'candle_minimal_wax';
  wax.position.set(0, 0.022 + 0.16, 0);
  group.add(wax);

  group.add(createFlameMesh(0.37, 0.066, 0.014));
  addContactShadow(group, 0.055, 0.055);
}

function buildCandleNumber(
  group: THREE.Group,
  digitRaw?: string,
  overrideColor?: string,
  ctx?: EngineBuildContext,
): void {
  const cleaned = typeof digitRaw === 'string' ? digitRaw.trim() : '';
  const digit = /^[0-9]{1,2}$/.test(cleaned) ? cleaned : '1';
  group.userData.digitText = digit;

  const hex = resolveHex(overrideColor, '#D4AF37');
  const waxColor = new THREE.Color(hex);
  const goldMat = createGoldMaterial(0.24);

  const holder = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.026, 0.024, 24), goldMat);
  holder.name = 'candle_number_holder';
  holder.position.set(0, 0.012, 0);
  group.add(holder);

  const plaqueWidth = digit.length > 1 ? 0.27 : 0.22;
  const plaqueHeight = 0.3;
  const plaqueShape = createRoundedArchShape(plaqueWidth, plaqueHeight, 0.056);
  const plaqueGeo = new THREE.ExtrudeGeometry(plaqueShape, {
    depth: 0.044,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.008,
    bevelSegments: 4,
  });
  plaqueGeo.translate(0, 0, -0.022);
  plaqueGeo.computeVertexNormals();

  const isMetallicGold = hex.toUpperCase() === '#D4AF37';
  const waxMat = isMetallicGold
    ? createGoldMaterial(0.26, hex)
    : createPearlMaterial(hex);
  const plaque = new THREE.Mesh(plaqueGeo, waxMat);
  plaque.name = 'candle_number_wax';
  plaque.position.set(0, 0.024, 0);
  group.add(plaque);

  const lum = 0.2126 * waxColor.r + 0.7152 * waxColor.g + 0.0722 * waxColor.b;
  const inkColor = lum > 0.62 ? '#9D6F22' : '#FFFDF7';
  const outlineColor = lum > 0.62 ? 'rgba(255, 253, 247, 0.85)' : 'rgba(92, 62, 24, 0.45)';

  const digitTex = createCanvasTexture(512, 640, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    c.strokeStyle = lum > 0.62 ? 'rgba(157, 111, 34, 0.45)' : 'rgba(255, 250, 236, 0.65)';
    c.lineWidth = 10;
    const pad = 34;
    const r = 64;
    c.beginPath();
    c.moveTo(pad + r, pad);
    c.lineTo(w - pad - r, pad);
    c.quadraticCurveTo(w - pad, pad, w - pad, pad + r);
    c.lineTo(w - pad, h - pad - r);
    c.quadraticCurveTo(w - pad, h - pad, w - pad - r, h - pad);
    c.lineTo(pad + r, h - pad);
    c.quadraticCurveTo(pad, h - pad, pad, h - pad - r);
    c.lineTo(pad, pad + r);
    c.quadraticCurveTo(pad, pad, pad + r, pad);
    c.closePath();
    c.stroke();

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const fontSize = digit.length > 1 ? 300 : 410;
    c.font = `800 ${fontSize}px "SF Pro Rounded", "Arial Rounded MT Bold", Georgia, sans-serif`;
    c.lineJoin = 'round';
    c.shadowColor = 'rgba(42, 26, 18, 0.24)';
    c.shadowBlur = 16;
    c.shadowOffsetY = 8;
    c.lineWidth = 22;
    c.strokeStyle = outlineColor;
    c.strokeText(digit, w / 2, h * 0.53);
    c.fillStyle = inkColor;
    c.fillText(digit, w / 2, h * 0.53);
  });

  if (digitTex) {
    ctx?.registerTexture?.(digitTex);
    const faceGeo = new THREE.PlaneGeometry(plaqueWidth - 0.024, 0.268);
    const faceMat = createManagedMaterial({
      kind: 'unlit',
      color: '#FFFFFF',
      map: digitTex,
      transparent: true,
      depthWrite: false,
    });
    const frontFace = new THREE.Mesh(faceGeo, faceMat);
    frontFace.name = 'candle_number_face_front';
    frontFace.position.set(0, 0.174, 0.0325);
    frontFace.userData.noCastShadow = true;
    group.add(frontFace);

    const backFace = new THREE.Mesh(faceGeo, faceMat);
    backFace.name = 'candle_number_face_back';
    backFace.rotation.y = Math.PI;
    backFace.position.set(0, 0.174, -0.0325);
    backFace.userData.noCastShadow = true;
    group.add(backFace);
  } else {
    const inlayMat = createPipingMaterial(inkColor, 0.35);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.008), inlayMat);
    bar.name = 'candle_number_face_fallback';
    bar.position.set(0, 0.174, 0.032);
    group.add(bar);
  }

  group.add(createFlameMesh(0.34, 0.068, 0.015));
  addContactShadow(group, 0.088, 0.068);
}

function buildBowSatin(group: THREE.Group, overrideColor?: string): void {
  const bow = new THREE.Group();
  bow.name = 'bow_satin_assembly';

  const satinMat = createSatinRibbonMaterial(resolveHex(overrideColor, '#EBBAC5'));

  for (const side of [-1, 1]) {
    const loopPts = [
      new THREE.Vector3(side * 0.014, 0.052, 0),
      new THREE.Vector3(side * 0.072, 0.104, -0.012),
      new THREE.Vector3(side * 0.132, 0.072, -0.004),
      new THREE.Vector3(side * 0.128, 0.022, 0.008),
      new THREE.Vector3(side * 0.066, 0.026, 0.006),
      new THREE.Vector3(side * 0.014, 0.048, 0.002),
    ];
    const loopCurve = new THREE.CatmullRomCurve3(loopPts, true);
    const loopGeo = new THREE.TubeGeometry(loopCurve, 32, 0.021, 14, true);
    loopGeo.scale(1, 1, 0.62);
    const loop = new THREE.Mesh(loopGeo, satinMat);
    loop.name = side < 0 ? 'bow_loop_left' : 'bow_loop_right';
    loop.rotation.y = side * -0.1;
    bow.add(loop);

    const tailPts = [
      new THREE.Vector3(side * 0.018, 0.044, 0.012),
      new THREE.Vector3(side * 0.048, 0.028, 0.048),
      new THREE.Vector3(side * 0.078, 0.016, 0.095),
      new THREE.Vector3(side * 0.1, 0.01, 0.128),
    ];
    const tailCurve = new THREE.CatmullRomCurve3(tailPts);
    const tailGeo = new THREE.TubeGeometry(tailCurve, 18, 0.015, 10, false);
    tailGeo.scale(1, 0.36, 1);
    const tail = new THREE.Mesh(tailGeo, satinMat);
    tail.name = side < 0 ? 'bow_tail_left' : 'bow_tail_right';
    tail.position.y = 0.024;
    bow.add(tail);
  }

  const knotGeo = new THREE.CylinderGeometry(0.025, 0.027, 0.044, 18);
  knotGeo.rotateZ(Math.PI / 2);
  knotGeo.scale(1, 1.08, 0.85);
  const knot = new THREE.Mesh(knotGeo, satinMat);
  knot.name = 'bow_knot';
  knot.position.set(0, 0.052, 0.008);
  bow.add(knot);

  groundObject(bow, 0);
  group.add(bow);
  addContactShadow(group, 0.15, 0.12);
}

function strawberryRadiusAt(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped < 0.001 || clamped > 0.999) return 0.001;
  return Math.sin(Math.pow(clamped, 0.62) * Math.PI) * (0.064 + 0.036 * clamped);
}

function buildFruitStrawberry(group: THREE.Group, overrideColor?: string, ctx?: EngineBuildContext): void {
  const berryGroup = new THREE.Group();
  berryGroup.name = 'strawberry_assembly';

  const validOverride =
    typeof overrideColor === 'string' && HEX_COLOR_RE.test(overrideColor.trim())
      ? overrideColor.trim()
      : undefined;

  const height = 0.19;
  const profile: THREE.Vector2[] = [];
  const steps = 24;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    profile.push(new THREE.Vector2(strawberryRadiusAt(t), t * height));
  }
  const berryGeo = new THREE.LatheGeometry(profile, 32);
  berryGeo.computeVertexNormals();

  const berryTex = validOverride
    ? null
    : createCanvasTexture(256, 256, (c, w, h) => {
        const grad = c.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, '#B31C2B');
        grad.addColorStop(0.32, '#CE2536');
        grad.addColorStop(0.75, '#D92E3C');
        grad.addColorStop(1, '#E6474D');
        c.fillStyle = grad;
        c.fillRect(0, 0, w, h);

        c.fillStyle = 'rgba(246, 208, 120, 0.75)';
        for (let row = 1; row < 8; row += 1) {
          const y = (row / 8.5) * h;
          const cols = row % 2 === 0 ? 12 : 11;
          for (let col = 0; col < cols; col += 1) {
            const x = ((col + (row % 2) * 0.5) / cols) * w;
            c.beginPath();
            c.ellipse(x, y, 2.1, 3.3, 0, 0, Math.PI * 2);
            c.fill();
          }
        }
      });

  if (berryTex) {
    ctx?.registerTexture?.(berryTex);
  }
  const berryMat = berryTex
    ? createManagedMaterial({
        kind: 'standard',
        color: '#FFFFFF',
        map: berryTex,
        roughness: 0.24,
        metalness: 0.02,
      })
    : createDripGanacheMaterial(resolveHex(validOverride, '#CE2436'));

  const berry = new THREE.Mesh(berryGeo, berryMat);
  berry.name = 'strawberry_body';
  berryGroup.add(berry);

  const seedCount = 34;
  const seedGeo = new THREE.SphereGeometry(0.0046, 6, 5);
  seedGeo.scale(0.75, 1.35, 0.55);
  const seedMat = createManagedMaterial({
    kind: 'standard',
    color: '#E8C06A',
    roughness: 0.52,
    metalness: 0.08,
  });
  const seeds = new THREE.InstancedMesh(seedGeo, seedMat, seedCount);
  seeds.name = 'strawberry_seeds';
  const dummy = new THREE.Object3D();
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < seedCount; i += 1) {
    const t = 0.14 + (i / seedCount) * 0.68;
    const angle = i * goldenAngle;
    const r = strawberryRadiusAt(t) * 1.005;
    dummy.position.set(Math.cos(angle) * r, t * height, Math.sin(angle) * r);
    dummy.lookAt(Math.cos(angle) * (r + 1), t * height, Math.sin(angle) * (r + 1));
    dummy.updateMatrix();
    seeds.setMatrixAt(i, dummy.matrix);
  }
  seeds.instanceMatrix.needsUpdate = true;
  berryGroup.add(seeds);

  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0);
  leafShape.quadraticCurveTo(0.022, 0.018, 0.016, 0.044);
  leafShape.quadraticCurveTo(0, 0.068, 0, 0.072);
  leafShape.quadraticCurveTo(0, 0.068, -0.016, 0.044);
  leafShape.quadraticCurveTo(-0.022, 0.018, 0, 0);
  const leafGeo = new THREE.ExtrudeGeometry(leafShape, {
    depth: 0.004,
    bevelEnabled: true,
    bevelThickness: 0.001,
    bevelSize: 0.001,
    bevelSegments: 1,
  });
  leafGeo.rotateX(Math.PI / 2);

  const leafMat = createSatinRibbonMaterial('#4A7A3E');

  for (let i = 0; i < 5; i += 1) {
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.name = `strawberry_calyx_${i}`;
    leaf.position.set(0, height * 0.94, 0);
    leaf.rotation.y = (i / 5) * Math.PI * 2;
    leaf.rotateX(0.32 + (i % 2) * 0.08);
    berryGroup.add(leaf);
  }

  const stemCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, height * 0.92, 0),
    new THREE.Vector3(0.008, height * 1.07, 0.004),
    new THREE.Vector3(0.024, height * 1.16, 0.008),
  ]);
  const stem = new THREE.Mesh(new THREE.TubeGeometry(stemCurve, 10, 0.007, 8, false), leafMat);
  stem.name = 'strawberry_stem';
  berryGroup.add(stem);

  berryGroup.rotation.set(0.22, 0.15, -0.34);
  groundObject(berryGroup, 0);
  group.add(berryGroup);
  addContactShadow(group, 0.105, 0.095);
}

function createMintLeafGeometry(length: number, halfWidth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(halfWidth, length * 0.22, halfWidth * 0.92, length * 0.72, 0, length);
  shape.bezierCurveTo(-halfWidth * 0.92, length * 0.72, -halfWidth, length * 0.22, 0, 0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.0045,
    bevelEnabled: true,
    bevelThickness: 0.0012,
    bevelSize: 0.0012,
    bevelSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildFruitBlueberry(group: THREE.Group): void {
  const cluster = new THREE.Group();
  cluster.name = 'blueberry_cluster';

  const specs = [
    { x: -0.044, y: 0.046, z: 0.012, r: 0.052, color: '#394169', tiltX: 0.35, tiltZ: 0.42 },
    { x: 0.046, y: 0.041, z: 0.02, r: 0.047, color: '#31385C', tiltX: 0.48, tiltZ: -0.3 },
    { x: 0.006, y: 0.039, z: -0.046, r: 0.045, color: '#434C78', tiltX: -0.4, tiltZ: 0.2 },
    { x: -0.002, y: 0.096, z: -0.006, r: 0.041, color: '#363E64', tiltX: 0.12, tiltZ: -0.18 },
  ];

  const crownMat = createManagedMaterial({ kind: 'standard', color: '#1D2036', roughness: 0.85 });

  specs.forEach((b, idx) => {
    const berryUnit = new THREE.Group();
    const berryMat = createSatinRibbonMaterial(b.color);
    const sphereGeo = new THREE.SphereGeometry(b.r, 22, 18);
    sphereGeo.scale(1, 0.88, 1);
    const sphere = new THREE.Mesh(sphereGeo, berryMat);
    sphere.name = `blueberry_${idx}`;
    berryUnit.add(sphere);

    const crown = new THREE.Mesh(
      new THREE.TorusGeometry(b.r * 0.28, b.r * 0.085, 8, 12),
      crownMat,
    );
    crown.rotation.x = Math.PI / 2;
    crown.position.y = b.r * 0.82;
    berryUnit.add(crown);

    berryUnit.position.set(b.x, b.y, b.z);
    berryUnit.rotation.set(b.tiltX, idx * 0.8, b.tiltZ);
    cluster.add(berryUnit);
  });

  const mintMat = createSatinRibbonMaterial('#4B7D45');
  const leafGeo = createMintLeafGeometry(0.115, 0.036);

  const leafA = new THREE.Mesh(leafGeo, mintMat);
  leafA.name = 'blueberry_mint_left';
  leafA.position.set(-0.04, 0.056, -0.025);
  leafA.rotation.set(0.32, -2.1, 0.14);
  cluster.add(leafA);

  const leafB = new THREE.Mesh(leafGeo, mintMat);
  leafB.name = 'blueberry_mint_right';
  leafB.position.set(0.035, 0.058, -0.015);
  leafB.rotation.set(0.28, 1.35, -0.18);
  leafB.scale.setScalar(0.86);
  cluster.add(leafB);

  groundObject(cluster, 0);
  group.add(cluster);
  addContactShadow(group, 0.11, 0.095, 0.07);
}

function buildMacaron(group: THREE.Group, overrideColor?: string): void {
  const macaronGroup = new THREE.Group();
  macaronGroup.name = 'macaron_assembly';

  const shellHex = resolveHex(overrideColor, '#F2C0CC');
  const shellMat = createSatinRibbonMaterial(shellHex);
  const footColor = new THREE.Color(shellHex).multiplyScalar(0.93);
  const footMat = createManagedMaterial({
    kind: 'standard',
    color: `#${footColor.getHexString()}`,
    roughness: 0.78,
  });

  const shellRadius = 0.105;
  const domeProfile: THREE.Vector2[] = [new THREE.Vector2(0.001, 0)];
  const steps = 14;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const angle = (t * Math.PI) / 2;
    domeProfile.push(
      new THREE.Vector2(
        Math.max(0.001, Math.cos(angle) * shellRadius),
        Math.sin(angle) * 0.044,
      ),
    );
  }
  const domeGeo = new THREE.LatheGeometry(domeProfile, 36);
  domeGeo.computeVertexNormals();

  const createFoot = (y: number, name: string): THREE.Mesh => {
    const footGeo = new THREE.TorusGeometry(shellRadius * 0.96, 0.0095, 10, 44);
    footGeo.rotateX(Math.PI / 2);
    const pos = footGeo.getAttribute('position');
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const ang = Math.atan2(pz, px);
      const ruffle = 1 + 0.045 * Math.sin(ang * 22) + 0.02 * Math.cos(ang * 13);
      pos.setX(i, px * ruffle);
      pos.setZ(i, pz * ruffle);
      pos.setY(i, py + 0.0014 * Math.sin(ang * 17));
    }
    footGeo.computeVertexNormals();
    const mesh = new THREE.Mesh(footGeo, footMat);
    mesh.name = name;
    mesh.position.y = y;
    return mesh;
  };

  const topShell = new THREE.Mesh(domeGeo, shellMat);
  topShell.name = 'macaron_shell_top';
  topShell.position.y = 0.022;
  macaronGroup.add(topShell);
  macaronGroup.add(createFoot(0.021, 'macaron_foot_top'));

  const bottomShell = new THREE.Mesh(domeGeo, shellMat);
  bottomShell.name = 'macaron_shell_bottom';
  bottomShell.rotation.x = Math.PI;
  bottomShell.position.y = -0.022;
  macaronGroup.add(bottomShell);
  macaronGroup.add(createFoot(-0.021, 'macaron_foot_bottom'));

  const creamMat = createPipingMaterial('#FFF5E6', 0.68);
  const filling = new THREE.Mesh(
    new THREE.CylinderGeometry(shellRadius * 0.92, shellRadius * 0.92, 0.032, 32),
    creamMat,
  );
  filling.name = 'macaron_filling';
  macaronGroup.add(filling);

  const fillingLip = new THREE.Mesh(
    new THREE.TorusGeometry(shellRadius * 0.9, 0.011, 10, 32),
    creamMat,
  );
  fillingLip.rotation.x = Math.PI / 2;
  macaronGroup.add(fillingLip);

  macaronGroup.rotation.set(0.14, 0.28, THREE.MathUtils.degToRad(22));
  groundObject(macaronGroup, 0);
  group.add(macaronGroup);
  addContactShadow(group, 0.12, 0.105);
}

function buildFlowerDaisy(group: THREE.Group, overrideColor?: string): void {
  const stemMat = createManagedMaterial({ kind: 'standard', color: '#5A8A4B', roughness: 0.68 });
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.01, 0.038, 12), stemMat);
  stem.name = 'daisy_stem';
  stem.position.y = 0.019;
  group.add(stem);

  const head = new THREE.Group();
  head.name = 'daisy_head';
  head.position.set(0, 0.036, 0);
  head.rotation.x = 0.22;

  const calyx = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.016, 0.018, 16), stemMat);
  calyx.position.y = -0.008;
  head.add(calyx);

  const petalMat = createPipingMaterial(resolveHex(overrideColor, '#FFFDF7'), 0.62);
  const petalGeo = new THREE.SphereGeometry(0.03, 14, 10);
  petalGeo.scale(0.68, 0.26, 1.85);

  const petalCount = 12;
  for (let i = 0; i < petalCount; i += 1) {
    const angle = (i / petalCount) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.rotation.y = angle;
    const petal = new THREE.Mesh(petalGeo, petalMat);
    petal.name = `daisy_petal_${i}`;
    petal.position.set(0, i % 2 === 0 ? 0.003 : 0.007, 0.072);
    petal.rotation.x = i % 2 === 0 ? -0.1 : -0.18;
    pivot.add(petal);
    head.add(pivot);
  }

  const centerGeo = new THREE.SphereGeometry(0.044, 20, 14);
  centerGeo.scale(1, 0.56, 1);
  const centerMat = createPipingMaterial('#EBB439', 0.72);
  const center = new THREE.Mesh(centerGeo, centerMat);
  center.name = 'daisy_center';
  center.position.y = 0.012;
  head.add(center);

  groundObject(head, 0.006);
  group.add(head);
  addContactShadow(group, 0.13, 0.125);
}

function buildPearlChain(group: THREE.Group, overrideColor?: string): void {
  const pearlMat = createPearlMaterial(resolveHex(overrideColor, '#FAF4EA'));
  const radii = [0.02, 0.024, 0.028, 0.031, 0.033, 0.031, 0.028, 0.024, 0.02];

  const arcRadius = 0.22;
  const startAngle = -0.92;
  const endAngle = 0.92;

  for (let i = 0; i < radii.length; i += 1) {
    const t = i / (radii.length - 1);
    const ang = startAngle + (endAngle - startAngle) * t;
    const r = radii[i];
    const pearl = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 14), pearlMat);
    pearl.name = `pearl_bead_${i}`;
    pearl.position.set(
      Math.sin(ang) * arcRadius,
      r,
      Math.cos(ang) * arcRadius - arcRadius * 0.78,
    );
    group.add(pearl);
  }

  for (const [idx, ox, oz] of [
    [9, -0.055, -0.018],
    [10, 0.055, -0.018],
  ] as const) {
    const r = 0.016;
    const accent = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 12), pearlMat);
    accent.name = `pearl_accent_${idx}`;
    accent.position.set(ox, r, oz);
    group.add(accent);
  }

  addContactShadow(group, 0.2, 0.095);
}

function buildMiniCrown(group: THREE.Group, overrideColor?: string): void {
  const crown = new THREE.Group();
  crown.name = 'mini_crown_assembly';
  const goldMat = createGoldMaterial(0.2, resolveHex(overrideColor, CHAMPAGNE_GOLD));
  const pearlMat = createPearlMaterial();

  const baseR = 0.102;
  const topR = 0.126;
  const bandHeight = 0.032;

  const wallProfile = [
    new THREE.Vector2(baseR - 0.006, 0),
    new THREE.Vector2(baseR + 0.006, 0),
    new THREE.Vector2(baseR + 0.01, bandHeight),
    new THREE.Vector2(baseR - 0.004, bandHeight),
    new THREE.Vector2(baseR - 0.006, 0),
  ];
  const band = new THREE.Mesh(new THREE.LatheGeometry(wallProfile, 40), goldMat);
  band.name = 'crown_band';
  crown.add(band);

  const lowerRim = new THREE.Mesh(new THREE.TorusGeometry(baseR + 0.004, 0.008, 12, 44), goldMat);
  lowerRim.rotation.x = Math.PI / 2;
  lowerRim.position.y = 0.008;
  crown.add(lowerRim);

  const peaks = 5;
  const spireHeight = 0.145;
  const archPts: THREE.Vector3[] = [];
  const totalSamples = peaks * 12;
  for (let i = 0; i < totalSamples; i += 1) {
    const phase = (i / totalSamples) * peaks;
    const local = phase - Math.floor(phase);
    const angle = (i / totalSamples) * Math.PI * 2;
    const arch = Math.pow(Math.sin(local * Math.PI), 0.72);
    const y = bandHeight + arch * (spireHeight - bandHeight);
    const r = baseR + (topR - baseR) * arch;
    archPts.push(new THREE.Vector3(Math.sin(angle) * r, y, Math.cos(angle) * r));
  }
  const archCurve = new THREE.CatmullRomCurve3(archPts, true);
  const filigree = new THREE.Mesh(new THREE.TubeGeometry(archCurve, 90, 0.0065, 10, true), goldMat);
  filigree.name = 'crown_filigree_arches';
  crown.add(filigree);

  for (let i = 0; i < peaks; i += 1) {
    const peakAngle = ((i + 0.5) / peaks) * Math.PI * 2;
    const valleyAngle = (i / peaks) * Math.PI * 2;

    const topPearl = new THREE.Mesh(new THREE.SphereGeometry(0.014, 16, 12), pearlMat);
    topPearl.name = `crown_peak_pearl_${i}`;
    topPearl.position.set(
      Math.sin(peakAngle) * topR,
      spireHeight + 0.009,
      Math.cos(peakAngle) * topR,
    );
    crown.add(topPearl);

    const bandPearl = new THREE.Mesh(new THREE.SphereGeometry(0.0088, 12, 10), pearlMat);
    bandPearl.name = `crown_band_pearl_${i}`;
    bandPearl.position.set(
      Math.sin(valleyAngle) * (baseR + 0.01),
      bandHeight * 0.56,
      Math.cos(valleyAngle) * (baseR + 0.01),
    );
    crown.add(bandPearl);
  }

  groundObject(crown, 0);
  group.add(crown);
  addContactShadow(group, 0.125, 0.125);
}

function buildTopperPart(
  partId: CakeTopperId,
  attachment: AttachmentSpec,
  ctx: EngineBuildContext,
): THREE.Group {
  const root = new THREE.Group();
  root.name = `cake_part_${partId}_${attachment.id}`;
  root.userData.partId = partId;
  root.userData.attachmentId = attachment.id;

  const assembly = new THREE.Group();
  assembly.name = `cake_part_assembly_${partId}`;
  const overrideColor = attachment.source.color;
  const text = attachment.source.text;

  switch (partId) {
    case 'sign_hbd_gold':
      buildSignHbdGold(assembly, overrideColor, ctx);
      break;
    case 'sign_cloud':
      buildSignCloud(assembly, overrideColor, ctx);
      break;
    case 'sign_acrylic_heart':
      buildSignAcrylicHeart(assembly, overrideColor);
      break;
    case 'candle_spiral':
      buildCandleSpiral(assembly, overrideColor);
      break;
    case 'candle_minimal':
      buildCandleMinimal(assembly, overrideColor);
      break;
    case 'candle_number':
      buildCandleNumber(assembly, text, overrideColor, ctx);
      root.userData.digitText = assembly.userData.digitText;
      break;
    case 'bow_satin':
      buildBowSatin(assembly, overrideColor);
      break;
    case 'fruit_strawberry':
      buildFruitStrawberry(assembly, overrideColor, ctx);
      break;
    case 'fruit_blueberry':
      buildFruitBlueberry(assembly);
      break;
    case 'macaron':
      buildMacaron(assembly, overrideColor);
      break;
    case 'flower_daisy':
      buildFlowerDaisy(assembly, overrideColor);
      break;
    case 'pearl_chain':
      buildPearlChain(assembly, overrideColor);
      break;
    case 'mini_crown':
      buildMiniCrown(assembly, overrideColor);
      break;
  }

  enableShadows(assembly);
  const userScale = attachment.transform?.scale ?? 1;
  assembly.scale.setScalar(TOPPER_UNIT_SCALE * userScale);
  root.add(assembly);

  if (attachment.transform?.yawDeg) {
    root.rotation.y = THREE.MathUtils.degToRad(attachment.transform.yawDeg);
  }
  if (attachment.transform?.pitchDeg) {
    root.rotation.x = THREE.MathUtils.degToRad(attachment.transform.pitchDeg);
  }

  return root;
}

export const CAKE_PARTS: Record<string, EnginePartFactory> = Object.fromEntries(
  CAKE_TOPPER_IDS.map((partId) => [
    partId,
    (attachment: AttachmentSpec, ctx: EngineBuildContext) =>
      buildTopperPart(partId, attachment, ctx),
  ]),
);
