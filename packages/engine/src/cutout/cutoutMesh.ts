import * as THREE from 'three/webgpu';
import type { AttachmentAction, AttachmentSpec } from '@tinyverse/schema';
import { attachOutline } from '../geometry/outline';
import { createManagedMaterial, type SharedSceneUniformsHandle } from '../materials/index';
import { getCellUvRect, type CellRgba, type UvRect } from './atlas';
import { extractNormalizedContour, extractOpaqueBounds, traceAlphaContour } from './contour';

export interface CutoutBuildContext {
  uniforms: SharedSceneUniformsHandle;
  outlineMat: THREE.Material;
}

export interface BillboardCutoutRig {
  id: string;
  root: THREE.Group;
  billboard: THREE.Group;
  action: AttachmentAction;
  basePosition: THREE.Vector3;
  baseScale: number;
}

export interface BillboardCutoutOptions {
  attachment: AttachmentSpec;
  position: THREE.Vector3;
  texture: THREE.Texture | null;
  cellRgba?: CellRgba | null;
  ctx: CutoutBuildContext;
  accentHex?: string;
  targetVisibleHeight?: number;
  shadowRadius?: number;
}

export interface ExtrudedCutoutOptions {
  attachment: AttachmentSpec;
  position: THREE.Vector3;
  texture: THREE.Texture | null;
  cellRgba?: CellRgba | null;
  ctx: CutoutBuildContext;
  sideColor?: string;
  targetVisibleHeight?: number;
  extrudeDepth?: number;
  shadowRadius?: number;
}

const NOOP_RAYCAST = () => {};

function getAtlasDimensions(
  texture: THREE.Texture | null,
): { width: number; height: number } | null {
  const img = texture?.image as
    | { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }
    | null
    | undefined;
  if (!img) return null;
  const width =
    typeof img.naturalWidth === 'number' && img.naturalWidth > 0
      ? img.naturalWidth
      : typeof img.width === 'number' && img.width > 0
        ? img.width
        : 0;
  const height =
    typeof img.naturalHeight === 'number' && img.naturalHeight > 0
      ? img.naturalHeight
      : typeof img.height === 'number' && img.height > 0
        ? img.height
        : 0;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return { width, height };
}

function computeCellAspect(texture: THREE.Texture | null, grid: [number, number]): number {
  const dims = getAtlasDimensions(texture);
  if (!dims) return 1;
  const [cols, rows] = grid;
  if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols <= 0 || rows <= 0) {
    return 1;
  }
  const cellW = dims.width / cols;
  const cellH = dims.height / rows;
  if (cellW <= 0 || cellH <= 0) return 1;
  return cellW / cellH;
}

function applyCellUvs(geometry: THREE.BufferGeometry, rect: UvRect): void {
  const uv = geometry.getAttribute('uv');
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, rect.u0 + u * (rect.u1 - rect.u0), rect.v0 + v * (rect.v1 - rect.v0));
  }
  uv.needsUpdate = true;
}

function makeContactShadow(radius: number): THREE.Mesh {
  const geo = new THREE.CircleGeometry(radius, 16);
  const mat = createManagedMaterial({
    kind: 'unlit',
    color: '#1F1A17',
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    batchGroup: 'contact_shadow',
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'contact_shadow';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.003;
  mesh.raycast = NOOP_RAYCAST;
  return mesh;
}

function makeFallbackMascot(ctx: CutoutBuildContext, accentHex: string): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(0.036, 14, 12),
    createManagedMaterial({ kind: 'toon', color: accentHex, uniforms: ctx.uniforms }),
  );
  body.position.y = 0.04;
  attachOutline(body, ctx.outlineMat);
  g.add(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.03, 14, 12),
    createManagedMaterial({ kind: 'toon', color: '#FFF7EE', uniforms: ctx.uniforms }),
  );
  head.position.y = 0.088;
  attachOutline(head, ctx.outlineMat);
  g.add(head);
  return g;
}

