import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { CURRENT_SCHEMA_VERSION, PLINTH_SIZE, type TinySceneSpec } from '@tinyverse/schema';
import {
  createAssetResolver,
  normalizeTextureImage,
  type CanvasLike,
  type ImageLike,
} from '../src/assets/resolver';
import { buildContainer } from '../src/geometry/containers';
import { extractGlbSlots } from '../src/geometry/glbSlots';
import { attachOutline } from '../src/geometry/outline';
import { computeSmoothNormals } from '../src/geometry/smoothNormals';
import { bakeStaticSubtree } from '../src/geometry/staticBatcher';
import {
  createInvertedHullOutlineMaterial,
  createManagedMaterial,
  createSharedSceneUniforms,
} from '../src/materials/index';

function createMockCanvasFactory() {
  const calls: Array<{
    width: number;
    height: number;
    cleared: boolean;
    drawn: Array<{ image: unknown; dx: number; dy: number; dw: number; dh: number }>;
  }> = [];

  const createCanvas = (width: number, height: number): CanvasLike => {
    const record = {
      width,
      height,
      cleared: false,
      drawn: [] as Array<{ image: unknown; dx: number; dy: number; dw: number; dh: number }>,
    };
    calls.push(record);
    return {
      width,
      height,
      getContext(type: '2d') {
        if (type !== '2d') return null;
        return {
          clearRect(x: number, y: number, w: number, h: number) {
            if (x === 0 && y === 0 && w === record.width && h === record.height) {
              record.cleared = true;
            }
          },
          drawImage(image: unknown, dx: number, dy: number, dw: number, dh: number) {
            record.drawn.push({ image, dx, dy, dw, dh });
          },
        };
      },
    };
  };

  return { createCanvas, calls };
}

function assertValidGeometry(geo: THREE.BufferGeometry, label: string): void {
  const pos = geo.getAttribute('position');
  expect(pos, `${label} missing position`).toBeDefined();
  expect(pos.count, `${label} empty position`).toBeGreaterThan(0);
  for (let i = 0; i < pos.count; i++) {
    expect(Number.isFinite(pos.getX(i)), `${label} pos.x[${i}]`).toBe(true);
    expect(Number.isFinite(pos.getY(i)), `${label} pos.y[${i}]`).toBe(true);
    expect(Number.isFinite(pos.getZ(i)), `${label} pos.z[${i}]`).toBe(true);
  }

  const norm = geo.getAttribute('normal');
  expect(norm, `${label} missing normal`).toBeDefined();
  expect(norm.count, `${label} normal count mismatch`).toBe(pos.count);
  for (let i = 0; i < norm.count; i++) {
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    expect(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz), `${label} normal[${i}] finite`).toBe(true);
    expect(Math.hypot(nx, ny, nz), `${label} normal[${i}] unit length`).toBeCloseTo(1, 2);
  }

  const uv = geo.getAttribute('uv');
  expect(uv, `${label} missing uv`).toBeDefined();
  expect(uv.count, `${label} uv count mismatch`).toBe(pos.count);
  for (let i = 0; i < uv.count; i++) {
    expect(Number.isFinite(uv.getX(i)), `${label} uv.x[${i}]`).toBe(true);
    expect(Number.isFinite(uv.getY(i)), `${label} uv.y[${i}]`).toBe(true);
  }
}

function countMeshes(root: THREE.Object3D): number {
  let count = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) count += 1;
  });
  return count;
}

function exactBoundsAndTriangles(root: THREE.Object3D): { box: THREE.Box3; triangles: number } {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  let triangles = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const pos = obj.geometry.getAttribute('position');
    if (!pos) return;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      box.expandByPoint(v);
    }
    const idx = obj.geometry.getIndex();
    triangles += Math.floor((idx ? idx.count : pos.count) / 3);
  });
  return { box, triangles };
}

