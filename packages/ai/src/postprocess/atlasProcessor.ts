import sharp from 'sharp';
import { parseHex } from './imageSanitizer';
import type {
  StickerCellOptions,
  StickerCellReport,
  StickerCellResult,
  StickerSheetBuildOptions,
  StickerSheetOptions,
  StickerSheetPngResult,
  StickerSheetResult,
  WrapBuildOptions,
} from '../types';

/**
 * Smoothly blends the far-left and far-right `featherPx` strips of an RGBA wrap texture
 * toward their averaged edge color so u=0 and u=1 meet seamlessly around a cylinder.
 */
export function featherCylindricalSeam(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  featherPx = 48,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  if (width <= 2 || height <= 0) return out;
  const f = Math.min(Math.max(1, Math.floor(featherPx)), Math.floor(width / 4));

  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width * 4;
    const leftOff = rowOff;
    const rightOff = rowOff + (width - 1) * 4;
    const mr = (out[leftOff] + out[rightOff]) * 0.5;
    const mg = (out[leftOff + 1] + out[rightOff + 1]) * 0.5;
    const mb = (out[leftOff + 2] + out[rightOff + 2]) * 0.5;
    const ma = (out[leftOff + 3] + out[rightOff + 3]) * 0.5;

    for (let x = 0; x < f; x += 1) {
      const t = x / f;
      const w = 1 - t * t * (3 - 2 * t);
      const lp = rowOff + x * 4;
      out[lp] = Math.round(out[lp] + (mr - out[lp]) * w);
      out[lp + 1] = Math.round(out[lp + 1] + (mg - out[lp + 1]) * w);
      out[lp + 2] = Math.round(out[lp + 2] + (mb - out[lp + 2]) * w);
      out[lp + 3] = Math.round(out[lp + 3] + (ma - out[lp + 3]) * w);

      const rp = rowOff + (width - 1 - x) * 4;
      out[rp] = Math.round(out[rp] + (mr - out[rp]) * w);
      out[rp + 1] = Math.round(out[rp + 1] + (mg - out[rp + 1]) * w);
      out[rp + 2] = Math.round(out[rp + 2] + (mb - out[rp + 2]) * w);
      out[rp + 3] = Math.round(out[rp + 3] + (ma - out[rp + 3]) * w);
    }
  }
  return out;
}

function reflectIndex(i: number, len: number): number {
  if (len <= 1) return 0;
  let r = i;
  while (r < 0 || r >= len) {
    if (r < 0) r = -r - 1;
    if (r >= len) r = 2 * len - 1 - r;
  }
  return r;
}

function reflectInEdgeBand(i: number, len: number, maxBand = 48): number {
  if (len <= 1) return 0;
  if (i >= 0 && i < len) return i;
  const band = Math.max(1, Math.min(len, maxBand));
  if (i < 0) return reflectIndex(i, band);
  return len - 1 - reflectIndex(i - len, band);
}

/**
 * Places a `(srcW x srcH)` RGBA buffer at `(left, top)` in a `(dstW x dstH)` canvas and
 * ping-pong reflects only the outer edge band to fill margins without echoing centered artwork.
 */
export function extendToSafeZoneCanvas(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  left: number,
  top: number,
  maxBand?: number,
): Uint8ClampedArray {
  const bandX = maxBand ?? Math.min(48, Math.max(8, Math.floor(srcW * 0.08)));
  const bandY = maxBand ?? Math.min(18, Math.max(4, Math.floor(srcH * 0.04)));
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  for (let y = 0; y < dstH; y += 1) {
    const sy = reflectInEdgeBand(y - top, srcH, bandY);
    const srcRow = sy * srcW * 4;
    const dstRow = y * dstW * 4;
    for (let x = 0; x < dstW; x += 1) {
      const sx = reflectInEdgeBand(x - left, srcW, bandX);
      const sp = srcRow + sx * 4;
      const dp = dstRow + x * 4;
      out[dp] = srcRgba[sp];
      out[dp + 1] = srcRgba[sp + 1];
      out[dp + 2] = srcRgba[sp + 2];
      out[dp + 3] = srcRgba[sp + 3];
    }
  }
  return out;
}

