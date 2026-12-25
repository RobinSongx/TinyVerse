import * as THREE from 'three/webgpu';
import {
  createInvertedHullOutlineMaterial,
  createSharedOutlineMaterial,
  createSharedSceneUniforms,
  createVertexColoredToonMaterial,
  type OutlineMaterialMeta,
  type PaletteRole,
  type SharedSceneUniformsHandle,
  type ToonMaterialMeta,
} from '../materials/index';
import { computeSmoothNormals } from './smoothNormals';

const NOOP_RAYCAST = () => {};

const PALETTE_ROLE_CODES: Record<PaletteRole, number> = {
  primary: 1,
  secondary: 2,
  accent: 3,
  awning0: 4,
  awning1: 5,
  ink: 6,
};

interface IndexedChunk {
  positions: Float32Array;
  normals?: Float32Array;
  uvs?: Float32Array;
  colors?: Float32Array;
  toonMeta?: Float32Array;
  paletteRoles?: Uint8Array;
  smoothNormals?: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
}

function mergeChunks(
  chunks: IndexedChunk[],
  opts: {
    hasNormals?: boolean;
    hasUvs?: boolean;
    hasColors?: boolean;
    hasToonMeta?: boolean;
    hasPaletteRoles?: boolean;
    hasSmoothNormals?: boolean;
  },
): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const c of chunks) {
    totalVerts += c.vertexCount;
    totalIndices += c.indices.length;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = opts.hasNormals ? new Float32Array(totalVerts * 3) : null;
  const uvs = opts.hasUvs ? new Float32Array(totalVerts * 2) : null;
  const colors = opts.hasColors ? new Float32Array(totalVerts * 3) : null;
  const toonMeta = opts.hasToonMeta ? new Float32Array(totalVerts * 2) : null;
  const paletteRoles = opts.hasPaletteRoles ? new Uint8Array(totalVerts) : null;
  const smoothNormals = opts.hasSmoothNormals ? new Float32Array(totalVerts * 3) : null;
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const c of chunks) {
    positions.set(c.positions, vOff * 3);
    if (normals && c.normals) normals.set(c.normals, vOff * 3);
    if (uvs && c.uvs) uvs.set(c.uvs, vOff * 2);
    if (colors && c.colors) colors.set(c.colors, vOff * 3);
    if (toonMeta && c.toonMeta) toonMeta.set(c.toonMeta, vOff * 2);
    if (paletteRoles && c.paletteRoles) paletteRoles.set(c.paletteRoles, vOff);
    if (smoothNormals && c.smoothNormals) smoothNormals.set(c.smoothNormals, vOff * 3);
    for (let i = 0; i < c.indices.length; i++) {
      indices[iOff + i] = c.indices[i] + vOff;
    }
    vOff += c.vertexCount;
    iOff += c.indices.length;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (normals) geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (toonMeta) geo.setAttribute('aToonMeta', new THREE.BufferAttribute(toonMeta, 2));
  if (smoothNormals) geo.setAttribute('aSmoothNormal', new THREE.BufferAttribute(smoothNormals, 3));
  if (paletteRoles) geo.userData.paletteVertexRoles = paletteRoles;
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _c = new THREE.Color();
const _normMat = new THREE.Matrix3();

function extractSlice(
  geo: THREE.BufferGeometry,
  relMatrix: THREE.Matrix4,
  sliceStart: number,
  sliceCount: number,
  options: {
    needNormals?: boolean;
    needUvs?: boolean;
    toonMeta?: {
      hex: string;
      preserveHalf: number;
      receiveSnow: number;
      paletteRole?: PaletteRole;
    };
    outlineScale?: number;
  },
): IndexedChunk | null {
  const posAttr = geo.getAttribute('position');
  if (!posAttr || posAttr.count === 0) return null;

  const indexAttr = geo.getIndex();
  const totalIndexCount = indexAttr ? indexAttr.count : posAttr.count;
  const end = Math.min(totalIndexCount, sliceStart + sliceCount);
  if (end <= sliceStart) return null;

  let normAttr = options.needNormals ? geo.getAttribute('normal') : undefined;
  if (options.needNormals && !normAttr) {
    geo.computeVertexNormals();
    normAttr = geo.getAttribute('normal');
  }
  const uvAttr = options.needUvs ? geo.getAttribute('uv') : undefined;
  if (options.needUvs && !uvAttr) return null;

  let smoothAttr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
  if (options.outlineScale !== undefined) {
    if (!geo.getAttribute('aSmoothNormal')) {
      computeSmoothNormals(geo);
    }
    smoothAttr = geo.getAttribute('aSmoothNormal');
    if (!smoothAttr) return null;
  }

  const sliceLen = end - sliceStart;
  const remap = new Int32Array(posAttr.count);
  remap.fill(-1);
  const srcVerts: number[] = [];
  const outIndices = new Uint32Array(sliceLen);

  for (let i = 0; i < sliceLen; i++) {
    const srcIdx = indexAttr ? indexAttr.getX(sliceStart + i) : sliceStart + i;
    let mapped = remap[srcIdx];
    if (mapped === -1) {
      mapped = srcVerts.length;
      remap[srcIdx] = mapped;
      srcVerts.push(srcIdx);
    }
    outIndices[i] = mapped;
  }

  const vCount = srcVerts.length;
  const positions = new Float32Array(vCount * 3);
  const normals = options.needNormals && normAttr ? new Float32Array(vCount * 3) : undefined;
  const uvs = options.needUvs && uvAttr ? new Float32Array(vCount * 2) : undefined;
  const colors = options.toonMeta ? new Float32Array(vCount * 3) : undefined;
  const toonMeta = options.toonMeta ? new Float32Array(vCount * 2) : undefined;
  const paletteRoles = options.toonMeta ? new Uint8Array(vCount) : undefined;
  const roleCode = options.toonMeta?.paletteRole
    ? (PALETTE_ROLE_CODES[options.toonMeta.paletteRole] ?? 0)
    : 0;
  if (paletteRoles && roleCode > 0) {
    paletteRoles.fill(roleCode);
  }
  const smoothNormals = smoothAttr ? new Float32Array(vCount * 3) : undefined;

  if (normals) _normMat.getNormalMatrix(relMatrix);

  let cr = 0;
  let cg = 0;
  let cb = 0;
  let pHalf = 0;
  let rSnow = 0;
  if (options.toonMeta) {
    _c.set(options.toonMeta.hex);
    cr = _c.r;
    cg = _c.g;
    cb = _c.b;
    pHalf = options.toonMeta.preserveHalf;
    rSnow = options.toonMeta.receiveSnow;
  }

  const e = relMatrix.elements;
  const wScale = options.outlineScale ?? 1;

  for (let i = 0; i < vCount; i++) {
    const si = srcVerts[i];
    _v.fromBufferAttribute(posAttr, si).applyMatrix4(relMatrix);
    const o3 = i * 3;
    positions[o3] = _v.x;
    positions[o3 + 1] = _v.y;
    positions[o3 + 2] = _v.z;

    if (normals && normAttr) {
      _n.fromBufferAttribute(normAttr, si).applyMatrix3(_normMat).normalize();
      normals[o3] = _n.x;
      normals[o3 + 1] = _n.y;
      normals[o3 + 2] = _n.z;
    }
    if (uvs && uvAttr) {
      const o2 = i * 2;
      uvs[o2] = uvAttr.getX(si);
      uvs[o2 + 1] = uvAttr.getY(si);
    }
    if (colors && toonMeta) {
      colors[o3] = cr;
      colors[o3 + 1] = cg;
      colors[o3 + 2] = cb;
      const o2 = i * 2;
      toonMeta[o2] = pHalf;
      toonMeta[o2 + 1] = rSnow;
    }
    if (smoothNormals && smoothAttr) {
      const sx = smoothAttr.getX(si) * wScale;
      const sy = smoothAttr.getY(si) * wScale;
      const sz = smoothAttr.getZ(si) * wScale;
      smoothNormals[o3] = e[0] * sx + e[4] * sy + e[8] * sz;
      smoothNormals[o3 + 1] = e[1] * sx + e[5] * sy + e[9] * sz;
      smoothNormals[o3 + 2] = e[2] * sx + e[6] * sy + e[10] * sz;
    }
  }

  return {
    positions,
    normals,
    uvs,
    colors,
    toonMeta,
    paletteRoles,
    smoothNormals,
    indices: outIndices,
    vertexCount: vCount,
  };
}

function isBatchableOpaqueToon(meta: ToonMaterialMeta | undefined): boolean {
  return Boolean(
    meta &&
      !meta.hasMap &&
      !meta.transparent &&
      meta.alphaTest === 0 &&
      meta.side === THREE.FrontSide &&
      meta.depthWrite,
  );
}

function isBatchableTexturedToon(meta: ToonMaterialMeta | undefined): boolean {
  return Boolean(meta && meta.hasMap && meta.map && !meta.transparent && meta.depthWrite);
}

function countLiveMeshes(root: THREE.Object3D): number {
  let count = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) count += 1;
  });
  return count;
}