function makeBaseSpec(container: TinySceneSpec['container']): TinySceneSpec {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'core-test-spec',
    kit: container.shape === 'rounded_box' ? 'box' : 'drink',
    style: 'toon',
    container,
    surfaces: {},
    attachments: [],
    topper: { type: 'flat_lid', color: '#F5EFE6', accessories: [] },
    plinth: { style: 'stone_tile', size: PLINTH_SIZE },
    palette: {
      primary: '#F2EAE0',
      secondary: '#D9C8B4',
      accent: '#4DA3D9',
      awning: ['#FFFFFF', '#4DA3D9'],
      ink: '#1F1A17',
    },
    environment: { mood: 'day' },
  };
}

describe('normalizeTextureImage', () => {
  it('always rasterizes opaque source images onto a 2D RGBA canvas', () => {
    const { createCanvas, calls } = createMockCanvasFactory();
    const opaqueIndexedPng: ImageLike = {
      tagName: 'IMG',
      width: 32,
      height: 16,
      naturalWidth: 128,
      naturalHeight: 64,
    };

    const result = normalizeTextureImage(opaqueIndexedPng, createCanvas);
    expect(result).not.toBe(opaqueIndexedPng);
    expect(result.width).toBe(128);
    expect(result.height).toBe(64);
    expect(calls).toHaveLength(1);
    expect(calls[0].cleared).toBe(true);
    expect(calls[0].drawn).toEqual([
      { image: opaqueIndexedPng, dx: 0, dy: 0, dw: 128, dh: 64 },
    ]);
  });

  it('returns existing canvas instances untouched', () => {
    const { createCanvas, calls } = createMockCanvasFactory();
    const existingCanvas = createCanvas(64, 64);
    const beforeCalls = calls.length;

    const result = normalizeTextureImage(existingCanvas as unknown as ImageLike, createCanvas);
    expect(result).toBe(existingCanvas);
    expect(calls).toHaveLength(beforeCalls);
  });
});

