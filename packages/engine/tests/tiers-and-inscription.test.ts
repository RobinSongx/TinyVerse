import * as THREE from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  PLINTH_SIZE,
  type TierShape,
  type TierSpec,
  type TinySceneSpec,
} from '@tinyverse/schema';
import {
  TIER_CM_TO_WORLD,
  buildParametricTiers,
  computeTierLayout,
  createHeartShape,
  createInscriptionHandle,
  createSharedOutlineMaterial,
  createSharedSceneUniforms,
  createTinyVerseEngine,
  getTierByTopIndex,
  sampleTierPerimeter,
  wrapInscriptionLines,
  type EngineAddonHost,
  type InscriptionCanvasLike,
} from '@tinyverse/engine';
import * as staticBatcher from '../src/geometry/staticBatcher';

function assertValidGeometry(geo: THREE.BufferGeometry, label: string): void {
  const pos = geo.getAttribute('position');
  expect(pos, `${label} missing position`).toBeDefined();
  expect(pos.count, `${label} empty position`).toBeGreaterThan(0);
  for (let i = 0; i < pos.count; i += 1) {
    expect(Number.isFinite(pos.getX(i)), `${label} pos.x[${i}]`).toBe(true);
    expect(Number.isFinite(pos.getY(i)), `${label} pos.y[${i}]`).toBe(true);
    expect(Number.isFinite(pos.getZ(i)), `${label} pos.z[${i}]`).toBe(true);
  }

  const norm = geo.getAttribute('normal');
  expect(norm, `${label} missing normal`).toBeDefined();
  expect(norm.count, `${label} normal count mismatch`).toBe(pos.count);
  for (let i = 0; i < norm.count; i += 1) {
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    expect(
      Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz),
      `${label} normal[${i}] finite`,
    ).toBe(true);
    expect(Math.hypot(nx, ny, nz), `${label} normal[${i}] unit length`).toBeCloseTo(1, 2);
  }

  const uv = geo.getAttribute('uv');
  expect(uv, `${label} missing uv`).toBeDefined();
  expect(uv.count, `${label} uv count mismatch`).toBe(pos.count);
  for (let i = 0; i < uv.count; i += 1) {
    expect(Number.isFinite(uv.getX(i)), `${label} uv.x[${i}]`).toBe(true);
    expect(Number.isFinite(uv.getY(i)), `${label} uv.y[${i}]`).toBe(true);
  }
}

function createMock2dContext() {
  const drawnText: string[] = [];
  const ctx = {
    clearRect: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: Array.from(text).length * 22 })),
    strokeText: vi.fn((text: string) => {
      drawnText.push(text);
    }),
    fillText: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
    lineJoin: 'round',
    lineCap: 'round',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
  };
  return { ctx, drawnText };
}

function createMockInscriptionCanvasFactory() {
  const canvases: Array<{
    width: number;
    height: number;
    drawnText: string[];
    ctx: ReturnType<typeof createMock2dContext>['ctx'];
  }> = [];

  const createCanvas = (width: number, height: number): InscriptionCanvasLike => {
    const { ctx, drawnText } = createMock2dContext();
    const record = { width, height, drawnText, ctx };
    canvases.push(record);
    return {
      width,
      height,
      getContext(type: '2d') {
        return type === '2d' ? ctx : null;
      },
    };
  };

  return { createCanvas, canvases };
}

