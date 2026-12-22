import { PLINTH_SIZE, type TierShape } from './types';

const INV_SQRT2 = Math.SQRT1_2;
const DEFAULT_MAX_SURFACE_NORM = 0.85;
const HEART_CLAMP_SEGMENTS = 96;
const HEART_BOUNDS_SAMPLES = 1024;
const HEART_HALF_EXTENT = 16;

interface Point2D {
  x: number;
  z: number;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function rawHeartX(t: number): number {
  const sinT = Math.sin(t);
  return 16 * sinT * sinT * sinT;
}

function rawHeartY(t: number): number {
  return (
    13 * Math.cos(t) -
    5 * Math.cos(2 * t) -
    2 * Math.cos(3 * t) -
    Math.cos(4 * t)
  );
}

const HEART_Y_MID = (() => {
  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 0; i < HEART_BOUNDS_SAMPLES; i += 1) {
    const t = (i / HEART_BOUNDS_SAMPLES) * Math.PI * 2;
    const y = rawHeartY(t);
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }
  return (yMin + yMax) / 2;
})();

/**
 * Pure (Three.js-free) helper mapping screen-relative (right, up, forward) coords into world XYZ
 * for the default isometric camera at azimuth = +45deg (+X, +Z diagonal).
 */
export function isoTuple(right: number, up: number, forward: number): [number, number, number] {
  return [(forward + right) * INV_SQRT2, up, (forward - right) * INV_SQRT2];
}

/**
 * Pure polar-to-world tuple (theta = Math.PI / 4 faces front camera; +theta wraps screen-right).
 */
export function polarTuple(theta: number, y: number, radius: number): [number, number, number] {
  return [Math.sin(theta) * radius, y, Math.cos(theta) * radius];
}

/**
 * Maps isometric grid coordinates (gx = screen-right, gz = screen-forward) into world XZ coords.
 * Consistent with `isoTuple(gx, 0, gz)` scaled by `pitch`.
 */
export function isoToWorld(
  gx: number,
  gz: number,
  pitch: number = PLINTH_SIZE,
): { x: number; z: number } {
  const scale = pitch * INV_SQRT2;
  return {
    x: (gz + gx) * scale,
    z: (gz - gx) * scale,
  };
}

/**
 * Exact inverse of `isoToWorld`: maps world XZ coords back to isometric grid coords (gx, gz).
 */
export function worldToIso(
  x: number,
  z: number,
  pitch: number = PLINTH_SIZE,
): { gx: number; gz: number } {
  if (!Number.isFinite(pitch) || pitch === 0) {
    return { gx: 0, gz: 0 };
  }
  const invScale = INV_SQRT2 / pitch;
  return {
    gx: (x - z) * invScale,
    gz: (x + z) * invScale,
  };
}

/**
 * Samples the normalized parametric heart perimeter with lobes at -z,
 * pointed tip at +z, horizontal extent [-1, 1], and vertical center at z = 0.
 */
export function sampleHeartOutline(segments = 64): Array<{ x: number; z: number }> {
  const count = Math.max(8, Math.floor(Number.isFinite(segments) ? segments : 64));
  const points: Point2D[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = (i / count) * Math.PI * 2;
    points.push({
      x: normalizeZero(rawHeartX(t) / HEART_HALF_EXTENT),
      z: normalizeZero(-(rawHeartY(t) - HEART_Y_MID) / HEART_HALF_EXTENT),
    });
  }
  return points;
}

const UNIT_HEART_OUTLINE = sampleHeartOutline(HEART_CLAMP_SEGMENTS);

/**
 * Samples a unit perimeter outline in XZ for `round`, `square`, or `heart` surfaces.
 */