describe('createAssetResolver', () => {
  it('deduplicates concurrent loads, supports kit:// protocol, enforces ref-counted LRU eviction, and disposes on disposeAll', async () => {
    const { createCanvas } = createMockCanvasFactory();
    const createdTextures: Array<{ uri: string; tex: THREE.Texture; disposeSpy: ReturnType<typeof vi.spyOn> }> = [];
    const protocolHits = new Map<string, number>();

    const makeTrackedTexture = (uri: string): THREE.Texture => {
      const tex = new THREE.Texture();
      tex.name = uri;
      const disposeSpy = vi.spyOn(tex, 'dispose');
      createdTextures.push({ uri, tex, disposeSpy });
      return tex;
    };

    const resolver = createAssetResolver({
      maxCacheEntries: 2,
      createCanvas,
      protocols: {
        kit: async (uri) => {
          protocolHits.set(uri, (protocolHits.get(uri) ?? 0) + 1);
          await new Promise((resolve) => setTimeout(resolve, 10));
          return makeTrackedTexture(uri);
        },
      },
    });

    // 1. Concurrent deduplication
    const [a1, a2] = await Promise.all([
      resolver.loadTexture('kit://drink/a.png'),
      resolver.loadTexture('kit://drink/a.png'),
    ]);
    expect(a1).toBeTruthy();
    expect(a1).toBe(a2);
    expect(protocolHits.get('kit://drink/a.png')).toBe(1);

    // 2. Release once -> still pinned by second ref (refCount === 1)
    resolver.releaseTexture('kit://drink/a.png');
    expect(resolver.getStats().activeRefs).toBe(1);

    // 3. Load B (cache: [A(ref=1), B(ref=1)]) and release B -> B is unreferenced
    const b = await resolver.loadTexture('kit://drink/b.png');
    expect(b).toBeTruthy();
    resolver.releaseTexture('kit://drink/b.png');

    // 4. Load C -> must skip pinned A and evict unreferenced B
    const c = await resolver.loadTexture('kit://drink/c.png');
    expect(c).toBeTruthy();
    const texA = createdTextures.find((t) => t.uri === 'kit://drink/a.png')!;
    const texB = createdTextures.find((t) => t.uri === 'kit://drink/b.png')!;
    const texC = createdTextures.find((t) => t.uri === 'kit://drink/c.png')!;
    expect(texA.disposeSpy).not.toHaveBeenCalled();
    expect(texB.disposeSpy).toHaveBeenCalledTimes(1);
    expect(resolver.getStats().evictions).toBe(1);

    // 5. Release A & C, touch A so C becomes LRU, then register custom protocol & load D -> evicts C
    resolver.releaseTexture('kit://drink/a.png');
    resolver.releaseTexture('kit://drink/c.png');
    const aAgain = await resolver.loadTexture('kit://drink/a.png');
    expect(aAgain).toBe(texA.tex);
    resolver.releaseTexture('kit://drink/a.png');

    resolver.registerProtocol('mem', async () => ({
      width: 8,
      height: 8,
    }));
    const d = await resolver.loadTexture('mem://wrap.png');
    expect(d).toBeTruthy();
    expect(texC.disposeSpy).toHaveBeenCalledTimes(1);
    expect(texA.disposeSpy).not.toHaveBeenCalled();

    // 6. disposeAll releases all remaining cached textures
    const dDisposeSpy = vi.spyOn(d!, 'dispose');
    resolver.disposeAll();
    expect(texA.disposeSpy).toHaveBeenCalledTimes(1);
    expect(dDisposeSpy).toHaveBeenCalledTimes(1);
    expect(resolver.getStats().cachedEntries).toBe(0);
    expect(resolver.getStats().activeRefs).toBe(0);
  });

  it('disposes stale async loads that resolve after disposeAll without leaking or caching them', async () => {
    let resolveLoad!: (tex: THREE.Texture) => void;
    const lateTex = new THREE.Texture();
    const lateDisposeSpy = vi.spyOn(lateTex, 'dispose');

    const resolver = createAssetResolver({
      protocols: {
        kit: () =>
          new Promise<THREE.Texture>((resolve) => {
            resolveLoad = resolve;
          }),
      },
    });

    const pending = resolver.loadTexture('kit://slow/wrap.png');
    resolver.disposeAll();

    resolveLoad(lateTex);
    const settled = await pending;
    expect(settled).toBeNull();
    expect(lateDisposeSpy).toHaveBeenCalledTimes(1);
    expect(resolver.getStats().cachedEntries).toBe(0);
  });
});