function colorDist(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number,
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function keyChannelExcess(
  r: number,
  g: number,
  b: number,
  kr: number,
  kg: number,
  kb: number,
): number {
  if (kg > 200 && kr < 60 && kb < 60) return g - Math.max(r, b);
  if (kr > 200 && kb > 200 && kg < 60) return Math.min(r, b) - g;
  if (kb > 200 && kr < 60 && kg < 90) return b - Math.max(r, g);
  return 0;
}

/**
 * Pure RGBA chroma-key processor for a single sticker cell:
 * edge BFS flood-fill (plus optional interior hole seeding) -> 1px erosion -> neighbor despill -> optional ink outline.
 */
export function processStickerCell(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: StickerCellOptions,
): StickerCellResult {
  const {
    keyHex,
    tLow = 72,
    tHigh = 148,
    strokePx = 2,
    strokeHex = '#1F1A17',
    removeInteriorHoles = false,
  } = options;

  const [kr, kg, kb] = parseHex(keyHex);
  const [sr, sg, sb] = parseHex(strokeHex);
  const total = width * height;
  const out = new Uint8ClampedArray(rgba);

  if (total === 0) {
    return { rgba: out, opaqueRatio: 0, edgeTouchRatio: 0 };
  }

  const visited = new Uint8Array(total);
  const isBg = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const tryEnqueue = (x: number, y: number) => {
    const idx = y * width + x;
    if (visited[idx]) return;
    const p = idx * 4;
    if (out[p + 3] === 0 || colorDist(out[p], out[p + 1], out[p + 2], kr, kg, kb) <= tHigh) {
      visited[idx] = 1;
      isBg[idx] = 1;
      queue[tail++] = idx;
    }
  };

  for (let x = 0; x < width; x += 1) {
    tryEnqueue(x, 0);
    tryEnqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    tryEnqueue(0, y);
    tryEnqueue(width - 1, y);
  }

  if (removeInteriorHoles) {
    const tSeed = Math.min(tLow, 64);
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const idx = y * width + x;
        if (visited[idx]) continue;
        const p = idx * 4;
        if (out[p + 3] === 0) continue;
        const r = out[p];
        const g = out[p + 1];
        const b = out[p + 2];
        const dist = colorDist(r, g, b, kr, kg, kb);
        if (dist <= tSeed || (dist <= 112 && keyChannelExcess(r, g, b, kr, kg, kb) >= 115)) {
          visited[idx] = 1;
          isBg[idx] = 1;
          queue[tail++] = idx;
        }
      }
    }
  }

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) tryEnqueue(x - 1, y);
    if (x + 1 < width) tryEnqueue(x + 1, y);
    if (y > 0) tryEnqueue(x, y - 1);
    if (y + 1 < height) tryEnqueue(x, y + 1);
  }

  const alpha = new Uint8ClampedArray(total);
  const span = Math.max(1, tHigh - tLow);
  for (let i = 0; i < total; i += 1) {
    const p = i * 4;
    if (!isBg[i]) {
      alpha[i] = out[p + 3];
    } else if (out[p + 3] === 0) {
      alpha[i] = 0;
    } else {
      const d = colorDist(out[p], out[p + 1], out[p + 2], kr, kg, kb);
      if (d <= tLow || (d <= 112 && keyChannelExcess(out[p], out[p + 1], out[p + 2], kr, kg, kb) >= 115)) {
        alpha[i] = 0;
      } else {
        alpha[i] = Math.round(((d - tLow) / span) * out[p + 3]);
      }
    }
  }

  const eroded = new Uint8ClampedArray(alpha);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      let minA = alpha[i];
      if (x > 0) minA = Math.min(minA, alpha[i - 1]);
      if (x + 1 < width) minA = Math.min(minA, alpha[i + 1]);
      if (y > 0) minA = Math.min(minA, alpha[i - width]);
      if (y + 1 < height) minA = Math.min(minA, alpha[i + width]);
      eroded[i] = minA;
    }
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const a = eroded[i];
      const p = i * 4;
      if (a === 0) {
        out[p] = 0;
        out[p + 1] = 0;
        out[p + 2] = 0;
        out[p + 3] = 0;
        continue;
      }
      if (a < 250) {
        let bestDist = Infinity;
        let br = sr;
        let bg = sg;
        let bb = sb;
        for (let dy = -2; dy <= 2; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -2; dx <= 2; dx += 1) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const ni = ny * width + nx;
            if (eroded[ni] >= 250) {
              const d2 = dx * dx + dy * dy;
              if (d2 < bestDist) {
                bestDist = d2;
                const np = ni * 4;
                br = out[np];
                bg = out[np + 1];
                bb = out[np + 2];
              }
            }
          }
        }
        out[p] = br;
        out[p + 1] = bg;
        out[p + 2] = bb;
      }
      out[p + 3] = a;
    }
  }

  if (strokePx > 0) {
    const r = Math.ceil(strokePx);
    const r2 = strokePx * strokePx + 0.25;
    const strokeMask = new Uint8Array(total);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        if (eroded[i] >= 128) continue;
        let hit = false;
        for (let dy = -r; dy <= r && !hit; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -r; dx <= r; dx += 1) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            if (dx * dx + dy * dy <= r2 && eroded[ny * width + nx] >= 128) {
              hit = true;
              break;
            }
          }
        }
        if (hit) strokeMask[i] = 1;
      }
    }
    for (let i = 0; i < total; i += 1) {
      if (strokeMask[i]) {
        const p = i * 4;
        out[p] = sr;
        out[p + 1] = sg;
        out[p + 2] = sb;
        out[p + 3] = 255;
      }
    }
  }

  let opaqueCount = 0;
  let edgeTotal = 0;
  let edgeOpaque = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const isOp = out[i * 4 + 3] >= 128;
      if (isOp) opaqueCount += 1;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        edgeTotal += 1;
        if (isOp) edgeOpaque += 1;
      }
    }
  }

  return {
    rgba: out,
    opaqueRatio: opaqueCount / total,
    edgeTouchRatio: edgeTotal > 0 ? edgeOpaque / edgeTotal : 0,
  };
}

