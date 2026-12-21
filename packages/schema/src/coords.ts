import { PLINTH_SIZE } from './types';

const INV_SQRT2 = Math.SQRT1_2;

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