describe('materials facade and buildContainer', () => {
  it('builds valid frustum container (opaque & translucent) strictly inside PLINTH_SIZE', () => {
    const uniforms = createSharedSceneUniforms();
    uniforms.setLightDirection(0.4, 0.9, 0.2);
    uniforms.setLightColor('#FFF8EE');
    uniforms.setShadowTint('#BFAEA0');
    uniforms.setOutlineWidth(0.012);
    uniforms.setSnowAmount(0.25);
    const outlineMat = createInvertedHullOutlineMaterial('#1F1A17', 0.012);

    const spec = makeBaseSpec({
      shape: 'frustum',
      topRadius: 0.22,
      bottomRadius: 0.16,
      height: 0.42,
      translucent: true,
      liquidColor: '#9ED678',
    });

    const { group, metrics } = buildContainer(spec, {}, { uniforms, outlineMat });
    expect(metrics.topY).toBeCloseTo(0.42, 4);
    expect(group.getObjectByName('container_liquid')).toBeDefined();
    const cup = group.getObjectByName('container_cup') as THREE.Mesh;
    expect(cup).toBeDefined();
    assertValidGeometry(cup.geometry, 'frustum cup');

    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    expect(box.min.y).toBeCloseTo(0, 2);
    expect(box.max.y).toBeCloseTo(0.42, 1);
    expect(box.min.x).toBeGreaterThan(-PLINTH_SIZE * 0.5);
    expect(box.max.x).toBeLessThan(PLINTH_SIZE * 0.5);
    expect(box.min.z).toBeGreaterThan(-PLINTH_SIZE * 0.5);
    expect(box.max.z).toBeLessThan(PLINTH_SIZE * 0.5);
  });

  it('builds true beveled rounded_box with clean non-NaN UVs/normals and exact bounds inside PLINTH_SIZE', () => {
    const uniforms = createSharedSceneUniforms();
    const outlineMat = createInvertedHullOutlineMaterial('#1F1A17', 0.01);
    const dims = { width: 0.36, depth: 0.28, height: 0.34, bevelRadius: 0.025 };

    const spec = makeBaseSpec({
      shape: 'rounded_box',
      ...dims,
      lidStyle: 'flat',
      windowFront: false,
    });

    const { group, metrics } = buildContainer(spec, {}, { uniforms, outlineMat });
    expect(metrics.topY).toBeCloseTo(dims.height, 4);
    expect(metrics.height).toBeCloseTo(dims.height, 4);

    const boxMesh = group.getObjectByName('container_box') as THREE.Mesh;
    expect(boxMesh).toBeDefined();
    assertValidGeometry(boxMesh.geometry, 'rounded_box');

    // True beveled rounded prism has significantly more vertices than a plain 24-vertex BoxGeometry
    const pos = boxMesh.geometry.getAttribute('position');
    expect(pos.count).toBeGreaterThan(200);

    boxMesh.updateMatrixWorld(true);
    const meshBox = new THREE.Box3().setFromObject(boxMesh);
    expect(meshBox.max.x - meshBox.min.x).toBeCloseTo(dims.width, 3);
    expect(meshBox.max.z - meshBox.min.z).toBeCloseTo(dims.depth, 3);
    expect(meshBox.max.y - meshBox.min.y).toBeCloseTo(dims.height, 3);
    expect(meshBox.min.y).toBeCloseTo(0, 3);
    expect(meshBox.max.y).toBeCloseTo(dims.height, 3);

    // Confirm corners are genuinely beveled/rounded (no vertex sits right at the sharp corner)
    let minCornerDist = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const dx = Math.abs(pos.getX(i)) - dims.width * 0.5;
      const dz = Math.abs(pos.getZ(i)) - dims.depth * 0.5;
      minCornerDist = Math.min(minCornerDist, Math.hypot(dx, dz));
    }
    expect(minCornerDist).toBeGreaterThan(dims.bevelRadius * 0.15);

    // Verify no side-wall or bevel triangle spans backward across the UV seam (|du| <= 0.5),
    // and that upper bevel shoulder triangles (group 1 / sideMat) keep continuous perimeter wrap
    // UVs (v = y / height, continuous u) instead of falling back to planar top-down cap UVs.
    const uv = boxMesh.geometry.getAttribute('uv');
    const norm = boxMesh.geometry.getAttribute('normal');
    const isInGroup = (vertexIdx: number, matIndex: number): boolean =>
      boxMesh.geometry.groups.some(
        (g) => g.materialIndex === matIndex && vertexIdx >= g.start && vertexIdx < g.start + g.count,
      );

    let frontLeftU = 1;
    let frontRightU = 0;
    let upperBevelShoulderTris = 0;
    let flatTopCapTris = 0;
    let bevelFrontLeftU = 1;
    let bevelFrontRightU = 0;
    for (let i = 0; i + 2 < pos.count; i += 3) {
      const avgNy = (norm.getY(i) + norm.getY(i + 1) + norm.getY(i + 2)) / 3;
      const onSideGroup = isInGroup(i, 1);
      const onCapGroup = isInGroup(i, 0);

      if (onSideGroup) {
        const u0 = uv.getX(i);
        const u1 = uv.getX(i + 1);
        const u2 = uv.getX(i + 2);
        const span = Math.max(u0, u1, u2) - Math.min(u0, u1, u2);
        expect(span).toBeLessThanOrEqual(0.5);

        const avgY = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
        if (avgNy > 0.86 && avgY > dims.height - dims.bevelRadius * 0.5) {
          upperBevelShoulderTris += 1;
          for (let k = 0; k < 3; k++) {
            const idx = i + k;
            const expectedV = Math.min(1, Math.max(0, pos.getY(idx) / dims.height));
            expect(uv.getY(idx), `upper bevel v[${idx}]`).toBeCloseTo(expectedV, 4);
            if (pos.getZ(idx) > dims.depth * 0.35 && pos.getX(idx) < -dims.width * 0.15) {
              bevelFrontLeftU = Math.min(bevelFrontLeftU, uv.getX(idx));
            }
            if (pos.getZ(idx) > dims.depth * 0.35 && pos.getX(idx) > dims.width * 0.15) {
              bevelFrontRightU = Math.max(bevelFrontRightU, uv.getX(idx));
            }
          }
        }
      }

      if (onCapGroup && avgNy > 0.99) {
        flatTopCapTris += 1;
        for (let k = 0; k < 3; k++) {
          const idx = i + k;
          const expectedU = (pos.getX(idx) + dims.width * 0.5) / dims.width;
          const expectedV = 1 - (pos.getZ(idx) + dims.depth * 0.5) / dims.depth;
          expect(uv.getX(idx), `cap u[${idx}]`).toBeCloseTo(expectedU, 4);
          expect(uv.getY(idx), `cap v[${idx}]`).toBeCloseTo(expectedV, 4);
        }
      }

      for (let k = 0; k < 3; k++) {
        const idx = i + k;
        if (pos.getZ(idx) > dims.depth * 0.48 && Math.abs(norm.getZ(idx)) > 0.8) {
          if (pos.getX(idx) < -dims.width * 0.2) frontLeftU = Math.min(frontLeftU, uv.getX(idx));
          if (pos.getX(idx) > dims.width * 0.2) frontRightU = Math.max(frontRightU, uv.getX(idx));
        }
      }
    }
    expect(frontRightU).toBeGreaterThan(frontLeftU);
    expect(upperBevelShoulderTris).toBeGreaterThan(0);
    expect(flatTopCapTris).toBeGreaterThan(0);
    expect(bevelFrontRightU).toBeGreaterThan(bevelFrontLeftU);

    // Verify container_lid_crease matches the rounded outer contour (no sharp corner tabs)
    const assertCreaseFlushWithRoundedSilhouette = (
      containerGroup: THREE.Group,
      d: { width: number; depth: number; height: number; bevelRadius: number },
      label: string,
    ) => {
      const innerW = d.width - 2 * d.bevelRadius;
      const innerD = d.depth - 2 * d.bevelRadius;
      const innerCornerR = Math.min(d.bevelRadius * 0.85, innerW * 0.24, innerD * 0.24);
      const outerCornerR = innerCornerR + d.bevelRadius;
      const creaseHalfW = d.width * 0.5 + 0.001;
      const creaseHalfD = d.depth * 0.5 + 0.001;
      const creaseCornerR = outerCornerR + 0.001;

      const crease = containerGroup.getObjectByName('container_lid_crease') as THREE.Mesh;
      expect(crease, `${label} missing container_lid_crease`).toBeDefined();
      assertValidGeometry(crease.geometry, `${label} container_lid_crease`);
      const cPos = crease.geometry.getAttribute('position');
      let cornerArcVerts = 0;
      for (let i = 0; i < cPos.count; i++) {
        const ax = Math.abs(cPos.getX(i));
        const az = Math.abs(cPos.getZ(i));
        expect(ax, `${label} crease x[${i}]`).toBeLessThanOrEqual(creaseHalfW + 1e-4);
        expect(az, `${label} crease z[${i}]`).toBeLessThanOrEqual(creaseHalfD + 1e-4);
        const qx = ax - (creaseHalfW - creaseCornerR);
        const qz = az - (creaseHalfD - creaseCornerR);
        if (qx > 0 && qz > 0) {
          const dist = Math.hypot(qx, qz);
          expect(dist, `${label} crease corner[${i}] protrudes`).toBeLessThanOrEqual(
            creaseCornerR + 1e-4,
          );
          if (qx > 1e-3 && qz > 1e-3 && Math.abs(dist - creaseCornerR) < 1e-3) {
            cornerArcVerts += 1;
          }
        }
      }
      expect(cornerArcVerts, `${label} crease should trace rounded corners`).toBeGreaterThan(0);
    };

    assertCreaseFlushWithRoundedSilhouette(group, dims, 'flat');

    // Larger valid bevel radii where outerCornerR exceeds 0.24 * min(width, depth)
    for (const largeDims of [
      { width: 0.4, depth: 0.4, height: 0.4, bevelRadius: 0.06 },
      { width: 0.28, depth: 0.28, height: 0.34, bevelRadius: 0.056 },
    ]) {
      const largeSpec = makeBaseSpec({
        shape: 'rounded_box',
        ...largeDims,
        lidStyle: 'flat',
        windowFront: false,
      });
      const built = buildContainer(largeSpec, {}, { uniforms, outlineMat });
      assertCreaseFlushWithRoundedSilhouette(
        built.group,
        largeDims,
        `large-bevel-${largeDims.bevelRadius}`,
      );
    }

    // Optional lidStyle variants & windowFront remain strictly inside PLINTH_SIZE
    for (const lidStyle of ['tuck_flap', 'ribbon'] as const) {
      const variantSpec = makeBaseSpec({
        shape: 'rounded_box',
        ...dims,
        lidStyle,
        windowFront: true,
      });
      const built = buildContainer(variantSpec, {}, { uniforms, outlineMat });
      assertCreaseFlushWithRoundedSilhouette(built.group, dims, lidStyle);
      built.group.updateMatrixWorld(true);
      const vBox = new THREE.Box3().setFromObject(built.group);
      expect(vBox.min.x).toBeGreaterThan(-PLINTH_SIZE * 0.5);
      expect(vBox.max.x).toBeLessThan(PLINTH_SIZE * 0.5);
      expect(vBox.min.z).toBeGreaterThan(-PLINTH_SIZE * 0.5);
      expect(vBox.max.z).toBeLessThan(PLINTH_SIZE * 0.5);
      expect(built.group.getObjectByName('container_window_front')).toBeDefined();
    }
  });
});

