import * as THREE from 'three/webgpu';
import type { InscriptionFontStyle, InscriptionSpec, TierShape } from '@tinyverse/schema';
import { getTierByTopIndex, sampleTierPerimeter, type TierLayout } from './tiers';

const MAX_INSCRIPTION_OFFSET = 0.55;
const MIN_INSCRIPTION_SCALE = 0.6;
const MAX_INSCRIPTION_SCALE = 1.6;
const MAX_INSCRIPTION_ROTATION_DEG = 90;

export interface InscriptionCanvasContext2DLike {
  clearRect(x: number, y: number, w: number, h: number): void;
  measureText(text: string): { width: number };
  strokeText(text: string, x: number, y: number): void;
  fillText(text: string, x: number, y: number): void;
  save(): void;
  restore(): void;
  font: string;
  textAlign: string;
  textBaseline: string;
  lineJoin: string;
  lineCap: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  strokeStyle: string;
  fillStyle: string;
  lineWidth: number;
}

export interface InscriptionCanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): InscriptionCanvasContext2DLike | null;
}

export interface InscriptionHandleOptions {
  createCanvas?: (width: number, height: number) => InscriptionCanvasLike;
}

export interface InscriptionHandle {
  group: THREE.Group;
  update(inscription: InscriptionSpec | undefined, layout: TierLayout, shape: TierShape): void;
  dispose(): void;
}