function makeBillboardPlane(
  w: number,
  h: number,
  rect: UvRect,
  texture: THREE.Texture,
  ctx: CutoutBuildContext,
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(w, h);
  geo.translate(0, h * 0.42, 0);
  applyCellUvs(geo, rect);
  const mat = createManagedMaterial({
    kind: 'toon',
    color: '#FFFFFF',
    map: texture,
    uniforms: ctx.uniforms,
    preserveMapBrightness: 0.86,
    receiveSnow: false,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
  });
  return new THREE.Mesh(geo, mat);
}

function makeExtrudedGeometry(
  pts: Array<{ x: number; y: number }>,
  w: number,
  h: number,
  depth: number,
  rect: UvRect,
): THREE.ExtrudeGeometry {
  let minY = Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of pts) {
    if (p.y < minY) minY = p.y;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
  }
  const centerX = (minX + maxX) * 0.5;

  const shape = new THREE.Shape();
  shape.moveTo((pts[0].x - centerX) * w, (pts[0].y - minY) * h);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo((pts[i].x - centerX) * w, (pts[i].y - minY) * h);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    steps: 1,
    UVGenerator: {
      generateTopUV: (_g, verts, a, b, c) => {
        const toUv = (idx: number) => {
          const nx = verts[idx * 3] / w + centerX;
          const ny = verts[idx * 3 + 1] / h + minY;
          return new THREE.Vector2(
            rect.u0 + nx * (rect.u1 - rect.u0),
            rect.v0 + ny * (rect.v1 - rect.v0),
          );
        };
        return [toUv(a), toUv(b), toUv(c)];
      },
      generateSideWallUV: () => [
        new THREE.Vector2(0, 0),
        new THREE.Vector2(1, 0),
        new THREE.Vector2(1, 1),
        new THREE.Vector2(0, 1),
      ],
    },
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a grounded billboard cutout rig from an `AttachmentSpec`.
 * When `texture` is null, generates an outlined two-sphere fallback silhouette.
 */
export function createBillboardCutoutRig(options: BillboardCutoutOptions): BillboardCutoutRig {
  const {
    attachment,
    position,
    texture,
    cellRgba = null,
    ctx,
    accentHex = '#4DA3D9',
    targetVisibleHeight = 0.135,
    shadowRadius = 0.048,
  } = options;

  const grid: [number, number] = attachment.source.grid ?? [3, 2];
  const cell: [number, number] = attachment.source.cell ?? [0, 0];
  const scale = attachment.transform?.scale ?? 1.0;

  const root = new THREE.Group();
  root.name = `cutout_${attachment.id}`;
  root.position.copy(position);

  const billboard = new THREE.Group();
  billboard.name = `cutout_billboard_${attachment.id}`;
  billboard.scale.setScalar(scale);

  if (texture) {
    const bounds = cellRgba
      ? extractOpaqueBounds(cellRgba.data, cellRgba.width, cellRgba.height, 100)
      : null;
    const visMinY = bounds ? bounds.minY : 0.14;
    const visSpanY = bounds ? Math.max(0.25, bounds.maxY - bounds.minY) : 0.62;
    const planeH = targetVisibleHeight / visSpanY;
    const cellAspect = computeCellAspect(texture, grid);
    const planeW = planeH * cellAspect;

    const geo = new THREE.PlaneGeometry(planeW, planeH);
    geo.translate(0, planeH * (0.5 - visMinY), 0);
    applyCellUvs(geo, getCellUvRect(cell, grid));

    const mat = createManagedMaterial({
      kind: 'toon',
      color: '#FFFFFF',
      map: texture,
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.9,
      receiveSnow: false,
      transparent: false,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
    });
    const plane = new THREE.Mesh(geo, mat);
    plane.name = `cutout_sprite_${attachment.id}`;
    plane.userData.attachmentId = attachment.id;
    billboard.add(plane);
  } else {
    const fallback = makeFallbackMascot(ctx, accentHex);
    fallback.traverse((o) => {
      o.userData.attachmentId = attachment.id;
    });
    billboard.add(fallback);
  }

  root.add(makeContactShadow(shadowRadius * scale));
  root.add(billboard);

  return {
    id: attachment.id,
    root,
    billboard,
    action: attachment.behavior?.action ?? 'none',
    basePosition: position.clone(),
    baseScale: scale,
  };
}