describe('extractGlbSlots', () => {
  it('discovers nested slot_* transforms in root local space and uv_* target meshes', () => {
    const root = new THREE.Group();
    root.position.set(2, 1, -3);

    const anchorParent = new THREE.Group();
    anchorParent.position.set(0.2, 0.4, 0.1);
    root.add(anchorParent);

    const slotLid = new THREE.Object3D();
    slotLid.name = 'slot_lid_edge';
    slotLid.position.set(0.05, 0.1, -0.02);
    slotLid.rotation.y = Math.PI / 4;
    anchorParent.add(slotLid);

    const slotIgnored = new THREE.Object3D();
    slotIgnored.name = 'slot_';
    root.add(slotIgnored);

    const uvWrap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.1, 0.2, 8),
      new THREE.MeshBasicMaterial(),
    );
    uvWrap.name = 'uv_wrap';
    root.add(uvWrap);

    const uvTop = new THREE.Mesh(
      new THREE.CircleGeometry(0.1, 8),
      new THREE.MeshBasicMaterial(),
    );
    uvTop.name = 'uv_lid_top';
    anchorParent.add(uvTop);

    const outlineChild = new THREE.Mesh(uvWrap.geometry, new THREE.MeshBasicMaterial());
    outlineChild.name = 'uv_wrap_outline';
    outlineChild.userData.isOutline = true;
    uvWrap.add(outlineChild);

    const { slots, uvTargets } = extractGlbSlots(root);
    expect(Object.keys(slots)).toEqual(['lid_edge']);
    expect(Object.keys(uvTargets).sort()).toEqual(['lid_top', 'wrap']);
    expect(uvTargets.wrap).toBe(uvWrap);
    expect(uvTargets.lid_top).toBe(uvTop);

    const pos = new THREE.Vector3().setFromMatrixPosition(slots.lid_edge);
    expect(pos.x).toBeCloseTo(0.25, 5);
    expect(pos.y).toBeCloseTo(0.5, 5);
    expect(pos.z).toBeCloseTo(0.08, 5);
  });
});

