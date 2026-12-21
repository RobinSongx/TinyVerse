import { contours } from 'd3-contour';
import simplify from 'simplify-js';

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface ContourOptions {
  alphaThreshold?: number;
  dilatePx?: number;
  tolerance?: number;
}

export interface NormalizedBounds {
  minX: number;
  maxX: number;
  /** y=0 at bottom edge, y=1 at top edge */
  minY: number;
  maxY: number;
}

/** Unit quad polygon (y=0 bottom, y=1 top) returned as a safe fallback for degenerate cells. */
export const UNIT_QUAD_CONTOUR: ReadonlyArray<Readonly<NormalizedPoint>> = Object.freeze([
  Object.freeze({ x: 0, y: 0 }),
  Object.freeze({ x: 1, y: 0 }),
  Object.freeze({ x: 1, y: 1 }),
  Object.freeze({ x: 0, y: 1 }),
]);

function ringArea(ring: Array<[number, number]>): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) * 0.5;
}

/** Returns tight normalized bounding box of opaque pixels (y=0 bottom), or null if empty. */
export function extractOpaqueBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  alphaThreshold = 100,
): NormalizedBounds | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  if (rgba.length < width * height * 4) return null;

  let minPx = width;
  let maxPx = -1;
  let minPy = height;
  let maxPy = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] >= alphaThreshold) {
        if (x < minPx) minPx = x;
        if (x > maxPx) maxPx = x;
        if (y < minPy) minPy = y;
        if (y > maxPy) maxPy = y;
      }
    }
  }
  if (maxPx < 0) return null;
  return {
    minX: minPx / width,
    maxX: (maxPx + 1) / width,
    minY: 1 - (maxPy + 1) / height,
    maxY: 1 - minPy / height,
  };
}

/**
 * Extracts a simplified outer polygon contour from an RGBA sprite buffer.
 * Returns normalized points in [0, 1] with y=0 at the bottom edge, or null if degenerate.
 */
export function extractNormalizedContour(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: ContourOptions = {},
): NormalizedPoint[] | null {
  const { alphaThreshold = 120, dilatePx = 2, tolerance = 1.5 } = options;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 4 || height < 4) {
    return null;
  }
  if (rgba.length < width * height * 4) return null;

  const total = width * height;
  const alpha = new Uint8Array(total);
  let opaqueCount = 0;
  for (let i = 0; i < total; i++) {
    const a = rgba[i * 4 + 3];
    alpha[i] = a;
    if (a >= alphaThreshold) opaqueCount++;
  }
  if (opaqueCount < 4) return null;

  // Separable 1D horizontal + 1D vertical box-max dilation.
  let field = alpha;
  if (dilatePx > 0) {
    const r = Math.ceil(dilatePx);
    const horiz = new Uint8Array(total);
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        let maxA = alpha[rowOff + x];
        const x0 = x - r < 0 ? 0 : x - r;
        const x1 = x + r >= width ? width - 1 : x + r;
        for (let nx = x0; nx <= x1; nx++) {
          const v = alpha[rowOff + nx];
          if (v > maxA) maxA = v;
        }
        horiz[rowOff + x] = maxA;
      }
    }
    const dilated = new Uint8Array(total);
    for (let y = 0; y < height; y++) {
      const y0 = y - r < 0 ? 0 : y - r;
      const y1 = y + r >= height ? height - 1 : y + r;
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        let maxA = horiz[rowOff + x];
        for (let ny = y0; ny <= y1; ny++) {
          const v = horiz[ny * width + x];
          if (v > maxA) maxA = v;
        }
        dilated[rowOff + x] = maxA;
      }
    }
    field = dilated;
  }

  const multi = contours()
    .size([width, height])
    .thresholds([alphaThreshold])(field as unknown as number[]);
  if (!multi.length || !multi[0].coordinates.length) return null;

  let bestRing: Array<[number, number]> | null = null;
  let bestArea = 0;
  for (const poly of multi[0].coordinates) {
    const outer = poly[0] as Array<[number, number]> | undefined;
    if (!outer || outer.length < 3) continue;
    const area = ringArea(outer);
    if (area > bestArea) {
      bestArea = area;
      bestRing = outer;
    }
  }
  if (!bestRing || bestArea < 4) return null;

  const rawPts = bestRing.map(([x, y]) => ({ x, y }));
  const simplified = simplify(rawPts, tolerance, true);
  if (simplified.length < 3) return null;

  const last = simplified[simplified.length - 1];
  const first = simplified[0];
  if (simplified.length > 3 && Math.hypot(last.x - first.x, last.y - first.y) < 1e-4) {
    simplified.pop();
  }
  if (simplified.length < 3) return null;

  return simplified.map((p) => ({
    x: Math.min(1, Math.max(0, p.x / width)),
    y: Math.min(1, Math.max(0, 1 - p.y / height)),
  }));
}

/**
 * Traces a simplified closed polygon contour from an RGBA sprite buffer,
 * gracefully falling back to a unit quad `[0, 1]^2` on transparent or degenerate cells.
 */
export function traceAlphaContour(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: ContourOptions = {},
): NormalizedPoint[] {
  const contour = extractNormalizedContour(rgba, width, height, options);
  if (contour && contour.length >= 3) {
    return contour;
  }
  return UNIT_QUAD_CONTOUR.map((p) => ({ x: p.x, y: p.y }));
}
