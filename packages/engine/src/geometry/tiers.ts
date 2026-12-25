import * as THREE from 'three/webgpu';
import {
  sampleHeartOutline,
  sampleShapeOutline,
  type SurfaceDescriptor,
  type TierShape,
  type TierSpec,
  type TinySceneSpec,
} from '@tinyverse/schema';
import {
  createButtercreamMaterial,
  type StudioButtercreamHandle,
} from '../materials/index';
import type { ContainerMetrics, GeometryBuildContext } from './containers';
import { attachOutline } from './outline';

export const TIER_CM_TO_WORLD = 0.1;

const BOARD_HEIGHT = 0.0076;
const BOARD_CENTER_Y = -0.004;
const BOARD_COLOR = '#F2ECE4';

const ROUND_RADIAL_SEGMENTS = 64;
const HEART_OUTLINE_SEGMENTS = 128;
const HEART_BEVEL_THICKNESS = 0.018;
const HEART_BEVEL_SIZE = 0.014;
const HEART_BEVEL_SEGMENTS = 6;
const SQUARE_BEVEL_THICKNESS = 0.018;
const SQUARE_BEVEL_SIZE = 0.014;
const SQUARE_BEVEL_SEGMENTS = 5;

export interface TierMetric {
  indexFromBottom: number;
  tierIndexFromTop: number;
  radius: number;
  height: number;
  baseY: number;
  topY: number;
  shape: TierShape;
  spec: TierSpec;
}

export interface TierLayout {
  tiers: TierMetric[];
  totalHeight: number;
  maxRadius: number;
}