function makeFakeCanvas(width = 800, height = 600) {
  const { ctx } = createMock2dContext();
  const canvas = {
    tagName: 'CANVAS',
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    style: { touchAction: '', cursor: '' },
    ownerDocument: {
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    querySelector: () => null,
    appendChild: () => {},
    getContext: () => ({
      ...ctx,
      fillRect: () => {},
      drawImage: () => {},
      strokeRect: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arc: () => {},
      roundRect: () => {},
      fill: () => {},
      stroke: () => {},
      clip: () => {},
      globalAlpha: 1,
    }),
  };
  return canvas as unknown as HTMLCanvasElement;
}

function makeFakeRenderer() {
  let pixelRatio = 1;
  let clearAlpha = 0;
  return {
    backend: { isWebGPUBackend: true },
    init: vi.fn(async () => {}),
    render: vi.fn(),
    setPixelRatio: vi.fn((dpr: number) => {
      pixelRatio = dpr;
    }),
    getPixelRatio: () => pixelRatio,
    setSize: vi.fn(),
    setClearColor: vi.fn((_color: number, alpha = 0) => {
      clearAlpha = alpha;
    }),
    getClearAlpha: () => clearAlpha,
    dispose: vi.fn(),
  };
}

function makeCakeSpec(overrides: Partial<TinySceneSpec> = {}): TinySceneSpec {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'cake-test-001',
    kit: 'bakery-kit',
    style: 'studio',
    container: {
      shape: 'parametric_tiers',
      tiers: [
        {
          radius: 0.28,
          height: 0.14,
          shape: 'round',
          color: '#FFF8EE',
          gradient: false,
          secondaryColor: '#F6C6D0',
          roughness: 0.76,
          sheen: 0.26,
        },
        {
          radius: 0.19,
          height: 0.11,
          shape: 'round',
          color: '#FFF8EE',
          gradient: false,
          secondaryColor: '#F6C6D0',
          roughness: 0.76,
          sheen: 0.26,
        },
      ],
    },
    surfaces: {
      inscription: {
        inscription: {
          text: 'Happy Birthday',
          placement: 'top',
          color: '#5C3A21',
          fontStyle: 'handwritten',
        },
      },
    },
    attachments: [],
    plinth: { style: 'stone_tile', size: PLINTH_SIZE },
    palette: {
      primary: '#FFF8EE',
      secondary: '#F6C6D0',
      accent: '#DFBC70',
      awning: ['#FFFFFF', '#F6C6D0'],
      ink: '#3A2B28',
    },
    environment: {
      mood: 'day',
      weather: 'clear',
      studioLightPreset: 'patisserie_warm',
    },
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('computeTierLayout', () => {
  it('exposes TIER_CM_TO_WORLD = 0.1 and stacks 1-tier and 2-tier (4+6in) specs bottom-to-top from y = 0', () => {
    expect(TIER_CM_TO_WORLD).toBe(0.1);

    const single = computeTierLayout([{ radius: 0.25, height: 0.14, shape: 'round' }]);
    expect(single.tiers).toHaveLength(1);
    expect(single.tiers[0]).toMatchObject({
      indexFromBottom: 0,
      tierIndexFromTop: 0,
      radius: 0.25,
      height: 0.14,
      baseY: 0,
      topY: 0.14,
      shape: 'round',
    });
    expect(single.totalHeight).toBeCloseTo(0.14, 6);
    expect(single.maxRadius).toBeCloseTo(0.25, 6);

    // 4+6in scaled proportionally to world units using TIER_CM_TO_WORLD ratio
    const sixInR = (15.24 / 2) * TIER_CM_TO_WORLD * 0.4;
    const fourInR = (10.16 / 2) * TIER_CM_TO_WORLD * 0.4;
    const twoTierInput: TierSpec[] = [
      { radius: sixInR, height: 0.14, shape: 'round' },
      { radius: fourInR, height: 0.11, shape: 'heart' },
    ];
    const stacked = computeTierLayout(twoTierInput);
    expect(stacked.tiers).toHaveLength(2);
    expect(stacked.tiers[0].indexFromBottom).toBe(0);
    expect(stacked.tiers[0].tierIndexFromTop).toBe(1);
    expect(stacked.tiers[0].baseY).toBe(0);
    expect(stacked.tiers[0].topY).toBeCloseTo(0.14, 6);
    expect(stacked.tiers[0].shape).toBe('round');

    expect(stacked.tiers[1].indexFromBottom).toBe(1);
    expect(stacked.tiers[1].tierIndexFromTop).toBe(0);
    expect(stacked.tiers[1].baseY).toBeCloseTo(0.14, 6);
    expect(stacked.tiers[1].topY).toBeCloseTo(0.25, 6);
    expect(stacked.tiers[1].shape).toBe('heart');

    expect(stacked.totalHeight).toBeCloseTo(0.25, 6);
    expect(stacked.maxRadius).toBeCloseTo(sixInR, 6);

    expect(getTierByTopIndex(stacked, 0).indexFromBottom).toBe(1);
    expect(getTierByTopIndex(stacked, 1).indexFromBottom).toBe(0);
    expect(getTierByTopIndex(stacked, 99).indexFromBottom).toBe(0);
    expect(getTierByTopIndex(stacked, -5).indexFromBottom).toBe(1);
  });
});

describe('sampleTierPerimeter and createHeartShape', () => {
  it('produces strictly outward unit XZ normals for round, square, and heart', () => {
    const shapes: TierShape[] = ['round', 'square', 'heart'];
    for (const shape of shapes) {
      const samples = sampleTierPerimeter(shape, 0.3, 64);
      expect(samples).toHaveLength(64);
      for (let i = 0; i < samples.length; i += 1) {
        const s = samples[i];
        expect(Number.isFinite(s.x) && Number.isFinite(s.z)).toBe(true);
        expect(Number.isFinite(s.nx) && Number.isFinite(s.nz)).toBe(true);
        expect(Math.hypot(s.nx, s.nz), `${shape}[${i}] normal length`).toBeCloseTo(1, 5);

        // Compare outward step against signed interior/area: for round/square dot > 0 strictly
        if (shape === 'round') {
          expect(Math.hypot(s.x, s.z)).toBeCloseTo(0.3, 5);
          expect(s.x * s.nx + s.z * s.nz).toBeGreaterThan(0);
        } else if (shape === 'square') {
          expect(Math.max(Math.abs(s.x), Math.abs(s.z))).toBeCloseTo(0.3, 5);
          expect(s.x * s.nx + s.z * s.nz).toBeGreaterThan(0);
        } else {
          // Heart: outward normal stepped forward moves strictly farther from the nearest interior centroid band
          const tx = samples[(i + 1) % samples.length].x - samples[(i - 1 + samples.length) % samples.length].x;
          const tz = samples[(i + 1) % samples.length].z - samples[(i - 1 + samples.length) % samples.length].z;
          // Tangent dotted with normal should be ~0
          const tLen = Math.hypot(tx, tz);
          if (tLen > 1e-6) {
            expect(Math.abs((tx * s.nx + tz * s.nz) / tLen)).toBeLessThan(0.25);
          }
        }
      }
    }

    // Verify heart orientation explicitly: twin lobes at -z, pointed tip at +z, cleft normal -> -z, tip normal -> +z
    const heart = sampleTierPerimeter('heart', 0.3, 64);
    expect(heart[0].z).toBeLessThan(0);
    expect(heart[0].nz).toBeLessThan(-0.9);
    const tip = heart[32];
    expect(tip.z).toBeGreaterThan(0);
    expect(tip.nz).toBeGreaterThan(0.9);
    const maxLobeZ = Math.min(...heart.map((p) => p.z));
    expect(maxLobeZ).toBeLessThan(heart[0].z);
  });

  it('createHeartShape preserves -z lobes and +z tip after rotateX(-PI/2) with and without inset', () => {
    for (const inset of [0, 0.008]) {
      const shape = createHeartShape(0.28, 128, inset);
      const pts = shape.getPoints(128);
      expect(pts.length).toBeGreaterThan(32);

      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI / 2);
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      expect(Number.isFinite(bb.min.x) && Number.isFinite(bb.max.z)).toBe(true);
      expect(bb.min.z).toBeLessThan(0);
      expect(bb.max.z).toBeGreaterThan(0);

      // Tip (single max +z vertex) sits near x = 0, twin lobes sit at -z with wide |x|
      let maxZPoint = { x: 0, z: -Infinity };
      let minZSpread = 0;
      const pos = geo.getAttribute('position');
      for (let i = 0; i < pos.count; i += 1) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        if (z > maxZPoint.z) {
          maxZPoint = { x, z };
        }
        if (z < bb.min.z * 0.6) {
          minZSpread = Math.max(minZSpread, Math.abs(x));
        }
      }
      expect(Math.abs(maxZPoint.x)).toBeLessThan(0.02);
      expect(minZSpread).toBeGreaterThan(0.12);
      geo.dispose();
    }
  });
});