/**
 * Creates a die-cut extruded 2.5D standee mesh from an `AttachmentSpec`.
 * Falls back cleanly to a billboard plane when contour extraction yields null,
 * or to a solid extruded standee silhouette when `texture` is null.
 */
export function createExtrudedCutoutMesh(options: ExtrudedCutoutOptions): THREE.Group {
  const {
    attachment,
    position,
    texture,
    cellRgba = null,
    ctx,
    sideColor = '#3A2F29',
    targetVisibleHeight = 0.175,
    extrudeDepth = 0.02,
    shadowRadius = 0.055,
  } = options;

  const grid: [number, number] = attachment.source.grid ?? [3, 2];
  const cell: [number, number] = attachment.source.cell ?? [0, 0];
  const scale = attachment.transform?.scale ?? 1.0;

  const group = new THREE.Group();
  group.name = `cutout_extruded_${attachment.id}`;
  group.position.copy(position);
  group.rotation.y = THREE.MathUtils.degToRad(attachment.transform?.yawDeg ?? 45);
  if (attachment.transform?.pitchDeg) {
    group.rotation.x = THREE.MathUtils.degToRad(attachment.transform.pitchDeg);
  }

  const bounds = cellRgba
    ? extractOpaqueBounds(cellRgba.data, cellRgba.width, cellRgba.height, 120)
    : null;
  const visSpanY = bounds ? Math.max(0.25, bounds.maxY - bounds.minY) : 0.62;
  const cellAspect = computeCellAspect(texture, grid);
  const h = (targetVisibleHeight * scale) / visSpanY;
  const w = h * cellAspect;
  const depth = extrudeDepth * Math.max(0.75, Math.min(1.25, scale));
  const rect = getCellUvRect(cell, grid);

  if (texture) {
    let usedExtrusion = false;
    const style = attachment.behavior?.style ?? 'extruded';
    if (style === 'extruded' && cellRgba) {
      const pts = extractNormalizedContour(cellRgba.data, cellRgba.width, cellRgba.height, {
        alphaThreshold: 140,
        dilatePx: 1,
        tolerance: 1.5,
      });
      if (pts && pts.length >= 3) {
        const geo = makeExtrudedGeometry(pts, w, h, depth, rect);
        const faceMat = createManagedMaterial({
          kind: 'toon',
          color: '#FFFFFF',
          map: texture,
          uniforms: ctx.uniforms,
          preserveMapBrightness: 0.9,
          receiveSnow: false,
          alphaTest: 0.45,
          side: THREE.DoubleSide,
        });
        const sideMat = createManagedMaterial({
          kind: 'toon',
          color: sideColor,
          uniforms: ctx.uniforms,
          preserveMapBrightness: 0.25,
        });
        const mesh = new THREE.Mesh(geo, [faceMat, sideMat]);
        mesh.name = `cutout_extruded_mesh_${attachment.id}`;
        mesh.userData.attachmentId = attachment.id;
        group.add(mesh);
        usedExtrusion = true;
      }
    }

    if (!usedExtrusion) {
      const billboard = makeBillboardPlane(w, h, rect, texture, ctx);
      billboard.name = `cutout_billboard_fallback_${attachment.id}`;
      billboard.userData.attachmentId = attachment.id;
      group.add(billboard);
    }
  } else {
    const pts = cellRgba
      ? traceAlphaContour(cellRgba.data, cellRgba.width, cellRgba.height, {
          alphaThreshold: 140,
          dilatePx: 1,
          tolerance: 1.5,
        })
      : traceAlphaContour(new Uint8ClampedArray(0), 0, 0);
    const geo = makeExtrudedGeometry(pts, w, h, depth, rect);
    const mat = createManagedMaterial({
      kind: 'toon',
      color: sideColor,
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.25,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `cutout_standee_placeholder_${attachment.id}`;
    mesh.userData.attachmentId = attachment.id;
    attachOutline(mesh, ctx.outlineMat);
    group.add(mesh);
  }

  group.add(makeContactShadow(shadowRadius * scale));
  return group;
}