export interface StaticBatchOptions {
  /** Shared scene uniform handle used by emitted vertex-colored toon and shared outline batches. */
  uniforms?: SharedSceneUniformsHandle;
  /** Disable raycasting on emitted batched meshes (e.g. decorative streetscape). */
  disableRaycast?: boolean;
}

export interface StaticBatchResult {
  drawCallCount: number;
  disposedCount: number;
}

/**
 * Merges static opaque toon meshes, inverted-hull outlines, multi-material geometries,
 * shared textured toon surfaces, and shared-material meshes into minimal draw calls
 * while leaving any subtree whose `name` appears in `dynamicNames` untouched.
 */
export function bakeStaticSubtree(
  root: THREE.Group,
  dynamicNames: Set<string>,
  options: StaticBatchOptions = {},
): StaticBatchResult {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4();
  if (Math.abs(root.matrixWorld.determinant()) > 1e-12) {
    rootInv.copy(root.matrixWorld).invert();
  }

  let discoveredUniforms: SharedSceneUniformsHandle | undefined = options.uniforms;

  const opaqueToonChunks: IndexedChunk[] = [];
  let opaqueToonCastShadow = false;
  let opaqueToonReceiveShadow = false;
  const outlineBuckets = new Map<
    string,
    { inkHex: string; usesSharedUniforms: boolean; chunks: IndexedChunk[] }
  >();
  const texturedBuckets = new Map<
    string,
    {
      material: THREE.Material;
      chunks: IndexedChunk[];
      sourceMeshes: THREE.Mesh[];
      forceEmit: boolean;
      castShadow: boolean;
      receiveShadow: boolean;
    }
  >();
  const groupBuckets = new Map<
    string,
    {
      material: THREE.Material;
      chunks: IndexedChunk[];
      sourceMeshes: THREE.Mesh[];
      hasNormals: boolean;
      hasUvs: boolean;
      disableRaycast: boolean;
      castShadow: boolean;
      receiveShadow: boolean;
    }
  >();

  const toRemove = new Set<THREE.Mesh>();

  const captureUniforms = (mat: THREE.Material) => {
    if (!discoveredUniforms && mat.userData.sceneUniforms) {
      discoveredUniforms = mat.userData.sceneUniforms as SharedSceneUniformsHandle;
    }
  };

  const visit = (node: THREE.Object3D) => {
    if (node !== root && node.name && dynamicNames.has(node.name)) return;

    if (
      node instanceof THREE.Mesh &&
      !(node instanceof THREE.InstancedMesh) &&
      node.renderOrder === 0
    ) {
      const geo = node.geometry;
      if (geo && geo.getAttribute('position')) {
        const relMatrix = rootInv.clone().multiply(node.matrixWorld);
        if (relMatrix.determinant() > 1e-12) {
          const totalCount = geo.getIndex()
            ? geo.getIndex()!.count
            : geo.getAttribute('position').count;

          if (Array.isArray(node.material)) {
            const groups = geo.groups;
            if (groups.length > 0) {
              let allSupported = true;
              const stagedOpaque: IndexedChunk[] = [];
              const stagedTextured: Array<{
                key: string;
                mat: THREE.Material;
                chunk: IndexedChunk;
              }> = [];

              for (const g of groups) {
                const mat = node.material[g.materialIndex ?? 0];
                if (!mat) {
                  allSupported = false;
                  break;
                }
                captureUniforms(mat);
                const toonMeta = mat.userData.toonSpec as ToonMaterialMeta | undefined;
                if (toonMeta && isBatchableOpaqueToon(toonMeta)) {
                  const paletteRole = (mat.userData.paletteRole ?? toonMeta.paletteRole) as
                    | PaletteRole
                    | undefined;
                  const chunk = extractSlice(geo, relMatrix, g.start, g.count, {
                    needNormals: true,
                    toonMeta: {
                      hex: toonMeta.color,
                      preserveHalf: toonMeta.preserveMapBrightness * 0.5,
                      receiveSnow: toonMeta.receiveSnow ? 1 : 0,
                      paletteRole,
                    },
                  });
                  if (chunk) stagedOpaque.push(chunk);
                } else if (toonMeta && isBatchableTexturedToon(toonMeta)) {
                  const chunk = extractSlice(geo, relMatrix, g.start, g.count, {
                    needNormals: true,
                    needUvs: true,
                  });
                  if (!chunk) {
                    allSupported = false;
                    break;
                  }
                  const key = `${toonMeta.map!.uuid}|${toonMeta.color}|${toonMeta.preserveMapBrightness}|${toonMeta.receiveSnow}|${toonMeta.alphaTest}|${toonMeta.side}`;
                  stagedTextured.push({ key, mat, chunk });
                } else {
                  allSupported = false;
                  break;
                }
              }

              if (allSupported) {
                if (stagedOpaque.length > 0) {
                  opaqueToonCastShadow ||= node.castShadow;
                  opaqueToonReceiveShadow ||= node.receiveShadow;
                }
                for (const c of stagedOpaque) opaqueToonChunks.push(c);
                for (const st of stagedTextured) {
                  let bucket = texturedBuckets.get(st.key);
                  if (!bucket) {
                    bucket = {
                      material: st.mat,
                      chunks: [],
                      sourceMeshes: [],
                      forceEmit: true,
                      castShadow: false,
                      receiveShadow: false,
                    };
                    texturedBuckets.set(st.key, bucket);
                  }
                  bucket.forceEmit = true;
                  bucket.castShadow ||= node.castShadow;
                  bucket.receiveShadow ||= node.receiveShadow;
                  bucket.chunks.push(st.chunk);
                }
                toRemove.add(node);
              }
            }
          } else if (node.material) {
            const mat = node.material;
            captureUniforms(mat);
            const outlineMeta = mat.userData.outlineSpec as OutlineMaterialMeta | undefined;
            const toonMeta = mat.userData.toonSpec as ToonMaterialMeta | undefined;
            const batchGroup = mat.userData.batchGroup as string | undefined;

            if (node.userData.isOutline && outlineMeta) {
              const scale = outlineMeta.usesSharedUniforms
                ? outlineMeta.widthMultiplier
                : (outlineMeta.fixedWidth ?? 0.01);
              const chunk = extractSlice(geo, relMatrix, 0, totalCount, {
                outlineScale: scale,
              });
              if (chunk) {
                const mode = outlineMeta.usesSharedUniforms ? 'shared' : 'fixed';
                const key = `${mode}|${outlineMeta.inkHex}`;
                let bucket = outlineBuckets.get(key);
                if (!bucket) {
                  bucket = {
                    inkHex: outlineMeta.inkHex,
                    usesSharedUniforms: outlineMeta.usesSharedUniforms,
                    chunks: [],
                  };
                  outlineBuckets.set(key, bucket);
                }
                bucket.chunks.push(chunk);
                toRemove.add(node);
              }
            } else if (toonMeta && isBatchableOpaqueToon(toonMeta)) {
              const paletteRole = (mat.userData.paletteRole ?? toonMeta.paletteRole) as
                | PaletteRole
                | undefined;
              const chunk = extractSlice(geo, relMatrix, 0, totalCount, {
                needNormals: true,
                toonMeta: {
                  hex: toonMeta.color,
                  preserveHalf: toonMeta.preserveMapBrightness * 0.5,
                  receiveSnow: toonMeta.receiveSnow ? 1 : 0,
                  paletteRole,
                },
              });
              if (chunk) {
                opaqueToonChunks.push(chunk);
                opaqueToonCastShadow ||= node.castShadow;
                opaqueToonReceiveShadow ||= node.receiveShadow;
                toRemove.add(node);
              }
            } else if (toonMeta && isBatchableTexturedToon(toonMeta)) {
              const chunk = extractSlice(geo, relMatrix, 0, totalCount, {
                needNormals: true,
                needUvs: true,
              });
              if (chunk) {
                const key = `${toonMeta.map!.uuid}|${toonMeta.color}|${toonMeta.preserveMapBrightness}|${toonMeta.receiveSnow}|${toonMeta.alphaTest}|${toonMeta.side}`;
                let bucket = texturedBuckets.get(key);
                if (!bucket) {
                  bucket = {
                    material: mat,
                    chunks: [],
                    sourceMeshes: [],
                    forceEmit: false,
                    castShadow: false,
                    receiveShadow: false,
                  };
                  texturedBuckets.set(key, bucket);
                }
                bucket.castShadow ||= node.castShadow;
                bucket.receiveShadow ||= node.receiveShadow;
                bucket.chunks.push(chunk);
                bucket.sourceMeshes.push(node);
              }
            } else if (batchGroup || (!mat.transparent && mat.depthWrite)) {
              const hasNormals = Boolean(geo.getAttribute('normal'));
              const hasUvs = Boolean(geo.getAttribute('uv'));
              const key = batchGroup
                ? `group|${batchGroup}|${hasNormals ? 1 : 0}|${hasUvs ? 1 : 0}`
                : `shared|${mat.uuid}|${hasNormals ? 1 : 0}|${hasUvs ? 1 : 0}`;
              const chunk = extractSlice(geo, relMatrix, 0, totalCount, {
                needNormals: hasNormals,
                needUvs: hasUvs,
              });
              if (chunk) {
                let bucket = groupBuckets.get(key);
                if (!bucket) {
                  bucket = {
                    material: mat,
                    chunks: [],
                    sourceMeshes: [],
                    hasNormals,
                    hasUvs,
                    disableRaycast: node.raycast === NOOP_RAYCAST || batchGroup === 'contact_shadow',
                    castShadow: false,
                    receiveShadow: false,
                  };
                  groupBuckets.set(key, bucket);
                }
                bucket.castShadow ||= node.castShadow;
                bucket.receiveShadow ||= node.receiveShadow;
                bucket.chunks.push(chunk);
                bucket.sourceMeshes.push(node);
              }
            }
          }
        }
      }
    }

    for (const child of node.children) {
      visit(child);
    }
  };

  visit(root);

  for (const bucket of texturedBuckets.values()) {
    if (bucket.forceEmit || bucket.chunks.length >= 2) {
      for (const m of bucket.sourceMeshes) toRemove.add(m);
    }
  }
  for (const bucket of groupBuckets.values()) {
    if (bucket.chunks.length >= 2) {
      for (const m of bucket.sourceMeshes) toRemove.add(m);
    }
  }

  if (toRemove.size === 0) {
    return { drawCallCount: countLiveMeshes(root), disposedCount: 0 };
  }

  const candidateGeos = new Set<THREE.BufferGeometry>();
  const candidateMats = new Set<THREE.Material>();
  for (const m of toRemove) {
    if (m.geometry) candidateGeos.add(m.geometry);
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const mat of mats) {
      if (mat) candidateMats.add(mat);
    }
  }

  // Safely detach merged meshes while preserving any unmerged children inside placeholder Groups.
  const removePostOrder = (node: THREE.Object3D) => {
    const children = [...node.children];
    for (const ch of children) removePostOrder(ch);

    if (node instanceof THREE.Mesh && toRemove.has(node)) {
      const parent = node.parent;
      if (!parent) return;
      if (node.children.length === 0) {
        parent.remove(node);
      } else {
        const placeholder = new THREE.Group();
        placeholder.name = node.name;
        placeholder.position.copy(node.position);
        placeholder.quaternion.copy(node.quaternion);
        placeholder.scale.copy(node.scale);
        while (node.children.length > 0) {
          placeholder.add(node.children[0]);
        }
        parent.remove(node);
        parent.add(placeholder);
      }
    }
  };
  removePostOrder(root);

  const sharedUniforms = discoveredUniforms ?? createSharedSceneUniforms();

  if (opaqueToonChunks.length > 0) {
    const geo = mergeChunks(opaqueToonChunks, {
      hasNormals: true,
      hasColors: true,
      hasToonMeta: true,
      hasPaletteRoles: true,
    });
    const mat = createVertexColoredToonMaterial(sharedUniforms);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'batched_opaque_toon';
    mesh.castShadow = opaqueToonCastShadow;
    mesh.receiveShadow = opaqueToonReceiveShadow;
    if (options.disableRaycast) mesh.raycast = NOOP_RAYCAST;
    root.add(mesh);
  }

  for (const bucket of outlineBuckets.values()) {
    if (bucket.chunks.length === 0) continue;
    const geo = mergeChunks(bucket.chunks, { hasSmoothNormals: true });
    const mat = bucket.usesSharedUniforms
      ? createSharedOutlineMaterial(bucket.inkHex, sharedUniforms, 1.0)
      : createInvertedHullOutlineMaterial(bucket.inkHex, 1.0);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'batched_outline';
    mesh.userData.isOutline = true;
    mesh.raycast = NOOP_RAYCAST;
    root.add(mesh);
  }

  for (const bucket of texturedBuckets.values()) {
    if (!bucket.forceEmit && bucket.chunks.length < 2) continue;
    const geo = mergeChunks(bucket.chunks, { hasNormals: true, hasUvs: true });
    const mesh = new THREE.Mesh(geo, bucket.material);
    mesh.name = 'batched_textured_toon';
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    if (options.disableRaycast) mesh.raycast = NOOP_RAYCAST;
    root.add(mesh);
  }

  for (const [key, bucket] of groupBuckets.entries()) {
    if (bucket.chunks.length < 2) continue;
    const geo = mergeChunks(bucket.chunks, {
      hasNormals: bucket.hasNormals,
      hasUvs: bucket.hasUvs,
    });
    const mesh = new THREE.Mesh(geo, bucket.material);
    mesh.name = `batched_${key.split('|')[1] ?? 'group'}`;
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    if (options.disableRaycast || bucket.disableRaycast) mesh.raycast = NOOP_RAYCAST;
    root.add(mesh);
  }

  // Dispose only geometries & materials no longer referenced anywhere in `root`.
  const liveGeos = new Set<THREE.BufferGeometry>();
  const liveMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry) liveGeos.add(obj.geometry);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat) liveMats.add(mat);
      }
    }
  });

  let disposedCount = 0;
  for (const g of candidateGeos) {
    if (!liveGeos.has(g)) {
      g.dispose();
      disposedCount += 1;
    }
  }
  for (const m of candidateMats) {
    if (!liveMats.has(m)) {
      m.dispose();
      disposedCount += 1;
    }
  }

  return {
    drawCallCount: countLiveMeshes(root),
    disposedCount,
  };
}