export function sampleShapeOutline(
  shape: TierShape,
  segments = 64,
): Array<{ x: number; z: number }> {
  const count = Math.max(8, Math.floor(Number.isFinite(segments) ? segments : 64));
  if (shape === 'heart') {
    return sampleHeartOutline(count);
  }
  if (shape === 'square') {
    const points: Point2D[] = [];
    for (let i = 0; i < count; i += 1) {
      const u = (i / count) * 4;
      const side = Math.min(3, Math.floor(u));
      const frac = u - side;
      if (side === 0) {
        points.push({ x: 1, z: normalizeZero(-1 + 2 * frac) });
      } else if (side === 1) {
        points.push({ x: normalizeZero(1 - 2 * frac), z: 1 });
      } else if (side === 2) {
        points.push({ x: -1, z: normalizeZero(1 - 2 * frac) });
      } else {
        points.push({ x: normalizeZero(-1 + 2 * frac), z: -1 });
      }
    }
    return points;
  }
  const points: Point2D[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = (i / count) * Math.PI * 2;
    points.push({
      x: normalizeZero(Math.cos(t)),
      z: normalizeZero(Math.sin(t)),
    });
  }
  return points;
}

function isPointInPolygon(x: number, z: number, polygon: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const zi = polygon[i].z;
    const xj = polygon[j].x;
    const zj = polygon[j].z;
    const intersects = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

function nearestPointOnPolygon(x: number, z: number, polygon: Point2D[]): Point2D {
  let bestX = 0;
  let bestZ = 0;
  let bestDistSq = Infinity;

  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const lenSq = ex * ex + ez * ez;
    const t = lenSq > 0 ? clamp(((x - a.x) * ex + (z - a.z) * ez) / lenSq, 0, 1) : 0;
    const px = a.x + t * ex;
    const pz = a.z + t * ez;
    const dx = x - px;
    const dz = z - pz;
    const distSq = dx * dx + dz * dz;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestX = px;
      bestZ = pz;
    }
  }

  return { x: normalizeZero(bestX), z: normalizeZero(bestZ) };
}

/**
 * Clamps a 2D point `(x, z)` onto the valid interior of a `round`, `square`, or `heart`
 * surface scaled by `maxNorm` (defaults to `0.85`).
 */
export function clampPointToSurfaceShape(
  shape: TierShape,
  x: number,
  z: number,
  maxNorm = DEFAULT_MAX_SURFACE_NORM,
): { x: number; z: number } {
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    return { x: 0, z: 0 };
  }
  const safeMax = Number.isFinite(maxNorm) ? maxNorm : DEFAULT_MAX_SURFACE_NORM;
  if (safeMax <= 0) {
    return { x: 0, z: 0 };
  }

  if (shape === 'round') {
    const dist = Math.hypot(x, z);
    if (dist <= safeMax) {
      return { x: normalizeZero(x), z: normalizeZero(z) };
    }
    const scale = safeMax / dist;
    return {
      x: normalizeZero(x * scale),
      z: normalizeZero(z * scale),
    };
  }

  if (shape === 'square') {
    return {
      x: normalizeZero(clamp(x, -safeMax, safeMax)),
      z: normalizeZero(clamp(z, -safeMax, safeMax)),
    };
  }

  const polygon = UNIT_HEART_OUTLINE.map((pt) => ({
    x: pt.x * safeMax,
    z: pt.z * safeMax,
  }));

  if (isPointInPolygon(x, z, polygon)) {
    return { x: normalizeZero(x), z: normalizeZero(z) };
  }

  // Ray-intersect from interior origin (0, 0) toward (x, z) so outward drags
  // slide continuously along the heart contour.
  let minU = Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const denom = x * ez - z * ex;
    if (Math.abs(denom) < 1e-12) {
      continue;
    }
    const u = (a.x * ez - a.z * ex) / denom;
    const v = (a.x * z - a.z * x) / denom;
    if (u > 0 && u <= 1 && v >= -1e-9 && v <= 1 + 1e-9 && u < minU) {
      minU = u;
    }
  }

  if (Number.isFinite(minU)) {
    return {
      x: normalizeZero(x * minU),
      z: normalizeZero(z * minU),
    };
  }

  return nearestPointOnPolygon(x, z, polygon);
}

/**
 * Clamps `(x, z)` onto the exposed annular ledge of a lower tier: inside `outerRadius`
 * and outside `innerRadius + pad` (both in the same coordinate units as `(x, z)`).
 */