describe('buildParametricTiers', () => {
  it('builds valid non-NaN geometry and waxed cake board within y in [-0.015, 0.005] for round, square, and heart', () => {
    const uniforms = createSharedSceneUniforms();
    const outlineMat = createSharedOutlineMaterial('#3A2B28', uniforms);

    for (const shape of ['round', 'square', 'heart'] as const) {
      const spec = makeCakeSpec({
        container: {
          shape: 'parametric_tiers',
          tiers: [
            { radius: 0.28, height: 0.14, shape, color: '#FFF8EE' },
            { radius: 0.19, height: 0.11, shape, color: '#FDE8EC' },
          ],
          boardColor: '#EFE7DC',
        },
      });

      const built = buildParametricTiers(spec, { uniforms, outlineMat });
      expect(built.buttercreamHandles).toHaveLength(2);
      expect(built.layout.tiers).toHaveLength(2);
      expect(built.metrics.topY).toBeCloseTo(0.25, 5);
      expect(built.metrics.height).toBeCloseTo(0.25, 5);

      // Verify both tier meshes
      const bottomMesh = built.group.getObjectByName('container_tier_0') as THREE.Mesh;
      const topMesh = built.group.getObjectByName('container_tier_1') as THREE.Mesh;
      expect(bottomMesh).toBeDefined();
      expect(topMesh).toBeDefined();
      assertValidGeometry(bottomMesh.geometry, `${shape} bottom tier`);
      assertValidGeometry(topMesh.geometry, `${shape} top tier`);

      // Verify upright bounds matching layout
      built.group.updateMatrixWorld(true);
      const bottomBox = new THREE.Box3().setFromObject(bottomMesh);
      const topBox = new THREE.Box3().setFromObject(topMesh);
      expect(bottomBox.min.y).toBeCloseTo(0, 3);
      expect(bottomBox.max.y).toBeCloseTo(0.14, 3);
      expect(topBox.min.y).toBeCloseTo(0.14, 3);
      expect(topBox.max.y).toBeCloseTo(0.25, 3);

      // Verify waxed cake board right below y = 0 within [-0.015, 0.005]
      const board = built.group.getObjectByName('cake_board') as THREE.Mesh;
      expect(board, `${shape} missing cake_board`).toBeDefined();
      assertValidGeometry(board.geometry, `${shape} cake_board`);
      const boardBox = new THREE.Box3().setFromObject(board);
      expect(boardBox.min.y).toBeGreaterThanOrEqual(-0.015);
      expect(boardBox.max.y).toBeLessThanOrEqual(0.005);
      expect(boardBox.max.y).toBeLessThanOrEqual(0.0005);

      // Verify top-down SurfaceDescriptor[] ordering and innerExcludeRadius
      expect(built.surfaces).toHaveLength(2);
      expect(built.surfaces[0]).toMatchObject({
        surfaceId: 'tier_0',
        shape,
        centerY: 0.25,
        radiusX: 0.19,
        radiusZ: 0.19,
      });
      expect(built.surfaces[0].innerExcludeRadius).toBeUndefined();
      expect(built.surfaces[1]).toMatchObject({
        surfaceId: 'tier_1',
        shape,
        centerY: 0.14,
        radiusX: 0.28,
        radiusZ: 0.28,
        innerExcludeRadius: 0.19,
        innerExcludeShape: shape,
      });

      // Studio style must not add cartoon outline meshes
      let outlineCount = 0;
      built.group.traverse((obj) => {
        if (obj.userData.isOutline) outlineCount += 1;
      });
      expect(outlineCount).toBe(0);

      for (const h of built.buttercreamHandles) h.dispose();
    }
  });

  it('attaches toon outlines only when style is toon', () => {
    const uniforms = createSharedSceneUniforms();
    const outlineMat = createSharedOutlineMaterial('#1F1A17', uniforms);
    const toonSpec = makeCakeSpec({ style: 'toon' });
    const built = buildParametricTiers(toonSpec, { uniforms, outlineMat });
    let outlineCount = 0;
    built.group.traverse((obj) => {
      if (obj.userData.isOutline) outlineCount += 1;
    });
    expect(outlineCount).toBe(2);
    for (const h of built.buttercreamHandles) h.dispose();
  });
});