/**
 * Computes tight bounding boxes of target subtrees in `root`'s local coordinate frame
 * before static geometry batching merges their meshes.
 */
export function captureLocalTargetBoxes(
  root: THREE.Object3D,
  targets: THREE.Object3D[],
): THREE.Box3[] {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4();
  if (Math.abs(root.matrixWorld.determinant()) > 1e-12) {
    rootInv.copy(root.matrixWorld).invert();
  }
  const boxes: THREE.Box3[] = [];
  const tempPos = new THREE.Vector3();

  for (const target of targets) {
    const box = new THREE.Box3();
    target.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj.userData.isOutline) return;
      const geo = obj.geometry;
      if (!geo) return;
      if (!geo.boundingBox) geo.computeBoundingBox();
      const bb = geo.boundingBox;
      if (!bb || bb.isEmpty()) return;
      const rel = rootInv.clone().multiply(obj.matrixWorld);
      const min = bb.min;
      const max = bb.max;
      for (let ix = 0; ix < 2; ix++) {
        for (let iy = 0; iy < 2; iy++) {
          for (let iz = 0; iz < 2; iz++) {
            tempPos
              .set(ix ? max.x : min.x, iy ? max.y : min.y, iz ? max.z : min.z)
              .applyMatrix4(rel);
            box.expandByPoint(tempPos);
          }
        }
      }
    });
    if (!box.isEmpty()) boxes.push(box);
  }
  return boxes;
}