/**
 * Slices an RGBA sticker sheet into a `cols x rows` grid and chroma-keys every cell independently.
 */
export function processStickerSheet(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: StickerSheetOptions = {},
): StickerSheetResult {
  const {
    cols = 3,
    rows = 2,
    keyHex = '#FF00FF',
    tLow,
    tHigh,
    strokePx = 2,
    strokeHex = '#1F1A17',
    removeInteriorHoles = false,
  } = options;

  const out = new Uint8ClampedArray(width * height * 4);
  const cells: StickerCellReport[] = [];

  for (let row = 0; row < rows; row += 1) {
    const y0 = Math.floor((row * height) / rows);
    const y1 = Math.floor(((row + 1) * height) / rows);
    const ch = y1 - y0;
    for (let col = 0; col < cols; col += 1) {
      const x0 = Math.floor((col * width) / cols);
      const x1 = Math.floor(((col + 1) * width) / cols);
      const cw = x1 - x0;

      const cellBuf = new Uint8ClampedArray(cw * ch * 4);
      for (let cy = 0; cy < ch; cy += 1) {
        const srcStart = ((y0 + cy) * width + x0) * 4;
        cellBuf.set(rgba.subarray(srcStart, srcStart + cw * 4), cy * cw * 4);
      }

      const res = processStickerCell(cellBuf, cw, ch, {
        keyHex,
        tLow,
        tHigh,
        strokePx,
        strokeHex,
        removeInteriorHoles,
      });

      for (let cy = 0; cy < ch; cy += 1) {
        const dstStart = ((y0 + cy) * width + x0) * 4;
        out.set(res.rgba.subarray(cy * cw * 4, (cy + 1) * cw * 4), dstStart);
      }
      cells.push({
        col,
        row,
        opaqueRatio: res.opaqueRatio,
        edgeTouchRatio: res.edgeTouchRatio,
      });
    }
  }

  return { rgba: out, cells };
}