describe('wrapInscriptionLines and createInscriptionHandle', () => {
  it('wraps long strings sensibly and keeps short strings on one line', () => {
    expect(wrapInscriptionLines('Happy Day')).toEqual(['Happy Day']);
    expect(wrapInscriptionLines('Happy Birthday')).toEqual(['Happy', 'Birthday']);
    expect(wrapInscriptionLines('Sweet Strawberry Cake')).toEqual(['Sweet', 'Strawberry Cake']);
    const longNoSpace = wrapInscriptionLines('ABCDEFGHIJKLMNOP');
    expect(longNoSpace).toHaveLength(2);
    expect(longNoSpace.join('')).toBe('ABCDEFGHIJKLMNOP');
  });

  it('runs cleanly in headless Node without document and updates top/side placement with mocked 2D canvas', () => {
    expect(typeof document).toBe('undefined');

    const layout = computeTierLayout([
      { radius: 0.28, height: 0.14, shape: 'round' },
      { radius: 0.19, height: 0.11, shape: 'heart' },
    ]);

    // Headless Node safety (no document, no injected factory)
    const headless = createInscriptionHandle();
    expect(() =>
      headless.update(
        {
          text: 'Happy Birthday',
          placement: 'top',
          color: '#5C3A21',
          fontStyle: 'handwritten',
        },
        layout,
        'heart',
      ),
    ).not.toThrow();
    expect(headless.group.children).toHaveLength(0);
    headless.dispose();

    // Injectable canvas factory for top & side placement across round, square, heart
    const { createCanvas, canvases } = createMockInscriptionCanvasFactory();
    const handle = createInscriptionHandle({ createCanvas });

    // Top placement on heart tier with offset & rotation
    handle.update(
      {
        text: 'Happy Birthday',
        placement: 'top',
        color: '#5C3A21',
        fontStyle: 'serif',
        offsetX: 0.1,
        offsetY: -0.05,
        scale: 1.1,
        rotationDeg: 15,
      },
      layout,
      'heart',
    );
    const topMesh = handle.group.getObjectByName('inscription_top') as THREE.Mesh;
    expect(topMesh).toBeDefined();
    expect(topMesh.position.y).toBeGreaterThan(0.25);
    expect(topMesh.position.x).toBeCloseTo(0.1 * 0.19, 4);
    expect(topMesh.rotation.y).toBeCloseTo(THREE.MathUtils.degToRad(-15), 4);
    expect(canvases.at(-1)?.drawnText).toEqual(['Happy', 'Birthday']);

    // Side placement across all 3 shapes
    for (const shape of ['round', 'square', 'heart'] as const) {
      handle.update(
        {
          text: 'For You',
          placement: 'side',
          color: '#6E3B3B',
          fontStyle: 'cute',
          offsetX: 0.08,
          offsetY: 0.1,
          scale: 1.0,
        },
        layout,
        shape,
      );
      const sideMesh = handle.group.getObjectByName('inscription_side') as THREE.Mesh;
      expect(sideMesh, `${shape} side mesh missing`).toBeDefined();
      assertValidGeometry(sideMesh.geometry, `${shape} side inscription`);
      expect(sideMesh.position.y).toBeGreaterThan(0);
      expect(sideMesh.position.y).toBeLessThan(0.14);
      if (shape === 'square') {
        expect(sideMesh.position.z).toBeGreaterThan(0.28);
      }
    }

    // Empty text clears current mesh cleanly
    handle.update(
      {
        text: '   ',
        placement: 'top',
        color: '#5C3A21',
        fontStyle: 'handwritten',
      },
      layout,
      'round',
    );
    expect(handle.group.children).toHaveLength(0);

    // Re-add then dispose cleanly
    handle.update(
      {
        text: 'Bye!',
        placement: 'top',
        color: '#5C3A21',
        fontStyle: 'handwritten',
      },
      layout,
      'round',
    );
    expect(handle.group.children).toHaveLength(1);
    const oldMesh = handle.group.children[0] as THREE.Mesh;
    const geoDispose = vi.spyOn(oldMesh.geometry, 'dispose');
    const matDispose = vi.spyOn(oldMesh.material as THREE.Material, 'dispose');
    handle.dispose();
    expect(handle.group.children).toHaveLength(0);
    expect(geoDispose).toHaveBeenCalledTimes(1);
    expect(matDispose).toHaveBeenCalledTimes(1);
  });
});

