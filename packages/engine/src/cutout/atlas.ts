import * as THREE from 'three/webgpu';
import {
  normalizeTextureImage,
  type AssetResolver,
  type ImageLike,
} from '../assets/resolver';

export interface UvRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface CellRgba {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface CutoutImageDataLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface CutoutCanvasContext2DLike {
  clearRect(x: number, y: number, width: number, height: number): void;
  drawImage(image: unknown, ...args: number[]): void;
  getImageData(sx: number, sy: number, sw: number, sh: number): CutoutImageDataLike;
}

export interface CutoutCanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): CutoutCanvasContext2DLike | null;
}

export type CutoutCanvasFactory = (width: number, height: number) => CutoutCanvasLike;

export interface LoadAtlasTextureOptions {
  wrapS?: THREE.Wrapping;
  wrapT?: THREE.Wrapping;
  anisotropy?: number;
}

/** Maps a 0-based [col, row] (row=0 at top) to OpenGL UV coordinates (v=0 at bottom). */
export function getCellUvRect(cell: [number, number], grid: [number, number]): UvRect {
  const [col, row] = cell;
  const [cols, rows] = grid;
  const u0 = col / cols;
  const u1 = (col + 1) / cols;
  const v1 = 1 - row / rows;
  const v0 = 1 - (row + 1) / rows;
  return { u0, v0, u1, v1 };
}

function getDefaultCutoutCanvasFactory(): CutoutCanvasFactory | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  return (width: number, height: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas as unknown as CutoutCanvasLike;
  };
}

function getSourceDimensions(image: ImageLike): { width: number; height: number } {
  const width =
    typeof image.naturalWidth === 'number' && image.naturalWidth > 0
      ? image.naturalWidth
      : typeof image.width === 'number' && image.width > 0
        ? image.width
        : 0;
  const height =
    typeof image.naturalHeight === 'number' && image.naturalHeight > 0
      ? image.naturalHeight
      : typeof image.height === 'number' && image.height > 0
        ? image.height
        : 0;
  return { width, height };
}

/**
 * Loads an atlas/sticker texture via the shared `AssetResolver`, preserving
 * WebKit indexed-PNG RGBA normalization, caching, and ref-counting.
 *
 * When `wrapS`, `wrapT`, or `anisotropy` differ from the shared cached texture,
 * returns a lightweight `tex.clone()` view sharing the underlying `source` so
 * per-caller sampling state never mutates the cached instance. Callers should
 * release the URI via `resolver.releaseTexture(uri)`; disposing a cloned view
 * leaves the shared cached texture and `source` intact.
 */
export async function loadAtlasTexture(
  uri: string | null | undefined,
  resolver: AssetResolver,
  options: LoadAtlasTextureOptions = {},
): Promise<THREE.Texture | null> {
  if (!uri) return null;
  const tex = await resolver.loadTexture(uri);
  if (!tex) return null;

  const needsCustomSampling =
    (options.wrapS !== undefined && options.wrapS !== tex.wrapS) ||
    (options.wrapT !== undefined && options.wrapT !== tex.wrapT) ||
    (options.anisotropy !== undefined && options.anisotropy !== tex.anisotropy);

  if (!needsCustomSampling) {
    return tex;
  }

  const view = tex.clone();
  view.userData = { ...tex.userData, isTextureView: true };
  if (options.wrapS !== undefined) view.wrapS = options.wrapS;
  if (options.wrapT !== undefined) view.wrapT = options.wrapT;
  if (options.anisotropy !== undefined) view.anisotropy = options.anisotropy;
  return view;
}

/**
 * Normalizes the source image onto an RGBA 2D canvas (WebKit indexed-PNG safety)
 * and downsamples a single sprite cell (max 128px) to read RGBA pixels for fast contour extraction.
 */
export function extractCellRgba(
  image: ImageLike | null | undefined,
  cell: [number, number],
  grid: [number, number],
  maxDim = 128,
  onWarning?: (msg: string) => void,
  createCanvas?: CutoutCanvasFactory,
): CellRgba | null {
  if (!image) return null;
  const { width, height } = getSourceDimensions(image);
  if (width <= 0 || height <= 0) return null;

  const factory = createCanvas ?? getDefaultCutoutCanvasFactory();
  if (!factory) return null;

  const [col, row] = cell;
  const [cols, rows] = grid;
  if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols <= 0 || rows <= 0) {
    return null;
  }

  const sx = Math.floor((col * width) / cols);
  const sy = Math.floor((row * height) / rows);
  const sw = Math.max(1, Math.floor(width / cols));
  const sh = Math.max(1, Math.floor(height / rows));

  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  // Normalize opaque indexed-palette PNGs onto an RGBA canvas before reading pixels.
  const safeSource = normalizeTextureImage(image, factory);

  const canvas = factory(dw, dh);
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  try {
    ctx.clearRect(0, 0, dw, dh);
    ctx.drawImage(safeSource, sx, sy, sw, sh, 0, 0, dw, dh);
    const imgData = ctx.getImageData(0, 0, dw, dh);
    return { data: imgData.data, width: dw, height: dh };
  } catch (err) {
    onWarning?.(
      `Cannot read sticker cell [${col},${row}] pixels (${err instanceof Error ? err.message : 'CORS/tainted canvas'}); falling back to billboard`,
    );
    return null;
  }
}