export interface PerimeterSample {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

export interface ParametricTiersBuildResult {
  group: THREE.Group;
  metrics: ContainerMetrics;
  layout: TierLayout;
  surfaces: SurfaceDescriptor[];
  buttercreamHandles: StudioButtercreamHandle[];
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function sanitizeNormals(geo: THREE.BufferGeometry): void {
  geo.computeVertexNormals();
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  if (!pos || !norm) return;

  for (let i = 0; i < norm.count; i += 1) {
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || len < 1e-6) {
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      const rLen = Math.hypot(px, pz);
      if (rLen > 1e-6) {
        norm.setXYZ(i, px / rLen, 0, pz / rLen);
      } else {
        norm.setXYZ(i, 0, pos.getY(i) <= 1e-5 ? -1 : 1, 0);
      }
    } else if (Math.abs(len - 1) > 1e-4) {
      norm.setXYZ(i, nx / len, ny / len, nz / len);
    }
  }
  norm.needsUpdate = true;
}

/**
 * Computes world-space stacked tier metrics ordered bottom-to-top starting at y = 0.
 * `tierIndexFromTop = 0` denotes the top tier.
 */
export function computeTierLayout(tiers: TierSpec[]): TierLayout {
  const metrics: TierMetric[] = [];
  const tierCount = tiers.length;
  let currentY = 0;
  let maxRadius = 0;

  for (let i = 0; i < tierCount; i += 1) {
    const dim = tiers[i];
    const radius = Number.isFinite(dim.radius) ? Math.max(0, dim.radius) : 0;
    const height = Number.isFinite(dim.height) ? Math.max(0, dim.height) : 0;
    const baseY = currentY;
    const topY = baseY + height;

    metrics.push({
      indexFromBottom: i,
      tierIndexFromTop: tierCount - 1 - i,
      radius,
      height,
      baseY,
      topY,
      shape: dim.shape ?? 'round',
      spec: dim,
    });

    currentY = topY;
    if (radius > maxRadius) {
      maxRadius = radius;
    }
  }

  return {
    tiers: metrics,
    totalHeight: currentY,
    maxRadius,
  };
}

/**
 * Safely maps a top-down tier index (0 = top tier) to its corresponding TierMetric,
 * clamping out-of-range or non-finite values gracefully.
 */
export function getTierByTopIndex(layout: TierLayout, tierIndexFromTop: number): TierMetric {
  if (layout.tiers.length === 0) {
    throw new Error('Cannot select a tier from an empty TierLayout.');
  }
  const maxIndex = layout.tiers.length - 1;
  const raw = Number.isFinite(tierIndexFromTop) ? Math.round(tierIndexFromTop) : 0;
  const clamped = Math.max(0, Math.min(maxIndex, raw));

  const matched = layout.tiers.find((tier) => tier.tierIndexFromTop === clamped);
  return matched ?? layout.tiers[maxIndex - clamped];
}

/**
 * Samples `count` closed contour points with unit outward XZ normals for round, square, or heart tiers.
 * For 'heart', preserves sampleHeartOutline orientation: twin lobes at -z, pointed tip at +z.
 */
export function sampleTierPerimeter(
  shape: TierShape,
  radius: number,
  count: number,
): PerimeterSample[] {
  const safeCount = Math.max(8, Math.floor(Number.isFinite(count) ? count : 64));
  const safeRadius = Number.isFinite(radius) ? Math.max(0, radius) : 0;

  if (shape === 'round') {
    const samples: PerimeterSample[] = [];
    for (let i = 0; i < safeCount; i += 1) {
      const angle = (i / safeCount) * Math.PI * 2;
      const nx = Math.cos(angle);
      const nz = Math.sin(angle);
      samples.push({
        x: normalizeZero(nx * safeRadius),
        z: normalizeZero(nz * safeRadius),
        nx: normalizeZero(nx),
        nz: normalizeZero(nz),
      });
    }
    return samples;
  }

  const unitOutline =
    shape === 'heart' ? sampleHeartOutline(safeCount) : sampleShapeOutline('square', safeCount);
  const scaled = unitOutline.map((pt) => ({
    x: pt.x * safeRadius,
    z: pt.z * safeRadius,
  }));

  // Compute signed area in XZ (X right, Z down) to guarantee strictly outward normals.
  let twiceArea = 0;
  for (let i = 0; i < scaled.length; i += 1) {
    const curr = scaled[i];
    const next = scaled[(i + 1) % scaled.length];
    twiceArea += curr.x * next.z - next.x * curr.z;
  }
  const windingSign = twiceArea >= 0 ? 1 : -1;

  const samples: PerimeterSample[] = [];
  for (let i = 0; i < scaled.length; i += 1) {
    const prev = scaled[(i - 1 + scaled.length) % scaled.length];
    const curr = scaled[i];
    const next = scaled[(i + 1) % scaled.length];

    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    let nx = tz * windingSign;
    let nz = -tx * windingSign;
    const len = Math.hypot(nx, nz);

    if (len > 1e-8) {
      nx /= len;
      nz /= len;
    } else {
      const radialLen = Math.hypot(curr.x, curr.z);
      if (radialLen > 1e-8) {
        nx = curr.x / radialLen;
        nz = curr.z / radialLen;
      } else {
        nx = 0;
        nz = 1;
      }
    }

    samples.push({
      x: normalizeZero(curr.x),
      z: normalizeZero(curr.z),
      nx: normalizeZero(nx),
      nz: normalizeZero(nz),
    });
  }

  return samples;
}

/**
 * Builds a THREE.Shape from sampleHeartOutline in XY (with Z flipped into -Y so rotateX(-PI/2)
 * restores lobes at -z and pointed tip at +z). When `inset > 0`, offsets inward along contour
 * normals and resolves the sharp +z tip crossing cleanly so ExtrudeGeometry bevels stay flush
 * with sampleTierPerimeter('heart', scaleRadius, ...) without self-intersection.
 */
export function createHeartShape(
  scaleRadius: number,
  segments = HEART_OUTLINE_SEGMENTS,
  inset = 0,
): THREE.Shape {
  const shape = new THREE.Shape();

  let contour: Array<{ x: number; z: number }>;
  if (inset > 0) {
    const samples = sampleTierPerimeter('heart', scaleRadius, segments);
    const tipIndex = Math.floor(samples.length / 2);
    const filtered: Array<{ x: number; z: number; origX: number; origZ: number }> = [];

    for (let i = 0; i < samples.length; i += 1) {
      const p = samples[i];
      const ix = p.x - p.nx * inset;
      const iz = p.z - p.nz * inset;
      // Drop cusp points near the +z tip whose inward offset crosses the symmetry midline.
      if (p.z > 0 && p.x !== 0 && p.x * ix <= 0) continue;
      if (i === tipIndex) continue;
      filtered.push({ x: ix, z: iz, origX: p.x, origZ: p.z });
    }

    let splitAt = -1;
    for (let i = 0; i < filtered.length; i += 1) {
      const a = filtered[i];
      const b = filtered[(i + 1) % filtered.length];
      if (a.origZ > 0 && b.origZ > 0 && a.origX > 0 && b.origX < 0) {
        splitAt = i;
        break;
      }
    }
    if (splitAt >= 0) {
      // Replace the sharp V-apex with a subtle rounded fillet so the extruded heart tip
      // looks piped and buttery rather than forming a razor origami crease.
      const prevIdx = (splitAt - 1 + filtered.length) % filtered.length;
      const nextIdx = (splitAt + 2) % filtered.length;
      const a = filtered[splitAt];
      const b = filtered[(splitAt + 1) % filtered.length];
      const tMid = a.x / (a.x - b.x);
      const rawTipZ = a.z + tMid * (b.z - a.z);
      const pStart = filtered[prevIdx];
      const pEnd = filtered[nextIdx];
      const filletRadiusPull = Math.min(inset * 0.45, scaleRadius * 0.012);
      const ctrlZ = rawTipZ - filletRadiusPull;
      const filletPts: Array<{ x: number; z: number; origX: number; origZ: number }> = [];
      const steps = 4;
      for (let s = 1; s <= steps; s += 1) {
        const u = s / (steps + 1);
        const omt = 1 - u;
        filletPts.push({
          x: omt * omt * pStart.x + 2 * omt * u * 0 + u * u * pEnd.x,
          z: omt * omt * pStart.z + 2 * omt * u * ctrlZ + u * u * pEnd.z,
          origX: 0,
          origZ: 0,
        });
      }
      filtered.splice(splitAt, 2, ...filletPts);
    }
    contour = filtered;
  } else {
    contour = sampleHeartOutline(segments).map((pt) => ({
      x: pt.x * scaleRadius,
      z: pt.z * scaleRadius,
    }));
  }

  for (let i = 0; i < contour.length; i += 1) {
    // Flip Z into -Y so rotateX(-Math.PI / 2) restores exact world XZ: lobes at -z, tip at +z.
    const sx = contour[i].x;
    const sy = -contour[i].z;
    if (i === 0) {
      shape.moveTo(sx, sy);
    } else {
      shape.lineTo(sx, sy);
    }
  }
  shape.closePath();
  return shape;
}

function createRoundedSquareShape(halfExtent: number, cornerRadius: number): THREE.Shape {
  const hw = Math.max(0.002, halfExtent);
  const r = Math.max(0.001, Math.min(cornerRadius, hw * 0.48));
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hw);
  shape.lineTo(hw - r, -hw);
  shape.absarc(hw - r, -hw + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hw - r);
  shape.absarc(hw - r, hw - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-hw + r, hw);
  shape.absarc(-hw + r, hw - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hw + r);
  shape.absarc(-hw + r, -hw + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

function buildRoundTierGeometry(radius: number, height: number): THREE.LatheGeometry {
  const bevel = Math.min(radius * 0.032, height * 0.09);
  const cornerSegments = 5;
  const profile: THREE.Vector2[] = [];

  profile.push(new THREE.Vector2(0, 0));
  profile.push(new THREE.Vector2(Math.max(0.001, radius - bevel * 1.15), 0));

  for (let i = 0; i <= cornerSegments; i += 1) {
    const theta = -Math.PI / 2 + (i / cornerSegments) * (Math.PI / 2);
    profile.push(
      new THREE.Vector2(
        radius - bevel + Math.cos(theta) * bevel,
        bevel + Math.sin(theta) * bevel,
      ),
    );
  }

  for (let i = 0; i <= cornerSegments; i += 1) {
    const theta = (i / cornerSegments) * (Math.PI / 2);
    profile.push(
      new THREE.Vector2(
        radius - bevel + Math.cos(theta) * bevel,
        height - bevel + Math.sin(theta) * bevel,
      ),
    );
  }

  profile.push(new THREE.Vector2(Math.max(0.001, radius - bevel * 1.15), height));
  profile.push(new THREE.Vector2(0, height));

  const geometry = new THREE.LatheGeometry(profile, ROUND_RADIAL_SEGMENTS);
  sanitizeNormals(geometry);
  return geometry;
}

function buildSquareTierGeometry(radius: number, height: number): THREE.ExtrudeGeometry {
  const bevelThickness = Math.min(SQUARE_BEVEL_THICKNESS, height * 0.12);
  const bevelSize = Math.min(SQUARE_BEVEL_SIZE, radius * 0.045);
  const depth = Math.max(0.002, height - 2 * bevelThickness);
  const outerCornerR = Math.max(0.004, radius * 0.18);
  const innerHalf = Math.max(0.002, radius - bevelSize);
  const innerCornerR = Math.max(0.001, outerCornerR - bevelSize);

  const shape = createRoundedSquareShape(innerHalf, innerCornerR);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments: SQUARE_BEVEL_SEGMENTS,
    curveSegments: 8,
  });

  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bevelThickness, 0);
  sanitizeNormals(geometry);
  return geometry;
}