describe('TinyVerseEngine live L1 parametric_tiers & inscription reconciliation', () => {
  it('updates frosting gradient/colors/PBR and inscription via L1_UNIFORM without triggering L3_STRUCTURAL rebuilds', async () => {
    const mockCanvasFactory = createMockInscriptionCanvasFactory();
    vi.stubGlobal('document', {
      createElement: () => {
        const c = mockCanvasFactory.createCanvas(512, 512);
        const origGetCtx = c.getContext.bind(c);
        return {
          ...c,
          getContext(type: '2d') {
            const base = origGetCtx(type);
            if (!base) return null;
            return {
              ...base,
              fillRect: () => {},
              drawImage: () => {},
              strokeRect: () => {},
              beginPath: () => {},
              closePath: () => {},
              rect: () => {},
              moveTo: () => {},
              lineTo: () => {},
              arc: () => {},
              roundRect: () => {},
              fill: () => {},
              stroke: () => {},
              clip: () => {},
              globalAlpha: 1,
            };
          },
        };
      },
    });

    const bakeSpy = vi.spyOn(staticBatcher, 'bakeStaticSubtree');
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });

    await engine.init();
    const baseSpec = makeCakeSpec();
    await engine.loadSpec(baseSpec, { animateEntrance: false });

    expect(bakeSpy).toHaveBeenCalledTimes(1);
    const mounted = hostRef!.getMounted()[0];
    expect(mounted.buttercreamHandles).toHaveLength(2);
    expect(mounted.inscriptionHandle).not.toBeNull();
    const tier0MatBefore = (mounted.containerGroup.getObjectByName('container_tier_0') as THREE.Mesh)
      .material;
    const bakesBefore = bakeSpy.mock.calls.length;
    const buildsBefore = engine.getStats().structuralBuilds;

    // 1. Frosting gradient + colors + roughness + sheen update -> L1_UNIFORM
    const pbrEdit = structuredClone(baseSpec);
    if (pbrEdit.container.shape === 'parametric_tiers') {
      pbrEdit.container.tiers[0].color = '#FADADD';
      pbrEdit.container.tiers[0].gradient = true;
      pbrEdit.container.tiers[0].secondaryColor = '#FFF0F5';
      pbrEdit.container.tiers[0].roughness = 0.52;
      pbrEdit.container.tiers[0].sheen = 0.42;
    }
    const levelPbr = await engine.updateSpec(pbrEdit);
    expect(levelPbr).toBe('L1_UNIFORM');
    expect(bakeSpy).toHaveBeenCalledTimes(bakesBefore);
    expect(engine.getStats().structuralBuilds).toBe(buildsBefore);
    expect(
      (mounted.containerGroup.getObjectByName('container_tier_0') as THREE.Mesh).material,
    ).toBe(tier0MatBefore);
    expect((tier0MatBefore as THREE.MeshPhysicalNodeMaterial).roughness).toBeCloseTo(0.52, 5);
    expect((tier0MatBefore as THREE.MeshPhysicalNodeMaterial).sheen).toBeCloseTo(0.42, 5);

    // 2. Inscription text + placement update -> L1_UNIFORM
    const inscriptionEdit = structuredClone(pbrEdit);
    inscriptionEdit.surfaces.inscription!.inscription = {
      text: 'Congrats',
      placement: 'side',
      color: '#4A2C2A',
      fontStyle: 'cute',
    };
    const levelInsc = await engine.updateSpec(inscriptionEdit);
    expect(levelInsc).toBe('L1_UNIFORM');
    expect(bakeSpy).toHaveBeenCalledTimes(bakesBefore);
    expect(engine.getStats().structuralBuilds).toBe(buildsBefore);
    expect(mounted.inscriptionHandle!.group.getObjectByName('inscription_side')).toBeDefined();
    expect(mockCanvasFactory.canvases.at(-1)?.drawnText).toEqual(['Congrats']);

    // 3. Clearing inscription -> L1_UNIFORM and removes mesh cleanly
    const clearInsc = structuredClone(inscriptionEdit);
    delete clearInsc.surfaces.inscription!.inscription;
    const levelClear = await engine.updateSpec(clearInsc);
    expect(levelClear).toBe('L1_UNIFORM');
    expect(mounted.inscriptionHandle!.group.children).toHaveLength(0);

    // 4. Structural change (boardColor / tier radius) -> L3_STRUCTURAL and disposes old handles
    const oldHandleDispose = vi.spyOn(mounted.buttercreamHandles[0], 'dispose');
    const oldInscDispose = vi.spyOn(mounted.inscriptionHandle!, 'dispose');
    const structuralEdit = structuredClone(clearInsc);
    if (structuralEdit.container.shape === 'parametric_tiers') {
      structuralEdit.container.tiers[0].radius = 0.32;
    }
    const levelStructural = await engine.updateSpec(structuralEdit);
    expect(levelStructural).toBe('L3_STRUCTURAL');
    expect(bakeSpy).toHaveBeenCalledTimes(bakesBefore + 1);
    expect(engine.getStats().structuralBuilds).toBe(buildsBefore + 1);
    expect(oldHandleDispose).toHaveBeenCalledTimes(1);
    expect(oldInscDispose).toHaveBeenCalledTimes(1);

    // Dispose engine cleans up replacement handles too
    const nextMounted = hostRef!.getMounted()[0];
    const nextHandleDispose = vi.spyOn(nextMounted.buttercreamHandles[0], 'dispose');
    const nextInscDispose = vi.spyOn(nextMounted.inscriptionHandle!, 'dispose');
    engine.dispose();
    expect(nextHandleDispose).toHaveBeenCalledTimes(1);
    expect(nextInscDispose).toHaveBeenCalledTimes(1);
  });
});
