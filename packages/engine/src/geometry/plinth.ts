import * as THREE from 'three/webgpu';
import { PLINTH_HEIGHT, PLINTH_SIZE, type TinySceneSpec } from '@tinyverse/schema';
import { createManagedMaterial } from '../materials/index';
import type { GeometryBuildContext } from './containers';
import { attachOutline } from './outline';

const NOOP_RAYCAST = () => {};

export interface PlinthBuildOptions {
  registerTexture?: (tex: THREE.Texture) => void;
}

interface Canvas2DLike {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  lineCap: string;
  globalAlpha: number;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  fill(): void;
  stroke(): void;
  clip(): void;
  save(): void;
  restore(): void;
}

function makeCanvas(size: number): { canvas: HTMLCanvasElement; ctx: Canvas2DLike } | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d') as unknown as Canvas2DLike | null;
  if (!ctx) return null;
  return { canvas, ctx };
}

function createStoneTileTexture(
  baseHex: string,
  curbHex: string,
  inkHex: string,
): THREE.CanvasTexture | null {
  const size = 512;
  const created = makeCanvas(size);
  if (!created) return null;
  const { canvas, ctx } = created;

  ctx.fillStyle = curbHex;
  ctx.fillRect(0, 0, size, size);

  const pad = 26;
  const inner = size - pad * 2;
  ctx.fillStyle = baseHex;
  ctx.fillRect(pad, pad, inner, inner);

  const rows = 6;
  const cols = 6;
  const rw = inner / cols;
  const rh = inner / rows;
  const tints = ['#FFFFFF', '#F7DFC0', '#E8BC88', '#FAE8CC'];

  ctx.save();
  ctx.beginPath();
  ctx.rect(pad, pad, inner, inner);
  ctx.clip();

  for (let r = 0; r < rows; r++) {
    const offset = r % 2 === 0 ? 0 : rw * 0.5;
    for (let c = -1; c <= cols; c++) {
      ctx.fillStyle = tints[(r * 3 + c + 6) % tints.length];
      ctx.globalAlpha = 0.24;
      ctx.fillRect(pad + c * rw + offset + 3, pad + r * rh + 3, rw - 6, rh - 6);
    }
  }
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = inkHex;
  ctx.lineWidth = 4;
  for (let r = 0; r <= rows; r++) {
    const y = pad + r * rh;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(pad + inner, y);
    ctx.stroke();
    if (r < rows) {
      const offset = r % 2 === 0 ? 0 : rw * 0.5;
      for (let c = 0; c <= cols; c++) {
        const x = pad + c * rw + offset;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + rh);
        ctx.stroke();
      }
    }
  }
  ctx.restore();

  ctx.strokeStyle = inkHex;
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = 6;
  ctx.strokeRect(pad, pad, inner, inner);

  const segs = 10;
  for (let i = 1; i < segs; i++) {
    const p = (size * i) / segs;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, pad);
    ctx.moveTo(p, size - pad);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(pad, p);
    ctx.moveTo(size - pad, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData.ownsTexture = true;
  tex.needsUpdate = true;
  return tex;
}

function createGrassTexture(baseHex: string): THREE.CanvasTexture | null {
  const size = 512;
  const created = makeCanvas(size);
  if (!created) return null;
  const { canvas, ctx } = created;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 18; i++) {
    const x = 40 + ((i * 113) % (size - 80));
    const y = 40 + ((i * 179) % (size - 80));
    const r = 28 + (i % 4) * 14;
    ctx.fillStyle = i % 2 === 0 ? '#BCE37B' : '#94C955';
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.strokeStyle = '#60962D';
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  for (let i = 0; i < 64; i++) {
    const x = 22 + ((i * 71) % (size - 44));
    const y = 26 + ((i * 131) % (size - 44));
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - 6, y - 10);
    ctx.moveTo(x, y);
    ctx.lineTo(x + 1, y - 12);
    ctx.moveTo(x, y);
    ctx.lineTo(x + 7, y - 9);
    ctx.stroke();
  }

  for (let i = 0; i < 18; i++) {
    const x = 32 + ((i * 149) % (size - 64));
    const y = 32 + ((i * 97) % (size - 64));
    ctx.fillStyle = i % 3 === 0 ? '#FFE885' : '#FFFDF8';
    ctx.beginPath();
    ctx.arc(x, y, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#F2B134';
    ctx.beginPath();
    ctx.arc(x, y, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData.ownsTexture = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds the invariant `1.0 × 1.0` composable plot plinth whose top surface sits strictly at `Y = 0`.
 */
export function buildPlinth(
  spec: TinySceneSpec,
  ctx: GeometryBuildContext,
  options: PlinthBuildOptions = {},
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'plinth';

  const plinthStyle = spec.plinth?.style ?? 'grass_curb';
  const topHex = spec.plinth?.color ?? (plinthStyle === 'grass_curb' ? '#A6D668' : '#F2CFA3');
  const curbHex = spec.plinth?.curbColor ?? (plinthStyle === 'grass_curb' ? '#7B5B3E' : '#F4D4DF');

  const topTex =
    plinthStyle === 'stone_tile'
      ? createStoneTileTexture(topHex, curbHex, spec.palette.ink)
      : createGrassTexture(topHex);
  if (topTex) options.registerTexture?.(topTex);

  const sideMat = createManagedMaterial({ kind: 'toon', color: curbHex, uniforms: ctx.uniforms });
  const topMat = createManagedMaterial({
    kind: 'toon',
    color: topTex ? '#FFFFFF' : topHex,
    map: topTex,
    uniforms: ctx.uniforms,
    preserveMapBrightness: 0.48,
  });
  const bottomMat = createManagedMaterial({ kind: 'toon', color: '#4A3A2E', uniforms: ctx.uniforms });

  const geo = new THREE.BoxGeometry(PLINTH_SIZE, PLINTH_HEIGHT, PLINTH_SIZE);
  const slab = new THREE.Mesh(geo, [sideMat, sideMat, topMat, bottomMat, sideMat, sideMat]);
  slab.name = 'plinth_slab';
  slab.position.y = -PLINTH_HEIGHT * 0.5;
  attachOutline(slab, ctx.outlineMat);
  group.add(slab);

  if (plinthStyle === 'grass_curb') {
    const lipMat = createManagedMaterial({ kind: 'toon', color: '#8BC34A', uniforms: ctx.uniforms });
    const lipGeo = new THREE.BoxGeometry(PLINTH_SIZE - 0.004, 0.016, PLINTH_SIZE - 0.004);
    const lip = new THREE.Mesh(lipGeo, lipMat);
    lip.position.y = -0.009;
    lip.raycast = NOOP_RAYCAST;
    group.add(lip);
  }

  return group;
}