function buildHeartTierGeometry(radius: number, height: number): THREE.ExtrudeGeometry {
  const bevelThickness = Math.min(HEART_BEVEL_THICKNESS, height * 0.12);
  const bevelSize = Math.min(HEART_BEVEL_SIZE, radius * 0.032);
  const depth = Math.max(0.002, height - 2 * bevelThickness);

  const shape = createHeartShape(radius, HEART_OUTLINE_SEGMENTS, bevelSize);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments: HEART_BEVEL_SEGMENTS,
    curveSegments: 1,
  });

  // Extrude spans z in [-bevelThickness, depth + bevelThickness]; rotateX(-PI/2) maps +z -> +y, -y -> +z.
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bevelThickness, 0);
  sanitizeNormals(geometry);
  return geometry;
}

function buildCakeBoardMesh(
  bottomRadius: number,
  shape: TierShape,
  boardColor: string,
): THREE.Mesh {
  const boardPadding = Math.min(0.05, Math.max(0.018, bottomRadius * 0.12));
  const boardRadius = bottomRadius + boardPadding;
  let geometry: THREE.BufferGeometry;

  if (shape === 'round') {
    geometry = new THREE.CylinderGeometry(
      boardRadius,
      boardRadius * 1.004,
      BOARD_HEIGHT,
      ROUND_RADIAL_SEGMENTS,
    );
    sanitizeNormals(geometry);
  } else if (shape === 'square') {
    const bevelThickness = 0.0014;
    const bevelSize = Math.min(0.006, boardRadius * 0.04);
    const outerCornerR = Math.max(0.004, boardRadius * 0.16);
    const shape2d = createRoundedSquareShape(
      Math.max(0.002, boardRadius - bevelSize),
      Math.max(0.001, outerCornerR - bevelSize),
    );
    const extrude = new THREE.ExtrudeGeometry(shape2d, {
      depth: Math.max(0.001, BOARD_HEIGHT - 2 * bevelThickness),
      bevelEnabled: true,
      bevelThickness,
      bevelSize,
      bevelSegments: 2,
      curveSegments: 8,
    });
    extrude.rotateX(-Math.PI / 2);
    extrude.translate(0, bevelThickness - BOARD_HEIGHT / 2, 0);
    sanitizeNormals(extrude);
    geometry = extrude;
  } else {
    const bevelThickness = 0.0014;
    const bevelSize = Math.min(0.006, boardRadius * 0.04);
    const shape2d = createHeartShape(boardRadius, HEART_OUTLINE_SEGMENTS, bevelSize);
    const extrude = new THREE.ExtrudeGeometry(shape2d, {
      depth: Math.max(0.001, BOARD_HEIGHT - 2 * bevelThickness),
      bevelEnabled: true,
      bevelThickness,
      bevelSize,
      bevelSegments: 2,
      curveSegments: 1,
    });
    extrude.rotateX(-Math.PI / 2);
    extrude.translate(0, bevelThickness - BOARD_HEIGHT / 2, 0);
    sanitizeNormals(extrude);
    geometry = extrude;
  }

  const material = new THREE.MeshPhysicalNodeMaterial({
    color: new THREE.Color(boardColor),
    metalness: 0.04,
    roughness: 0.56,
    sheen: 0.14,
    sheenRoughness: 0.78,
    sheenColor: new THREE.Color('#FFFFFF'),
  });

  // Spans y in [-0.0078, -0.0002]: clear below y = 0 and inside [-0.015, 0.005].
  const board = new THREE.Mesh(geometry, material);
  board.name = 'cake_board';
  board.position.y = BOARD_CENTER_Y;
  board.castShadow = true;
  board.receiveShadow = true;
  return board;
}