export function clampPointForTierLedge(
  shape: TierShape,
  outerRadius: number,
  innerRadius: number,
  x: number,
  z: number,
  pad = 0,
): { x: number; z: number } {
  if (!Number.isFinite(outerRadius) || outerRadius <= 0) {
    return { x: 0, z: 0 };
  }
  const outerClamped = clampPointToSurfaceShape(shape, x, z, outerRadius);
  if (!Number.isFinite(innerRadius) || innerRadius <= 0) {
    return outerClamped;
  }

  const safePad = Number.isFinite(pad) && pad > 0 ? pad : 0;
  const effectiveInner = Math.min(innerRadius + safePad, outerRadius);
  const dist = Math.hypot(outerClamped.x, outerClamped.z);
  const dx = dist < 1e-9 ? 0 : outerClamped.x;
  const dz = dist < 1e-9 ? 1 : outerClamped.z;

  if (shape === 'round') {
    if (dist >= effectiveInner) {
      return outerClamped;
    }
    const dirLen = Math.hypot(dx, dz);
    return {
      x: normalizeZero((dx / dirLen) * effectiveInner),
      z: normalizeZero((dz / dirLen) * effectiveInner),
    };
  }

  if (shape === 'square') {
    const chebyshev = Math.max(Math.abs(outerClamped.x), Math.abs(outerClamped.z));
    if (dist >= 1e-9 && chebyshev >= effectiveInner) {
      return outerClamped;
    }
    const maxDir = Math.max(Math.abs(dx), Math.abs(dz));
    const scale = effectiveInner / maxDir;
    return {
      x: normalizeZero(dx * scale),
      z: normalizeZero(dz * scale),
    };
  }

  const innerPolygon = UNIT_HEART_OUTLINE.map((pt) => ({
    x: pt.x * effectiveInner,
    z: pt.z * effectiveInner,
  }));

  if (dist >= 1e-9 && !isPointInPolygon(outerClamped.x, outerClamped.z, innerPolygon)) {
    return outerClamped;
  }

  // Push outward along the ray from (0, 0) through (dx, dz) onto the inner heart contour.
  let minU = Infinity;
  for (let i = 0; i < innerPolygon.length; i += 1) {
    const a = innerPolygon[i];
    const b = innerPolygon[(i + 1) % innerPolygon.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const denom = dx * ez - dz * ex;
    if (Math.abs(denom) < 1e-12) {
      continue;
    }
    const u = (a.x * ez - a.z * ex) / denom;
    const v = (a.x * dz - a.z * dx) / denom;
    if (u > 0 && v >= -1e-9 && v <= 1 + 1e-9 && u < minU) {
      minU = u;
    }
  }

  if (Number.isFinite(minU)) {
    return {
      x: normalizeZero(dx * minU),
      z: normalizeZero(dz * minU),
    };
  }

  return nearestPointOnPolygon(outerClamped.x, outerClamped.z, innerPolygon);
}

/**
 * Converts surface anchor UV coordinates `[u, v]` into normalized surface XZ coordinates
 * using the v0.2 convention `uv = [0.5 + x * 0.5, 0.5 + z * 0.5]`.
 */
export function surfaceUvToNormalized(uv: [number, number]): { x: number; z: number } {
  const u = Number.isFinite(uv[0]) ? uv[0] : 0.5;
  const v = Number.isFinite(uv[1]) ? uv[1] : 0.5;
  return {
    x: normalizeZero((u - 0.5) * 2),
    z: normalizeZero((v - 0.5) * 2),
  };
}

/**
 * Exact inverse of `surfaceUvToNormalized`: maps normalized surface XZ coords into `[u, v]`.
 */
export function normalizedToSurfaceUv(x: number, z: number): [number, number] {
  const sx = Number.isFinite(x) ? x : 0;
  const sz = Number.isFinite(z) ? z : 0;
  return [normalizeZero(0.5 + sx * 0.5), normalizeZero(0.5 + sz * 0.5)];
}