interface ComponentBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cx: number;
  cy: number;
  area: number;
}

function findComponents(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  minPixels = 64,
): ComponentBox[] {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const boxes: ComponentBox[] = [];

  for (let i = 0; i < total; i += 1) {
    if (visited[i] || rgba[i * 4 + 3] < 128) continue;
    visited[i] = 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;

    while (head < tail) {
      const idx = queue[head++];
      const x = idx % width;
      const y = (idx - x) / width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && !visited[idx - 1] && rgba[(idx - 1) * 4 + 3] >= 128) {
        visited[idx - 1] = 1;
        queue[tail++] = idx - 1;
      }
      if (x + 1 < width && !visited[idx + 1] && rgba[(idx + 1) * 4 + 3] >= 128) {
        visited[idx + 1] = 1;
        queue[tail++] = idx + 1;
      }
      if (y > 0 && !visited[idx - width] && rgba[(idx - width) * 4 + 3] >= 128) {
        visited[idx - width] = 1;
        queue[tail++] = idx - width;
      }
      if (y + 1 < height && !visited[idx + width] && rgba[(idx + width) * 4 + 3] >= 128) {
        visited[idx + width] = 1;
        queue[tail++] = idx + width;
      }
    }

    if (tail >= minPixels) {
      boxes.push({
        minX,
        maxX,
        minY,
        maxY,
        cx: (minX + maxX) * 0.5,
        cy: (minY + maxY) * 0.5,
        area: tail,
      });
    }
  }

  boxes.sort((a, b) => b.area - a.area);
  return boxes;
}

/**
 * Keys a sticker sheet image buffer, repacks `cols * rows` distinct connected components
 * cleanly inside each grid cell when present, and encodes an RGBA PNG buffer.
 */