/**
 * Builds stacked parametric buttercream tiers (`round`, `square`, or `heart`) flush over [0, totalHeight]
 * plus a waxed paperboard base right below y = 0, returning live buttercream handles and top-down
 * `SurfaceDescriptor[]` metadata (`tier_0` = top tier down to `tier_{n-1}` = bottom tier).
 */
export function buildParametricTiers(
  spec: TinySceneSpec,
  ctx: GeometryBuildContext,
): ParametricTiersBuildResult {
  if (spec.container.shape !== 'parametric_tiers') {
    throw new Error(
      `buildParametricTiers requires container.shape === "parametric_tiers", received "${spec.container.shape}"`,
    );
  }

  const group = new THREE.Group();
  group.name = 'container';

  const layout = computeTierLayout(spec.container.tiers);
  const buttercreamHandles: StudioButtercreamHandle[] = [];

  for (const tier of layout.tiers) {
    const geometry =
      tier.shape === 'round'
        ? buildRoundTierGeometry(tier.radius, tier.height)
        : tier.shape === 'square'
          ? buildSquareTierGeometry(tier.radius, tier.height)
          : buildHeartTierGeometry(tier.radius, tier.height);

    const handle = createButtercreamMaterial({
      primaryColor: tier.spec.color ?? spec.palette.primary,
      secondaryColor: tier.spec.secondaryColor ?? spec.palette.secondary,
      gradientEnabled: Boolean(tier.spec.gradient),
      roughness: tier.spec.roughness,
      sheen: tier.spec.sheen,
      minY: tier.baseY,
      maxY: tier.topY,
    });
    buttercreamHandles.push(handle);

    const mesh = new THREE.Mesh(geometry, handle.material);
    mesh.name = `container_tier_${tier.indexFromBottom}`;
    mesh.position.y = tier.baseY;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (spec.style === 'toon') {
      attachOutline(mesh, ctx.outlineMat);
    }
    group.add(mesh);
  }

  if (layout.tiers.length > 0) {
    const bottomTier = layout.tiers[0];
    group.add(
      buildCakeBoardMesh(
        bottomTier.radius,
        bottomTier.shape,
        spec.container.boardColor ?? BOARD_COLOR,
      ),
    );
  }

  // Emit SurfaceDescriptor[] strictly top-down: tier_0 (top tier) first down to tier_{n-1} (bottom tier).
  const surfaces: SurfaceDescriptor[] = [];
  for (let topIdx = 0; topIdx < layout.tiers.length; topIdx += 1) {
    const tier = getTierByTopIndex(layout, topIdx);
    const upper = topIdx > 0 ? getTierByTopIndex(layout, topIdx - 1) : undefined;
    surfaces.push({
      surfaceId: `tier_${topIdx}`,
      shape: tier.shape,
      centerY: tier.topY,
      radiusX: tier.radius,
      radiusZ: tier.radius,
      ...(upper
        ? {
            innerExcludeRadius: upper.radius,
            innerExcludeShape: upper.shape,
          }
        : {}),
    });
  }

  const topTier = layout.tiers.length > 0 ? layout.tiers[layout.tiers.length - 1] : undefined;
  const metrics: ContainerMetrics = {
    topY: layout.totalHeight,
    topRadius: topTier?.radius ?? 0,
    bottomRadius: layout.maxRadius,
    height: layout.totalHeight,
    width: layout.maxRadius * 2,
    depth: layout.maxRadius * 2,
    surfaceDescriptors: surfaces,
  };

  return {
    group,
    metrics,
    layout,
    surfaces,
    buttercreamHandles,
  };
}