function clampNum(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

const FONT_STACKS: Record<InscriptionFontStyle, string> = {
  handwritten:
    'Caveat, "Kaiti SC", "STKaiti", "KaiTi", "Bradley Hand", "Segoe Script", cursive',
  serif:
    '"Playfair Display", "Songti SC", "STSong", "SimSun", Georgia, "Times New Roman", serif',
  cute:
    '"Nunito", "Hiragino Maru Gothic ProN", "Yuanti SC", "STYuanti", "Arial Rounded MT Bold", sans-serif',
};

const FONT_WEIGHTS: Record<InscriptionFontStyle, string> = {
  handwritten: '600',
  serif: '600',
  cute: '700',
};

/**
 * Splits inscription text into at most two balanced lines when longer than 10 characters.
 */
export function wrapInscriptionLines(text: string): string[] {
  const chars = Array.from(text);
  if (chars.length <= 10) {
    return [text];
  }

  const midpoint = Math.floor(chars.length / 2);
  let splitIndex = -1;
  let bestDistance = Infinity;

  for (let i = 1; i < chars.length - 1; i += 1) {
    if (/\s/.test(chars[i])) {
      const dist = Math.abs(i - midpoint);
      if (dist <= chars.length * 0.28 && dist < bestDistance) {
        bestDistance = dist;
        splitIndex = i;
      }
    }
  }

  if (splitIndex !== -1) {
    const first = chars.slice(0, splitIndex).join('').trim();
    const second = chars.slice(splitIndex + 1).join('').trim();
    if (first && second) {
      return [first, second];
    }
  }

  const fallbackSplit = Math.ceil(chars.length / 2);
  return [
    chars.slice(0, fallbackSplit).join('').trim(),
    chars.slice(fallbackSplit).join('').trim(),
  ].filter(Boolean);
}

function resolveCanvas(
  width: number,
  height: number,
  createCanvas?: (width: number, height: number) => InscriptionCanvasLike,
): InscriptionCanvasLike | null {
  if (createCanvas) {
    return createCanvas(width, height);
  }
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  return canvas as unknown as InscriptionCanvasLike;
}

function renderInscriptionCanvas(
  inscription: InscriptionSpec,
  width: number,
  height: number,
  createCanvas?: (width: number, height: number) => InscriptionCanvasLike,
): InscriptionCanvasLike | null {
  const canvas = resolveCanvas(width, height, createCanvas);
  if (!canvas) {
    return null;
  }
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return canvas;
  }

  ctx.clearRect(0, 0, width, height);

  const lines = wrapInscriptionLines(inscription.text.trim());
  if (lines.length === 0) {
    return canvas;
  }

  const fontStack = FONT_STACKS[inscription.fontStyle] ?? FONT_STACKS.handwritten;
  const fontWeight = FONT_WEIGHTS[inscription.fontStyle] ?? '600';
  const maxWidth = width * 0.84;
  const maxTotalHeight = height * 0.72;

  let fontSize =
    inscription.placement === 'top'
      ? lines.length === 1
        ? 82
        : 68
      : lines.length === 1
        ? 92
        : 70;
  const minFontSize = 24;

  while (fontSize > minFontSize) {
    ctx.font = `${fontWeight} ${fontSize}px ${fontStack}`;
    const widest = Math.max(...lines.map((line) => ctx.measureText(line).width));
    const totalH = lines.length * fontSize * 1.24;
    if (widest <= maxWidth && totalH <= maxTotalHeight) {
      break;
    }
    fontSize -= 2;
  }

  ctx.font = `${fontWeight} ${fontSize}px ${fontStack}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const lineHeight = fontSize * 1.24;
  const startY = height / 2 - ((lines.length - 1) * lineHeight) / 2;

  // Soft piped buttercream drop shadow + core stroke/fill.
  ctx.save();
  ctx.shadowColor = 'rgba(58, 43, 40, 0.24)';
  ctx.shadowBlur = Math.max(4, fontSize * 0.12);
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = Math.max(2, fontSize * 0.05);
  ctx.strokeStyle = inscription.color;
  ctx.fillStyle = inscription.color;
  ctx.lineWidth = Math.max(1.5, fontSize * 0.055);

  for (let i = 0; i < lines.length; i += 1) {
    const y = startY + i * lineHeight;
    ctx.strokeText(lines[i], width / 2, y);
    ctx.fillText(lines[i], width / 2, y);
  }
  ctx.restore();

  // Subtle cream specular highlight offset to suggest rounded piped icing.
  ctx.save();
  ctx.fillStyle = 'rgba(255, 251, 245, 0.30)';
  const hx = -Math.max(0.8, fontSize * 0.018);
  const hy = -Math.max(1.0, fontSize * 0.022);
  for (let i = 0; i < lines.length; i += 1) {
    ctx.fillText(lines[i], width / 2 + hx, startY + i * lineHeight + hy);
  }
  ctx.restore();

  return canvas;
}

/**
 * Builds a curved ribbon strip hugging the smooth front-right convex flank of the heart tier.
 */
function buildHeartSideBadgeGeometry(
  radius: number,
  height: number,
  offsetX = 0,
  scale = 1,
): {
  geometry: THREE.BufferGeometry;
  centerYOffset: number;
  bannerHeight: number;
} {
  const highResCount = 128;
  const ring = sampleTierPerimeter('heart', radius, highResCount);

  // Sample from near the front tip (smaller +x, larger +z) sweeping toward viewer-right (+x)
  // so UV u: 0 -> 1 reads left-to-right upright from the front camera.
  const baseHalfSpan = 0.0675;
  const halfSpan = Math.min(0.125, Math.max(0.036, baseHalfSpan * scale));
  const minCenter = 0.22 + halfSpan;
  const maxCenter = 0.48 - halfSpan;
  const centerFrac = Math.max(minCenter, Math.min(maxCenter, 0.3775 - offsetX * 0.08));
  const startIdx = Math.round(highResCount * (centerFrac + halfSpan));
  const endIdx = Math.round(highResCount * (centerFrac - halfSpan));
  const arcPts: Array<{ x: number; z: number; s: number }> = [];
  let accum = 0;
  const outOffset = Math.min(0.014, Math.max(0.004, radius * 0.035));

  for (let idx = startIdx; idx >= endIdx; idx -= 1) {
    const p = ring[(idx + highResCount) % highResCount];
    const x = p.x + p.nx * outOffset;
    const z = p.z + p.nz * outOffset;
    if (arcPts.length > 0) {
      const prev = arcPts[arcPts.length - 1];
      accum += Math.hypot(x - prev.x, z - prev.z);
    }
    arcPts.push({ x, z, s: accum });
  }

  const totalLen = Math.max(1e-4, accum);
  const minBannerHeight = Math.min(height * 0.72, Math.max(0.016, height * 0.18));
  const bannerHeight = Math.min(
    height * 0.72,
    Math.max(minBannerHeight, Math.min(height * 0.4 * scale, totalLen * 0.5)),
  );
  const halfH = bannerHeight / 2;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < arcPts.length; i += 1) {
    const p = arcPts[i];
    const u = p.s / totalLen;
    positions.push(p.x, -halfH, p.z);
    uvs.push(u, 0);
    positions.push(p.x, halfH, p.z);
    uvs.push(u, 1);
  }

  for (let i = 0; i < arcPts.length - 1; i += 1) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b);
    indices.push(b, c, d);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  return { geometry, centerYOffset: height * 0.43, bannerHeight };
}

/**
 * Manages a dynamic high-resolution piped icing inscription decal for top or side placement.
 * Safe in headless Node environments (no `document`) unless a `createCanvas` factory is injected.
 */
export function createInscriptionHandle(
  options: InscriptionHandleOptions = {},
): InscriptionHandle {
  const group = new THREE.Group();
  group.name = 'cake_inscription';

  let currentMesh: THREE.Mesh | null = null;
  let currentTexture: THREE.CanvasTexture | null = null;
  let currentGeometry: THREE.BufferGeometry | null = null;
  let currentMaterial: THREE.MeshBasicNodeMaterial | null = null;

  const clearCurrent = (): void => {
    if (currentMesh) {
      group.remove(currentMesh);
      currentMesh = null;
    }
    if (currentGeometry) {
      currentGeometry.dispose();
      currentGeometry = null;
    }
    if (currentMaterial) {
      currentMaterial.dispose();
      currentMaterial = null;
    }
    if (currentTexture) {
      currentTexture.dispose();
      currentTexture = null;
    }
  };

  const update = (
    inscription: InscriptionSpec | undefined,
    layout: TierLayout,
    shape: TierShape,
  ): void => {
    clearCurrent();

    if (!inscription || layout.tiers.length === 0) {
      return;
    }

    const trimmed = inscription.text.trim();
    if (trimmed.length === 0) {
      return;
    }

    const isTop = inscription.placement === 'top';
    const canvasWidth = 512;
    const canvasHeight = isTop ? 512 : 256;
    const canvas = renderInscriptionCanvas(
      inscription,
      canvasWidth,
      canvasHeight,
      options.createCanvas,
    );
    if (!canvas) {
      return;
    }

    const texture = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.needsUpdate = true;

    const material = new THREE.MeshBasicNodeMaterial({
      map: texture,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.FrontSide,
    });

    let geometry: THREE.BufferGeometry;
    const mesh = new THREE.Mesh();
    mesh.name = isTop ? 'inscription_top' : 'inscription_side';
    mesh.material = material;

    const offsetX = clampNum(
      inscription.offsetX,
      -MAX_INSCRIPTION_OFFSET,
      MAX_INSCRIPTION_OFFSET,
      0,
    );
    const offsetY = clampNum(
      inscription.offsetY,
      -MAX_INSCRIPTION_OFFSET,
      MAX_INSCRIPTION_OFFSET,
      0,
    );
    const scale = clampNum(
      inscription.scale,
      MIN_INSCRIPTION_SCALE,
      MAX_INSCRIPTION_SCALE,
      1,
    );
    const rotationDeg = clampNum(
      inscription.rotationDeg,
      -MAX_INSCRIPTION_ROTATION_DEG,
      MAX_INSCRIPTION_ROTATION_DEG,
      0,
    );

    if (isTop) {
      const topTier = getTierByTopIndex(layout, 0);
      const baseSize =
        shape === 'heart'
          ? topTier.radius * 1.04
          : shape === 'square'
            ? topTier.radius * 1.48
            : topTier.radius * 1.38;
      const planeSize = baseSize * scale;
      geometry = new THREE.PlaneGeometry(planeSize, planeSize);
      geometry.rotateX(-Math.PI / 2);

      // Shift slightly toward -z on heart tiers to center inside the widest belly.
      const baseHeartZ = shape === 'heart' ? -0.04 * topTier.radius : 0;
      const topClearance = Math.min(0.008, Math.max(0.002, topTier.height * 0.03));
      mesh.position.set(
        offsetX * topTier.radius,
        topTier.topY + topClearance,
        baseHeartZ + offsetY * topTier.radius,
      );
      mesh.rotation.y = THREE.MathUtils.degToRad(-rotationDeg);
    } else {
      const primaryTier = getTierByTopIndex(layout, layout.tiers.length - 1);
      if (shape === 'round') {
        const arcOffset = Math.min(0.014, Math.max(0.004, primaryTier.radius * 0.035));
        const arcRadius = primaryTier.radius + arcOffset;
        const baseThetaLength = Math.min(
          1.45,
          Math.max(0.88, 1.05 / Math.max(0.5, primaryTier.radius)),
        );
        const thetaLength = Math.min(2.2, Math.max(0.45, baseThetaLength * scale));
        const arcLength = arcRadius * thetaLength;
        const baseBannerHeight = Math.min(
          primaryTier.height * 0.4,
          arcRadius * baseThetaLength * 0.5,
        );
        const minBannerHeight = Math.min(
          primaryTier.height * 0.72,
          Math.max(0.016, primaryTier.height * 0.18),
        );
        const bannerHeight = Math.min(
          primaryTier.height * 0.72,
          arcLength * 0.5,
          Math.max(minBannerHeight, baseBannerHeight * scale),
        );

        geometry = new THREE.CylinderGeometry(
          arcRadius,
          arcRadius,
          bannerHeight,
          32,
          1,
          true,
          -thetaLength / 2,
          thetaLength,
        );
        const rawY = primaryTier.baseY + primaryTier.height * (0.43 - offsetY * 0.28);
        const minY = primaryTier.baseY + bannerHeight * 0.52;
        const maxY = primaryTier.topY - bannerHeight * 0.52;
        mesh.position.set(0, Math.max(minY, Math.min(maxY, rawY)), 0);
        mesh.rotation.y = offsetX * 0.9;
      } else if (shape === 'square') {
        const outOffset = Math.min(0.012, Math.max(0.004, primaryTier.radius * 0.03));
        const maxWidth = Math.max(0.04, primaryTier.radius * 1.48);
        const bannerWidth = Math.min(maxWidth, Math.max(0.04, primaryTier.radius * 1.05 * scale));
        const minBannerHeight = Math.min(
          primaryTier.height * 0.72,
          Math.max(0.016, primaryTier.height * 0.18),
        );
        const bannerHeight = Math.min(
          primaryTier.height * 0.72,
          bannerWidth * 0.5,
          Math.max(minBannerHeight, primaryTier.height * 0.44 * scale),
        );

        geometry = new THREE.PlaneGeometry(bannerWidth, bannerHeight);
        const maxOffsetX = Math.max(0, primaryTier.radius * 0.8 - bannerWidth * 0.5);
        const rawX = offsetX * primaryTier.radius * 0.45;
        const clampedX = Math.max(-maxOffsetX, Math.min(maxOffsetX, rawX));
        const rawY = primaryTier.baseY + primaryTier.height * (0.43 - offsetY * 0.28);
        const minY = primaryTier.baseY + bannerHeight * 0.52;
        const maxY = primaryTier.topY - bannerHeight * 0.52;
        mesh.position.set(
          clampedX,
          Math.max(minY, Math.min(maxY, rawY)),
          primaryTier.radius + outOffset,
        );
      } else {
        const badge = buildHeartSideBadgeGeometry(
          primaryTier.radius,
          primaryTier.height,
          offsetX,
          scale,
        );
        geometry = badge.geometry;
        const rawY =
          primaryTier.baseY + badge.centerYOffset - offsetY * primaryTier.height * 0.24;
        const minY = primaryTier.baseY + badge.bannerHeight * 0.52;
        const maxY = primaryTier.topY - badge.bannerHeight * 0.52;
        mesh.position.set(0, Math.max(minY, Math.min(maxY, rawY)), 0);
      }
    }

    mesh.geometry = geometry;
    group.add(mesh);

    currentMesh = mesh;
    currentTexture = texture;
    currentGeometry = geometry;
    currentMaterial = material;
  };

  return {
    group,
    update,
    dispose: clearCurrent,
  };
}