export async function buildStickerSheetPng(
  inputBuffer: Buffer,
  options: StickerSheetBuildOptions = {},
): Promise<StickerSheetPngResult> {
  const {
    cols = 3,
    rows = 2,
    size = 1024,
    keyHex = '#FF00FF',
    strokePx = 2,
    strokeHex = '#1F1A17',
    removeInteriorHoles = true,
    padRatio = 0.06,
  } = options;

  const { data, info } = await sharp(inputBuffer)
    .resize(size, size, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const full = processStickerCell(new Uint8ClampedArray(data), info.width, info.height, {
    keyHex,
    strokePx,
    strokeHex,
    removeInteriorHoles,
  });

  const expected = cols * rows;
  const allComps = findComponents(
    full.rgba,
    info.width,
    info.height,
    Math.floor(size * size * 0.002),
  );

  // Only repack when the exact expected number of sticker islands is present so
  // detached details (sparkles, crumbs) or smaller stickers are never dropped.
  if (allComps.length === expected) {
    const topComps = allComps;
    const slots = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const x0 = Math.floor((c * size) / cols);
        const y0 = Math.floor((r * size) / rows);
        const w = Math.floor(((c + 1) * size) / cols) - x0;
        const h = Math.floor(((r + 1) * size) / rows) - y0;
        slots.push({
          col: c,
          row: r,
          x0,
          y0,
          w,
          h,
          tx: ((c + 0.5) * size) / cols,
          ty: ((r + 0.5) * size) / rows,
          used: false,
        });
      }
    }

    const pairs = [];
    for (let ci = 0; ci < topComps.length; ci += 1) {
      for (let si = 0; si < slots.length; si += 1) {
        const dx = topComps[ci].cx - slots[si].tx;
        const dy = topComps[ci].cy - slots[si].ty;
        pairs.push({ ci, si, d2: dx * dx + dy * dy });
      }
    }
    pairs.sort((a, b) => a.d2 - b.d2);

    const assignedComp = new Set<number>();
    const composites: sharp.OverlayOptions[] = [];
    const cells: StickerCellReport[] = [];

    for (const p of pairs) {
      if (assignedComp.has(p.ci) || slots[p.si].used) continue;
      assignedComp.add(p.ci);
      const slot = slots[p.si];
      slot.used = true;
      const box = topComps[p.ci];
      const bw = box.maxX - box.minX + 1;
      const bh = box.maxY - box.minY + 1;
      const maxW = Math.max(16, Math.floor(slot.w * (1 - padRatio * 2)));
      const maxH = Math.max(16, Math.floor(slot.h * (1 - padRatio * 2)));
      const scale = Math.min(1, maxW / bw, maxH / bh);
      const tw = Math.max(1, Math.round(bw * scale));
      const th = Math.max(1, Math.round(bh * scale));

      const cropBuf = await sharp(Buffer.from(full.rgba), {
        raw: { width: info.width, height: info.height, channels: 4 },
      })
        .extract({ left: box.minX, top: box.minY, width: bw, height: bh })
        .resize(tw, th, { fit: 'fill' })
        .png()
        .toBuffer();

      composites.push({
        input: cropBuf,
        left: slot.x0 + Math.floor((slot.w - tw) * 0.5),
        top: slot.y0 + Math.floor((slot.h - th) * 0.5),
      });
      cells.push({
        col: slot.col,
        row: slot.row,
        opaqueRatio: (box.area * scale * scale) / (slot.w * slot.h),
        edgeTouchRatio: 0,
      });
    }

    if (composites.length === expected) {
      const png = await sharp({
        create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
      })
        .composite(composites)
        .png({ compressionLevel: 9, palette: true, quality: 92 })
        .toBuffer();
      return { png, cells, repacked: true };
    }
  }

  const direct = processStickerSheet(new Uint8ClampedArray(data), info.width, info.height, {
    cols,
    rows,
    keyHex,
    strokePx,
    strokeHex,
    removeInteriorHoles,
  });
  const png = await sharp(Buffer.from(direct.rgba), {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png({ compressionLevel: 9, palette: true, quality: 92 })
    .toBuffer();
  return { png, cells: direct.cells, repacked: false };
}

/**
 * Normalizes a surface wrap texture to exact `(width x height)` RGBA PNG framed inside the
 * front hero safe zone with edge-band reflection and cylindrical left/right seam feathering.
 */
export async function buildWrapPng(
  inputBuffer: Buffer,
  options: WrapBuildOptions = {},
): Promise<Buffer> {
  const {
    width = 1024,
    height = 512,
    featherPx = 64,
    safeZone = true,
    widthRatio = 0.68,
    heightRatio = 0.86,
    topRatio = 0.03,
  } = options;

  let canvas: Uint8ClampedArray;
  if (safeZone) {
    const safeW = Math.max(64, Math.min(width, Math.round(width * widthRatio)));
    const safeH = Math.max(64, Math.min(height, Math.round(height * heightRatio)));
    const left = Math.floor((width - safeW) * 0.5);
    const top = Math.max(0, Math.min(height - safeH, Math.round(height * topRatio)));
    const { data, info } = await sharp(inputBuffer)
      .resize(safeW, safeH, { fit: 'fill' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    canvas = extendToSafeZoneCanvas(new Uint8ClampedArray(data), info.width, info.height, width, height, left, top);
  } else {
    const { data } = await sharp(inputBuffer)
      .resize(width, height, { fit: 'cover', position: 'center' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    canvas = new Uint8ClampedArray(data);
  }

  const feathered = featherCylindricalSeam(canvas, width, height, featherPx);
  return sharp(Buffer.from(feathered), { raw: { width, height, channels: 4 } })
    .png({ compressionLevel: 9, quality: 92 })
    .toBuffer();
}