describe('bakeStaticSubtree', () => {
  it('merges 220 procedural meshes down to <= 15 draw calls while keeping dynamic subtrees unbaked', () => {
    const uniforms = createSharedSceneUniforms();
    const outlineMat = createInvertedHullOutlineMaterial('#1F1A17', 0.01);

    const root = new THREE.Group();
    const colors = ['#F2EAE0', '#D9C8B4', '#4DA3D9', '#E07A5F', '#81B29A'];
    const sharedBoxGeo = new THREE.BoxGeometry(0.05, 0.05, 0.05);
    computeSmoothNormals(sharedBoxGeo);

    // 220 procedural static meshes (mix of toon + outlines)
    for (let i = 0; i < 220; i++) {
      const mat = createManagedMaterial({
        kind: 'toon',
        color: colors[i % colors.length],
        uniforms,
      });
      const mesh = new THREE.Mesh(sharedBoxGeo.clone(), mat);
      mesh.name = `prop_${i}`;
      mesh.position.set((i % 15) * 0.06 - 0.42, Math.floor(i / 15) * 0.06, -0.3);
      if (i % 2 === 0) attachOutline(mesh, outlineMat);
      root.add(mesh);
    }

    // Named dynamic subtrees that MUST remain unbaked
    const containerGroup = new THREE.Group();
    containerGroup.name = 'container';
    const containerMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.14, 0.36, 16),
      createManagedMaterial({ kind: 'toon', color: '#FFFFFF', uniforms }),
    );
    containerMesh.name = 'container_cup';
    containerGroup.add(containerMesh);
    root.add(containerGroup);

    const signboardGroup = new THREE.Group();
    signboardGroup.name = 'signboard_target';
    const signMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.2, 0.1),
      createManagedMaterial({ kind: 'toon', color: '#FFFDF8', uniforms }),
    );
    signMesh.name = 'signboard_face';
    signboardGroup.add(signMesh);
    root.add(signboardGroup);

    const attachmentsGroup = new THREE.Group();
    attachmentsGroup.name = 'attachments';
    const attachmentMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.06, 0.06),
      createManagedMaterial({ kind: 'toon', color: '#F5C443', uniforms }),
    );
    attachmentMesh.name = 'mascot_0';
    attachmentsGroup.add(attachmentMesh);
    root.add(attachmentsGroup);

    const beforeMeshes = countMeshes(root);
    const before = exactBoundsAndTriangles(root);
    expect(beforeMeshes).toBeGreaterThan(220);

    const result = bakeStaticSubtree(
      root,
      new Set(['container', 'signboard_target', 'attachments']),
    );

    const afterMeshes = countMeshes(root);
    const after = exactBoundsAndTriangles(root);

    expect(result.drawCallCount).toBe(afterMeshes);
    expect(result.drawCallCount).toBeLessThanOrEqual(15);
    expect(result.disposedCount).toBeGreaterThan(0);
    expect(after.triangles).toBe(before.triangles);
    expect(after.box.min.distanceTo(before.box.min)).toBeLessThan(1e-5);
    expect(after.box.max.distanceTo(before.box.max)).toBeLessThan(1e-5);

    // Dynamic subtrees stay intact and unbaked
    expect(root.getObjectByName('container')?.getObjectByName('container_cup')).toBe(containerMesh);
    expect(root.getObjectByName('signboard_target')?.getObjectByName('signboard_face')).toBe(signMesh);
    expect(root.getObjectByName('attachments')?.getObjectByName('mascot_0')).toBe(attachmentMesh);
  });

  it('also merges plain shared-material static meshes when no toon metadata is attached', () => {
    const root = new THREE.Group();
    const sharedMat = new THREE.MeshBasicMaterial({ color: '#88AAFF' });
    for (let i = 0; i < 220; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.02), sharedMat);
      m.position.set(i * 0.002, 0, 0);
      root.add(m);
    }

    const res = bakeStaticSubtree(root, new Set());
    expect(res.drawCallCount).toBe(1);
    expect(res.disposedCount).toBeGreaterThanOrEqual(220);
  });

  it('preserves castShadow and receiveShadow flags on merged opaque toon, textured toon, and batchGroup meshes', () => {
    const uniforms = createSharedSceneUniforms();
    const outlineMat = createInvertedHullOutlineMaterial('#1F1A17', 0.01);
    const root = new THREE.Group();

    const makeBox = () => {
      const g = new THREE.BoxGeometry(0.04, 0.04, 0.04);
      computeSmoothNormals(g);
      return g;
    };

    // Opaque toon bucket: OR'd across sources
    const t1 = new THREE.Mesh(makeBox(), createManagedMaterial({ kind: 'toon', color: '#F2EAE0', uniforms }));
    t1.castShadow = true;
    t1.receiveShadow = false;
    attachOutline(t1, outlineMat);
    const outlineChild = t1.children[0] as THREE.Mesh;
    outlineChild.castShadow = true;
    outlineChild.receiveShadow = true;
    const t2 = new THREE.Mesh(makeBox(), createManagedMaterial({ kind: 'toon', color: '#D9C8B4', uniforms }));
    t2.castShadow = false;
    t2.receiveShadow = true;
    root.add(t1, t2);

    // Textured toon bucket
    const sharedTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    const texMat = createManagedMaterial({ kind: 'toon', color: '#FFFFFF', map: sharedTex, uniforms });
    const x1 = new THREE.Mesh(makeBox(), texMat);
    x1.castShadow = true;
    x1.receiveShadow = false;
    const x2 = new THREE.Mesh(makeBox(), texMat);
    x2.castShadow = false;
    x2.receiveShadow = false;
    root.add(x1, x2);

    // batchGroup (PBR studio piping) bucket
    const pbrMat = createManagedMaterial({
      kind: 'standard',
      color: '#FFF8EE',
      uniforms,
      batchGroup: 'piping',
    });
    const p1 = new THREE.Mesh(makeBox(), pbrMat);
    p1.castShadow = true;
    p1.receiveShadow = true;
    const p2 = new THREE.Mesh(makeBox(), pbrMat);
    p2.castShadow = false;
    p2.receiveShadow = false;
    root.add(p1, p2);

    bakeStaticSubtree(root, new Set(), { uniforms });

    const opaqueMesh = root.getObjectByName('batched_opaque_toon') as THREE.Mesh;
    const texturedMesh = root.getObjectByName('batched_textured_toon') as THREE.Mesh;
    const pipingMesh = root.getObjectByName('batched_piping') as THREE.Mesh;
    const outlineMesh = root.getObjectByName('batched_outline') as THREE.Mesh;

    expect(opaqueMesh.castShadow).toBe(true);
    expect(opaqueMesh.receiveShadow).toBe(true);
    expect(texturedMesh.castShadow).toBe(true);
    expect(texturedMesh.receiveShadow).toBe(false);
    expect(pipingMesh.castShadow).toBe(true);
    expect(pipingMesh.receiveShadow).toBe(true);
    expect(outlineMesh.castShadow).toBe(false);
    expect(outlineMesh.receiveShadow).toBe(false);

    // Negative control: sources with neither flag stay false
    const cleanRoot = new THREE.Group();
    cleanRoot.add(
      new THREE.Mesh(makeBox(), createManagedMaterial({ kind: 'toon', color: '#AAAAAA', uniforms })),
      new THREE.Mesh(makeBox(), createManagedMaterial({ kind: 'toon', color: '#BBBBBB', uniforms })),
    );
    bakeStaticSubtree(cleanRoot, new Set(), { uniforms });
    const cleanMerged = cleanRoot.getObjectByName('batched_opaque_toon') as THREE.Mesh;
    expect(cleanMerged.castShadow).toBe(false);
    expect(cleanMerged.receiveShadow).toBe(false);
  });
});
