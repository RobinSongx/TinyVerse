import * as THREE from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  PLINTH_SIZE,
  type AddonPlugin,
  type TinySceneSpec,
} from '@tinyverse/schema';
import {
  LoadGeneration,
  clampDeltaTime,
  classifySpecDiff,
  computeEffectivePixelRatio,
  computeGridFrustumHalf,
  computeOrthoFrustum,
  computeSpringPop,
  createManagedMaterial,
  createTinyVerseEngine,
  easeInOutCubic,
} from '@tinyverse/engine';
import { createToonStyle } from '@tinyverse/engine/styles/toon';
import {
  InteractionController,
  MAX_CAMERA_ZOOM,
  MIN_CAMERA_ZOOM,
  MascotAnimator,
  STREET_PITCH,
  computePinchZoom,
  createStreetAddon,
} from '@tinyverse/engine/addons/street';
import { createEditorAddon } from '@tinyverse/engine/addons/editor';
import * as staticBatcher from '../src/geometry/staticBatcher';

function makeBaseSpec(overrides: Partial<TinySceneSpec> = {}): TinySceneSpec {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'cafe-001',
    kit: 'drink-kit',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.24,
      bottomRadius: 0.17,
      height: 0.42,
      translucent: false,
    },
    surfaces: {
      wrap: { maps: { albedo: null }, color: '#EFE7DB' },
      signboard: {
        textCanvas: {
          title: 'MATCHA',
          subtitle: 'Iced Latte',
          date: '2026-12-21',
          note: 'Cozy corner',
          rating: 5,
        },
      },
    },
    attachments: [
      {
        id: 'cat-1',
        kind: 'cutout_25d',
        anchor: { mode: 'slot', slotId: 'door_front' },
        source: { grid: [3, 2], cell: [0, 0] },
        behavior: { style: 'billboard', action: 'bounce' },
      },
      {
        id: 'prop-1',
        kind: 'cutout_25d',
        anchor: { mode: 'slot', slotId: 'corner_left' },
        source: { grid: [3, 2], cell: [1, 0] },
        behavior: { style: 'extruded', action: 'none' },
      },
    ],
    layout: 'annex_slide',
    topper: { type: 'flat_lid', color: '#FAF5EC', accessories: [] },
    plinth: { style: 'grass_curb', size: PLINTH_SIZE },
    palette: {
      primary: '#EFE7DB',
      secondary: '#C6A27E',
      accent: '#4DA3D9',
      awning: ['#FFFFFF', '#4DA3D9'],
      ink: '#1F1A17',
    },
    environment: {
      mood: 'day',
      weather: 'clear',
      windSpeedKmh: 8,
      particles: ['steam'],
    },
    ...overrides,
  };
}

function makeFakeCanvas(width = 800, height = 600) {
  const listeners = new Map<string, Set<(ev: unknown) => void>>();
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
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: (ev: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    },
    emit: (type: string, ev: unknown) => {
      for (const fn of listeners.get(type) ?? []) fn(ev);
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    querySelector: () => null,
    appendChild: () => {},
    getContext: () => ({
      clearRect: () => {},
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
      save: () => {},
      restore: () => {},
      fillText: () => {},
      measureText: () => ({ width: 20 }),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'round',
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
      globalAlpha: 1,
    }),
  };
  return canvas as unknown as HTMLCanvasElement & { emit: (type: string, ev: unknown) => void };
}

function makeFakeRenderer() {
  let pixelRatio = 1;
  let clearAlpha = 0;
  let renderCalls = 0;
  let disposed = false;
  return {
    backend: { isWebGPUBackend: true },
    init: vi.fn(async () => {}),
    render: vi.fn(() => {
      renderCalls += 1;
    }),
    setPixelRatio: vi.fn((dpr: number) => {
      pixelRatio = dpr;
    }),
    getPixelRatio: () => pixelRatio,
    setSize: vi.fn(() => {}),
    setClearColor: vi.fn((_color: number, alpha = 0) => {
      clearAlpha = alpha;
    }),
    getClearAlpha: () => clearAlpha,
    dispose: vi.fn(() => {
      disposed = true;
    }),
    getRenderCalls: () => renderCalls,
    isDisposed: () => disposed,
  };
}

function makeFakeRig(id: string, action: 'bounce' | 'slide' | 'wave' | 'none') {
  const root = new THREE.Group();
  const billboard = new THREE.Group();
  root.add(billboard);
  root.position.set(0.2, 0.25, 0.1);
  return {
    id,
    root,
    billboard,
    action,
    basePosition: root.position.clone(),
    baseScale: 1,
  };
}

describe('reconciler & pure math helpers', () => {
  it('classifies spec diffs into none, L1_UNIFORM, L2_ATTACHMENTS, and L3_STRUCTURAL', () => {
    const base = makeBaseSpec();

    expect(classifySpecDiff(null, base)).toBe('L3_STRUCTURAL');
    expect(classifySpecDiff(base, structuredClone(base))).toBe('none');

    // L1: palette, environment, or surfaces.signboard.textCanvas only
    const paletteOnly = structuredClone(base);
    paletteOnly.palette.accent = '#FF6600';
    expect(classifySpecDiff(base, paletteOnly)).toBe('L1_UNIFORM');

    const envOnly = structuredClone(base);
    envOnly.environment.mood = 'night';
    envOnly.environment.weather = 'rain';
    envOnly.environment.windSpeedKmh = 24;
    expect(classifySpecDiff(base, envOnly)).toBe('L1_UNIFORM');

    const signboardOnly = structuredClone(base);
    signboardOnly.surfaces.signboard = {
      textCanvas: {
        ...base.surfaces.signboard!.textCanvas!,
        title: 'HOJICHA',
        rating: 4,
      },
    };
    expect(classifySpecDiff(base, signboardOnly)).toBe('L1_UNIFORM');

    // L2: attachments only
    const attachOnly = structuredClone(base);
    attachOnly.attachments.push({
      id: 'prop-2',
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: 'corner_right' },
      source: { grid: [3, 2], cell: [2, 1] },
    });
    expect(classifySpecDiff(base, attachOnly)).toBe('L2_ATTACHMENTS');

    const attachModified = structuredClone(base);
    attachModified.attachments[0].transform = { scale: 1.35 };
    expect(classifySpecDiff(base, attachModified)).toBe('L2_ATTACHMENTS');

    // L3: kit, container, layout, topper, plinth, or non-textCanvas surface maps
    const kitChanged = structuredClone(base);
    kitChanged.kit = 'box-kit';
    expect(classifySpecDiff(base, kitChanged)).toBe('L3_STRUCTURAL');

    const containerChanged = structuredClone(base);
    containerChanged.container = {
      shape: 'rounded_box',
      width: 0.34,
      depth: 0.3,
      height: 0.36,
      bevelRadius: 0.025,
    };
    expect(classifySpecDiff(base, containerChanged)).toBe('L3_STRUCTURAL');

    const layoutChanged = structuredClone(base);
    layoutChanged.layout = 'curved_stair_flat';
    expect(classifySpecDiff(base, layoutChanged)).toBe('L3_STRUCTURAL');

    const topperChanged = structuredClone(base);
    topperChanged.topper = { type: 'dome_lid', color: '#FFFFFF', accessories: ['straw'] };
    expect(classifySpecDiff(base, topperChanged)).toBe('L3_STRUCTURAL');

    const plinthChanged = structuredClone(base);
    plinthChanged.plinth = { style: 'stone_tile', size: PLINTH_SIZE };
    expect(classifySpecDiff(base, plinthChanged)).toBe('L3_STRUCTURAL');

    const wrapMapChanged = structuredClone(base);
    wrapMapChanged.surfaces.wrap = { maps: { albedo: 'https://example.com/wrap.png' } };
    expect(classifySpecDiff(base, wrapMapChanged)).toBe('L3_STRUCTURAL');
  });

  it('LoadGeneration invalidates earlier async tokens on next() and dispose()', () => {
    const gen = new LoadGeneration();
    const t1 = gen.next();
    expect(gen.isCurrent(t1)).toBe(true);
    expect(gen.isDisposed()).toBe(false);

    const t2 = gen.next();
    expect(gen.isCurrent(t1)).toBe(false);
    expect(gen.isCurrent(t2)).toBe(true);

    gen.dispose();
    expect(gen.isDisposed()).toBe(true);
    expect(gen.isCurrent(t2)).toBe(false);
    const t3 = gen.next();
    expect(gen.isCurrent(t3)).toBe(false);
  });

  it('computeOrthoFrustum is strictly continuous (no jump > 1%) across aspect 0.45..1.8 and frustumHalf 0.64..2.4', () => {
    const aspectSteps = 450;
    const minAspect = 0.45;
    const maxAspect = 1.8;
    const minHalf = 0.64;
    const maxHalf = 2.4;

    // Sweep aspect at multiple frustum sizes (step delta in aspect is <= 0.67%)
    for (const half of [0.64, 1.0, 1.5, 2.0, 2.4]) {
      let prev = computeOrthoFrustum(half, minAspect * 1000, 1000);
      for (let i = 1; i <= aspectSteps; i++) {
        const aspect = minAspect + (maxAspect - minAspect) * (i / aspectSteps);
        const cur = computeOrthoFrustum(half, aspect * 1000, 1000);
        const topPct = Math.abs(cur.top - prev.top) / Math.max(1e-6, Math.abs(prev.top));
        const rightPct = Math.abs(cur.right - prev.right) / Math.max(1e-6, Math.abs(prev.right));
        expect(topPct).toBeLessThan(0.01);
        expect(rightPct).toBeLessThan(0.01);
        prev = cur;
      }
    }

    // Sweep frustumHalf at multiple aspect ratios (including portrait phones)
    for (const aspect of [0.45, 0.56, 0.75, 1.0, 1.8]) {
      let prev = computeOrthoFrustum(minHalf, aspect * 1000, 1000);
      for (let i = 1; i <= 400; i++) {
        const half = minHalf + (maxHalf - minHalf) * (i / 400);
        const cur = computeOrthoFrustum(half, aspect * 1000, 1000);
        const topPct = Math.abs(cur.top - prev.top) / Math.max(1e-6, Math.abs(prev.top));
        const rightPct = Math.abs(cur.right - prev.right) / Math.max(1e-6, Math.abs(prev.right));
        expect(topPct).toBeLessThan(0.01);
        expect(rightPct).toBeLessThan(0.01);
        prev = cur;
      }
    }

    // Explicit boundary check right across aspect == minHoriz (1.12 at frustumHalf = 0.64)
    const below = computeOrthoFrustum(0.64, 1119.9, 1000);
    const above = computeOrthoFrustum(0.64, 1120.1, 1000);
    expect(Math.abs(above.top - below.top) / below.top).toBeLessThan(0.001);
    expect(Math.abs(above.right - below.right) / below.right).toBeLessThan(0.001);

    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 6);
    expect(easeInOutCubic(1)).toBe(1);
    expect(computeGridFrustumHalf(0.64, 3)).toBeGreaterThan(1.5);
    expect(computeSpringPop(0)).toEqual({ scale: 0.01, offsetY: 0.12 });
    expect(computeSpringPop(1)).toEqual({ scale: 1, offsetY: 0 });
  });

  it('computeEffectivePixelRatio caps 4K backing pixels <= 2_800_000 while keeping 2.0 on 390x844 mobile', () => {
    const dpr4k = computeEffectivePixelRatio(3840, 2160, 2, 2);
    const backingPixels = 3840 * dpr4k * (2160 * dpr4k);
    expect(backingPixels).toBeLessThanOrEqual(2_800_000);
    expect(dpr4k).toBeGreaterThan(0);
    expect(dpr4k).toBeLessThan(1);

    const dprMobile = computeEffectivePixelRatio(390, 844, 2, 2);
    expect(dprMobile).toBe(2);
    expect(390 * dprMobile * (844 * dprMobile)).toBeLessThanOrEqual(2_800_000);
  });

  it('clampDeltaTime enforces 0 <= dt <= 0.05', () => {
    expect(clampDeltaTime(-10)).toBe(0);
    expect(clampDeltaTime(0)).toBe(0);
    expect(clampDeltaTime(Number.NaN)).toBe(0);
    expect(clampDeltaTime(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampDeltaTime(0.016)).toBe(0.016);
    expect(clampDeltaTime(0.05)).toBe(0.05);
    expect(clampDeltaTime(1.2)).toBe(0.05);
  });
});

describe('TinyVerseEngine runtime dirty-channel routing & export hooks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('executes L1/L2 updates without rebuilding static geometry or calling bakeStaticSubtree, and rebuilds on L3', async () => {
    const bakeSpy = vi.spyOn(staticBatcher, 'bakeStaticSubtree');
    const canvas = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, {
      rendererFactory: () => renderer,
    });

    engine.getRegistries().registerKit({
      id: 'drink-kit',
      name: 'Drink Kit',
      presets: [],
      slots: {
        annex_slide: {
          door_front: { position: [0.1, 0, 0.28], yawDeg: 0 },
          corner_left: { position: [-0.28, 0, 0.22], yawDeg: 35 },
          corner_right: { position: [0.28, 0, 0.22], yawDeg: -35 },
        },
        curved_stair_flat: {
          door_front: { position: [0.12, 0, 0.3], yawDeg: 0 },
        },
      },
      layouts: {
        annex_slide: () => {
          const g = new THREE.Group();
          g.name = 'test_layout_annex';
          const block = new THREE.Mesh(
            new THREE.BoxGeometry(0.1, 0.1, 0.1),
            new THREE.MeshBasicMaterial(),
          );
          g.add(block);
          return g;
        },
      },
    });

    const backend = await engine.init();
    expect(backend).toBe('webgpu');
    expect(engine.getBackend()).toBe('webgpu');
    expect(engine.getCanvas()).toBe(canvas);

    const spec = makeBaseSpec();
    await engine.loadSpec(spec, { animateEntrance: false });
    expect(bakeSpy).toHaveBeenCalledTimes(1);
    const initialStats = engine.getStats();
    expect(initialStats.structuralBuilds).toBe(1);
    expect(initialStats.staticBakes).toBe(1);
    expect(initialStats.attachmentCount).toBe(2);

    // Same spec -> none
    const noneLevel = await engine.updateSpec(structuredClone(spec));
    expect(noneLevel).toBe('none');
    expect(bakeSpy).toHaveBeenCalledTimes(1);

    // L1 update -> mood/weather/palette/signboard only (zero rebuild, zero bakeStaticSubtree)
    const l1Spec = structuredClone(spec);
    l1Spec.environment.mood = 'night';
    l1Spec.environment.weather = 'rain';
    l1Spec.environment.windSpeedKmh = 30;
    l1Spec.palette.accent = '#FF8800';
    l1Spec.surfaces.signboard!.textCanvas!.title = 'NIGHT BREW';
    const l1Level = await engine.updateSpec(l1Spec);
    expect(l1Level).toBe('L1_UNIFORM');
    expect(bakeSpy).toHaveBeenCalledTimes(1);
    expect(engine.getStats().structuralBuilds).toBe(1);
    expect(engine.getStats().uniformUpdates).toBeGreaterThanOrEqual(1);
    expect(engine.getMood()).toBe('night');
    expect(engine.getWeather()).toBe('rain');
    expect(engine.getWindSpeed()).toBe(30);

    // L2 update -> keyed attachment diff only (zero rebuild, zero bakeStaticSubtree)
    const l2Spec = structuredClone(l1Spec);
    l2Spec.attachments = [
      l2Spec.attachments[0], // unchanged cat-1 stays mounted
      {
        id: 'prop-2',
        kind: 'cutout_25d',
        anchor: { mode: 'slot', slotId: 'corner_right' },
        source: { grid: [3, 2], cell: [2, 0] },
      },
    ];
    const l2Level = await engine.updateSpec(l2Spec);
    expect(l2Level).toBe('L2_ATTACHMENTS');
    expect(bakeSpy).toHaveBeenCalledTimes(1);
    expect(engine.getStats().structuralBuilds).toBe(1);
    expect(engine.getStats().attachmentReconciles).toBe(1);
    expect(engine.getStats().attachmentCount).toBe(2);

    // L3 update -> container/layout changed -> rebuilds and calls bakeStaticSubtree
    const l3Spec = structuredClone(l2Spec);
    l3Spec.layout = 'curved_stair_flat';
    const l3Level = await engine.updateSpec(l3Spec);
    expect(l3Level).toBe('L3_STRUCTURAL');
    expect(bakeSpy).toHaveBeenCalledTimes(2);
    expect(engine.getStats().structuralBuilds).toBe(2);
    expect(engine.getStats().staticBakes).toBe(2);

    engine.dispose();
  });

  it('step(dt) advances deterministic clock with zero Date.now or performance.now reads', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();
    await engine.loadSpec(makeBaseSpec(), { animateEntrance: false });

    const dateSpy = vi.spyOn(Date, 'now');
    const perfSpy = vi.spyOn(performance, 'now');

    engine.step(0.016);
    engine.step(2.0); // clamped to 0.05
    engine.step(-1.0); // clamped to 0

    expect(dateSpy).not.toHaveBeenCalled();
    expect(perfSpy).not.toHaveBeenCalled();
    expect(engine.getStats().elapsedSeconds).toBeCloseTo(0.066, 6);

    engine.dispose();
  });

  it('cancels stale async loadSpec calls when superseded or disposed', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    let resolveFirst: ((value: THREE.Texture | null) => void) | null = null;
    const engine = createTinyVerseEngine(canvas, {
      rendererFactory: () => renderer,
      assetResolver: {
        loadTexture: vi.fn((uri: string): Promise<THREE.Texture | null> => {
          if (uri.includes('slow')) {
            return new Promise<THREE.Texture | null>((resolve) => {
              resolveFirst = resolve;
            });
          }
          return Promise.resolve(null);
        }),
        releaseTexture: vi.fn(),
        registerProtocol: vi.fn(),
        disposeAll: vi.fn(),
        getStats: () => ({
          cachedEntries: 0,
          activeRefs: 0,
          inFlight: 0,
          hits: 0,
          misses: 0,
          evictions: 0,
          disposed: 0,
        }),
      },
    });
    await engine.init();

    const slowSpec = makeBaseSpec({
      id: 'slow-scene',
      surfaces: { wrap: { maps: { albedo: 'https://example.com/slow.png' } } },
    });
    const fastSpec = makeBaseSpec({
      id: 'fast-scene',
      surfaces: { wrap: { maps: { albedo: 'https://example.com/fast.png' } } },
    });

    const pSlow = engine.loadSpec(slowSpec, { animateEntrance: false });
    const pFast = engine.loadSpec(fastSpec, { animateEntrance: false });
    await pFast;
    expect(engine.getStats().mountedCount).toBe(1);
    expect(engine.getStats().structuralBuilds).toBe(1);

    (resolveFirst as ((value: THREE.Texture | null) => void) | null)?.(null);
    await pSlow;
    // Stale slow load must NOT overwrite or add a second build
    expect(engine.getStats().mountedCount).toBe(1);
    expect(engine.getStats().structuralBuilds).toBe(1);

    engine.dispose();
  });

  it('supports export hooks captureViewState, restoreViewState, setCameraPose, setViewportSize, setBackdropVisible, renderOnce', async () => {
    const canvas = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();
    await engine.loadSpec(makeBaseSpec(), { animateEntrance: false });
    engine.setMood('day', true);
    engine.setWeather('clear', true);
    engine.setWindSpeed(6, true);
    engine.setViewportSize(640, 480, 1.5);
    engine.setBackdropVisible(true);
    engine.setRenderPaused(true);

    const saved = engine.captureViewState();
    expect(saved.width).toBe(640);
    expect(saved.height).toBe(480);
    expect(saved.pixelRatio).toBe(1.5);
    expect(saved.backdropVisible).toBe(true);
    expect(saved.renderPaused).toBe(true);
    expect(saved.mood).toBe('day');
    expect(saved.weather).toBe('clear');

    engine.setViewportSize(1024, 1024, 1);
    engine.setCameraPose({ azimuthRad: Math.PI, elevationRad: 0.35, zoom: 1.4 });
    engine.setBackdropVisible(false);
    engine.setRenderPaused(false);
    engine.setMood('night', true);
    engine.setWeather('snow', true);
    engine.setWindSpeed(28, true);
    const beforeRender = renderer.getRenderCalls();
    engine.renderOnce();
    expect(renderer.getRenderCalls()).toBe(beforeRender + 1);

    const altered = engine.captureViewState();
    expect(altered.width).toBe(1024);
    expect(altered.backdropVisible).toBe(false);
    expect(altered.renderPaused).toBe(false);
    expect(altered.cameraZoom).toBeCloseTo(1.4, 5);
    expect(altered.mood).toBe('night');

    engine.restoreViewState(saved);
    const restored = engine.captureViewState();
    expect(restored.width).toBe(640);
    expect(restored.height).toBe(480);
    expect(restored.pixelRatio).toBe(1.5);
    expect(restored.backdropVisible).toBe(true);
    expect(restored.renderPaused).toBe(true);
    expect(restored.mood).toBe('day');
    expect(restored.weather).toBe('clear');
    expect(restored.windSpeedKmh).toBe(6);
    expect(restored.cameraZoom).toBeCloseTo(saved.cameraZoom, 5);

    engine.dispose();
  });
});

describe('@tinyverse/engine/addons/street & editor stub', () => {
  it('restores canvas.style.touchAction = "pan-y" in street mode and clamps 2-finger pinch zoom to [0.7, 2.6]', () => {
    expect(STREET_PITCH).toBeCloseTo(1.36, 5);
    expect(MIN_CAMERA_ZOOM).toBe(0.7);
    expect(MAX_CAMERA_ZOOM).toBe(2.6);
    expect(computePinchZoom(1, 100, 10)).toBe(0.7);
    expect(computePinchZoom(1, 100, 800)).toBe(2.6);
    expect(computePinchZoom(1, 100, 160)).toBeCloseTo(1.6, 5);

    const canvas = makeFakeCanvas(390, 844);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    cam.position.set(4, 3, 4);
    const ctrl = new InteractionController(cam, canvas, {
      onClickMascot: () => {},
      onClickMoodTarget: () => {},
      onClickSignboard: () => {},
    });
    expect(canvas.style.touchAction).toBe('pan-y');

    ctrl.setVerticalScrollPassthrough(false);
    expect(canvas.style.touchAction).toBe('none');
    ctrl.setVerticalScrollPassthrough(true);
    expect(canvas.style.touchAction).toBe('pan-y');

    // Single-finger scroll must not preventDefault
    let singlePrevented = false;
    canvas.emit('touchstart', {
      touches: [{ clientX: 100, clientY: 300 }],
      preventDefault: () => {
        singlePrevented = true;
      },
    });
    canvas.emit('touchmove', {
      touches: [{ clientX: 100, clientY: 220 }],
      preventDefault: () => {
        singlePrevented = true;
      },
    });
    expect(singlePrevented).toBe(false);

    // Two-finger pinch clamps to MAX_CAMERA_ZOOM (2.6) and MIN_CAMERA_ZOOM (0.7)
    canvas.emit('touchstart', {
      touches: [
        { clientX: 150, clientY: 400 },
        { clientX: 250, clientY: 400 },
      ],
      preventDefault: () => {},
    });
    canvas.emit('touchmove', {
      touches: [
        { clientX: 10, clientY: 400 },
        { clientX: 390, clientY: 400 },
      ],
      preventDefault: () => {},
    });
    expect(cam.zoom).toBe(2.6);

    canvas.emit('touchmove', {
      touches: [
        { clientX: 195, clientY: 400 },
        { clientX: 205, clientY: 400 },
      ],
      preventDefault: () => {},
    });
    expect(cam.zoom).toBe(0.7);
    ctrl.dispose();

    // MascotAnimator deterministic bounce check
    const animator = new MascotAnimator();
    const rig = makeFakeRig('m1', 'bounce');
    expect(animator.trigger(rig, null)).toBe(true);
    animator.step(0.05, [rig], new THREE.Vector3(1, 1, 1));
    expect(rig.billboard.scale.y).not.toBe(1);
    for (let i = 0; i < 25; i++) animator.step(0.02, [rig], new THREE.Vector3(1, 1, 1));
    expect(animator.isBusy('m1')).toBe(false);
    expect(rig.billboard.scale.y).toBeCloseTo(1, 5);
  });

  it('street addon mounts grid specs, flies to closeup with zero rebuild, and flies back to street', async () => {
    const bakeSpy = vi.spyOn(staticBatcher, 'bakeStaticSubtree');
    const canvas = makeFakeCanvas(390, 844);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();

    const street = createStreetAddon();
    engine.useAddon(street);

    const specs = [
      makeBaseSpec({ id: 'shop-a' }),
      makeBaseSpec({ id: 'shop-b' }),
      makeBaseSpec({ id: 'shop-c' }),
      makeBaseSpec({ id: 'shop-d' }),
    ];

    await street.setGridSpecs(specs, { autoOrbit: true });
    expect(canvas.style.touchAction).toBe('pan-y');
    expect(street.getMode()).toBe('street');
    expect(engine.getStats().mountedCount).toBe(4);
    const bakesAfterGrid = bakeSpy.mock.calls.length;

    // Fly into shop-b: zero rebuild!
    const flyIn = street.flyToSpecFromGrid(specs[1]);
    for (let i = 0; i < 40; i++) engine.step(0.02);
    await flyIn;
    expect(street.getMode()).toBe('single');
    expect(street.hasParkedStreet()).toBe(true);
    expect(engine.getStats().mountedCount).toBe(1);
    expect(bakeSpy.mock.calls.length).toBe(bakesAfterGrid);

    // Fly back to street: zero rebuild & restores pan-y!
    const flyOut = street.flyBackToStreet({ autoOrbit: false });
    for (let i = 0; i < 40; i++) engine.step(0.02);
    const returned = await flyOut;
    expect(returned).toBe(true);
    expect(street.getMode()).toBe('street');
    expect(canvas.style.touchAction).toBe('pan-y');
    expect(engine.getStats().mountedCount).toBe(4);
    expect(bakeSpy.mock.calls.length).toBe(bakesAfterGrid);

    engine.dispose();
  });

  it('createEditorAddon returns a clean v0.1 AddonPlugin contract stub', () => {
    const addon: AddonPlugin = createEditorAddon();
    expect(addon.id).toBe('editor');
    const state = addon.attach?.({});
    expect(state).toBeDefined();
    addon.onSpecChange?.(state, makeBaseSpec(), 'L2');
    addon.update?.(state, 0.016, 0.016);
    addon.dispose?.(state);
  });
});

describe('Task 5 Fix Round 1 regressions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('sibling scale and y move monotonically during fly-in and fly-out without cumulative multiplication', async () => {
    const canvas = makeFakeCanvas(390, 844);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();

    const street = createStreetAddon();
    const streetState = engine.useAddon(street);
    const specs = [
      makeBaseSpec({ id: 'shop-a' }),
      makeBaseSpec({ id: 'shop-b' }),
      makeBaseSpec({ id: 'shop-c' }),
    ];
    await street.setGridSpecs(specs);
    const sibling = streetState.host.getMounted().find((m) => m.spec.id === 'shop-a')!;
    expect(sibling).toBeDefined();

    // Fly into shop-b and sample sibling mid-flight
    const flyIn = street.flyToSpecFromGrid(specs[1]);
    const inScales: number[] = [];
    const inYs: number[] = [];
    for (let i = 0; i < 25; i++) {
      engine.step(0.02);
      if (i >= 5 && i <= 21) {
        inScales.push(sibling.root.scale.x);
        inYs.push(sibling.root.position.y);
      }
    }
    expect(inScales[0]).toBeGreaterThan(0.5);
    expect(inScales[inScales.length - 1]).toBeGreaterThanOrEqual(0.04);
    expect(inScales[inScales.length - 1]).toBeLessThan(inScales[0]);
    for (let i = 1; i < inScales.length; i++) {
      expect(inScales[i]).toBeLessThanOrEqual(inScales[i - 1] + 1e-6);
      expect(inYs[i]).toBeLessThanOrEqual(inYs[i - 1] + 1e-6);
    }
    await flyIn;

    // Fly back to street and verify sibling grows monotonically back toward (1, 0)
    const flyOut = street.flyBackToStreet();
    const outScales: number[] = [];
    const outYs: number[] = [];
    for (let i = 0; i < 26; i++) {
      engine.step(0.02);
      if (i >= 4 && i <= 22) {
        outScales.push(sibling.root.scale.x);
        outYs.push(sibling.root.position.y);
      }
    }
    for (let i = 1; i < outScales.length; i++) {
      expect(outScales[i]).toBeGreaterThanOrEqual(outScales[i - 1] - 1e-6);
      expect(outYs[i]).toBeGreaterThanOrEqual(outYs[i - 1] - 1e-6);
    }
    expect(outScales[outScales.length - 1]).toBeGreaterThan(0.8);
    await flyOut;
    expect(sibling.root.scale.x).toBeCloseTo(1, 5);
    expect(sibling.root.position.y).toBeCloseTo(0, 5);

    engine.dispose();
  });

  it('L2_ATTACHMENTS is atomic on mid-flight async cancellation and leaves live attachments untouched', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    let releaseCount = 0;
    let loadCount = 0;
    const resolvers: Array<(value: THREE.Texture | null) => void> = [];
    let notifyPendingStarted: (() => void) | null = null;
    const pendingStarted = new Promise<void>((resolve) => {
      notifyPendingStarted = resolve;
    });

    const engine = createTinyVerseEngine(canvas, {
      rendererFactory: () => renderer,
      assetResolver: {
        loadTexture: vi.fn((uri: string): Promise<THREE.Texture | null> => {
          loadCount += 1;
          if (uri.includes('pending')) {
            notifyPendingStarted?.();
            return new Promise<THREE.Texture | null>((resolve) => {
              resolvers.push(resolve);
            });
          }
          return Promise.resolve(new THREE.Texture());
        }),
        releaseTexture: vi.fn(() => {
          releaseCount += 1;
        }),
        registerProtocol: vi.fn(),
        disposeAll: vi.fn(),
        getStats: () => ({
          cachedEntries: 0,
          activeRefs: loadCount - releaseCount,
          inFlight: 0,
          hits: 0,
          misses: loadCount,
          evictions: 0,
          disposed: 0,
        }),
      },
    });
    await engine.init();

    const base = makeBaseSpec({
      attachments: [
        {
          id: 'keep-me',
          kind: 'cutout_25d',
          anchor: { mode: 'slot', slotId: 'door_front' },
          source: { assetUri: 'https://example.com/keep.png', grid: [3, 2], cell: [0, 0] },
          behavior: { style: 'billboard', action: 'bounce' },
        },
        {
          id: 'remove-me',
          kind: 'cutout_25d',
          anchor: { mode: 'slot', slotId: 'corner_left' },
          source: { assetUri: 'https://example.com/old.png', grid: [3, 2], cell: [1, 0] },
        },
      ],
    });
    await engine.loadSpec(base, { animateEntrance: false });
    expect(engine.getStats().attachmentCount).toBe(2);

    // Start L2 update that removes 'remove-me' and adds two async attachments (first resolves, second hangs)
    const l2Spec = structuredClone(base);
    l2Spec.attachments = [
      l2Spec.attachments[0],
      {
        id: 'new-ready',
        kind: 'cutout_25d',
        anchor: { mode: 'slot', slotId: 'corner_right' },
        source: { assetUri: 'https://example.com/ready.png', grid: [3, 2], cell: [2, 0] },
      },
      {
        id: 'new-pending',
        kind: 'cutout_25d',
        anchor: { mode: 'slot', slotId: 'corner_left' },
        source: { assetUri: 'https://example.com/pending.png', grid: [3, 2], cell: [1, 1] },
      },
    ];
    const pendingL2 = engine.updateSpec(l2Spec);

    // Deterministically wait until 'new-ready' is staged and 'new-pending' is in flight
    await pendingStarted;
    // Live scene must still have both original attachments untouched before commit!
    expect(engine.getStats().attachmentCount).toBe(2);

    // Supersede with a no-op/L1-free loadSpec -> cancels pending L2
    const releaseBeforeCancel = releaseCount;
    const cancelLoad = engine.loadSpec(makeBaseSpec({ id: 'replacement', attachments: [] }), {
      animateEntrance: false,
    });
    resolvers.forEach((r) => r(new THREE.Texture()));
    expect(await pendingL2).toBe('none');
    await cancelLoad;

    // 'new-ready' staged ref + 'new-pending' ref + original 2 refs must all be released
    expect(releaseCount - releaseBeforeCancel).toBeGreaterThanOrEqual(3);
    expect(engine.getStats().attachmentCount).toBe(0);
    engine.dispose();
  });

  it('updateSurfaceText on a Mesh target with isSignboardFace=true never disposes the new texture and disposes replaced/owned textures on teardown', async () => {
    vi.stubGlobal('document', {
      createElement: () => makeFakeCanvas(512, 512),
    });

    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();

    let signboardMesh: THREE.Mesh | null = null;
    let plinthSlab: THREE.Mesh | null = null;
    engine.getRegistries().registerKit({
      id: 'drink-kit',
      name: 'Drink Kit',
      presets: [],
      layouts: {
        annex_slide: (_spec, ctx) => {
          const g = new THREE.Group();
          signboardMesh = new THREE.Mesh(
            new THREE.PlaneGeometry(0.1, 0.1),
            new THREE.MeshBasicMaterial(),
          );
          signboardMesh.name = 'signboard_face';
          signboardMesh.userData.isSignboardFace = true;
          ctx.registerSignboardTarget?.(signboardMesh, 'signboard');
          g.add(signboardMesh);
          return g;
        },
      },
    });

    await engine.loadSpec(makeBaseSpec(), { animateEntrance: false });
    expect(signboardMesh).not.toBeNull();
    const world = engine.getStats();
    expect(world.mountedCount).toBe(1);

    // Grab the owned plinth CanvasTexture via dispose spy
    const origCanvasDispose = THREE.CanvasTexture.prototype.dispose;
    const disposedTextures: THREE.Texture[] = [];
    vi.spyOn(THREE.CanvasTexture.prototype, 'dispose').mockImplementation(function (
      this: THREE.CanvasTexture,
    ) {
      disposedTextures.push(this);
      origCanvasDispose.call(this);
    });

    // First text update assigns tex1
    const ok1 = engine.updateSurfaceText('signboard', {
      title: 'FIRST',
      subtitle: 'Sub',
      date: '2026-12-21',
      note: 'One',
      rating: 5,
    });
    expect(ok1).toBe(true);
    const mat1 = signboardMesh!.material as THREE.MeshBasicMaterial;
    const tex1 = mat1.map as THREE.CanvasTexture;
    expect(tex1).toBeInstanceOf(THREE.CanvasTexture);
    expect(disposedTextures).not.toContain(tex1);

    // Second text update disposes tex1 and assigns tex2 without disposing tex2
    const ok2 = engine.updateSurfaceText('signboard', {
      title: 'SECOND',
      subtitle: 'Sub',
      date: '2026-12-21',
      note: 'Two',
      rating: 4,
    });
    expect(ok2).toBe(true);
    const mat2 = signboardMesh!.material as THREE.MeshBasicMaterial;
    const tex2 = mat2.map as THREE.CanvasTexture;
    expect(tex2).not.toBe(tex1);
    expect(disposedTextures).toContain(tex1);
    expect(disposedTextures).not.toContain(tex2);

    // Engine dispose must dispose tex2 AND the owned plinth texture
    plinthSlab = null;
    void plinthSlab;
    engine.dispose();
    expect(disposedTextures).toContain(tex2);
    expect(disposedTextures.length).toBeGreaterThanOrEqual(3); // plinth + tex1 + tex2
  });

  it('cancelling mountSpec mid-attachment loop releases earlier attachment texture refcounts', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const released: string[] = [];
    let resolveSecond: ((value: THREE.Texture | null) => void) | null = null;
    let notifySecondStarted: (() => void) | null = null;
    const secondStarted = new Promise<void>((resolve) => {
      notifySecondStarted = resolve;
    });

    const engine = createTinyVerseEngine(canvas, {
      rendererFactory: () => renderer,
      assetResolver: {
        loadTexture: vi.fn((uri: string): Promise<THREE.Texture | null> => {
          if (uri.includes('att-2')) {
            notifySecondStarted?.();
            return new Promise<THREE.Texture | null>((resolve) => {
              resolveSecond = resolve;
            });
          }
          return Promise.resolve(new THREE.Texture());
        }),
        releaseTexture: vi.fn((uri: string) => {
          released.push(uri);
        }),
        registerProtocol: vi.fn(),
        disposeAll: vi.fn(),
        getStats: () => ({
          cachedEntries: 0,
          activeRefs: 0,
          inFlight: 0,
          hits: 0,
          misses: 0,
          evictions: 0,
          disposed: 0,
        }),
      },
    });
    await engine.init();

    const spec = makeBaseSpec({
      attachments: [
        {
          id: 'a1',
          kind: 'cutout_25d',
          anchor: { mode: 'slot', slotId: 'door_front' },
          source: { assetUri: 'https://example.com/att-1.png', grid: [3, 2], cell: [0, 0] },
        },
        {
          id: 'a2',
          kind: 'cutout_25d',
          anchor: { mode: 'slot', slotId: 'corner_left' },
          source: { assetUri: 'https://example.com/att-2.png', grid: [3, 2], cell: [1, 0] },
        },
      ],
    });

    const p1 = engine.loadSpec(spec, { animateEntrance: false });
    await secondStarted;
    const p2 = engine.loadSpec(makeBaseSpec({ id: 'newer', attachments: [] }), {
      animateEntrance: false,
    });
    (resolveSecond as ((value: THREE.Texture | null) => void) | null)?.(new THREE.Texture());
    await Promise.all([p1, p2]);

    expect(released).toContain('https://example.com/att-1.png');
    expect(released).toContain('https://example.com/att-2.png');
    engine.dispose();
  });

  it('dispose() during in-flight init() disposes the initialized renderer cleanly', async () => {
    const canvas = makeFakeCanvas();
    let resolveInit: (() => void) | null = null;
    const renderer = makeFakeRenderer();
    renderer.init.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveInit = resolve;
        }),
    );

    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    const initPromise = engine.init();
    engine.dispose();
    (resolveInit as (() => void) | null)?.();
    await initPromise;

    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(renderer.isDisposed()).toBe(true);
  });

  it('restoreViewState preserves capped 4K pixelRatio (<= 2_800_000 backing pixels) across round-trip', async () => {
    const canvas = makeFakeCanvas(3840, 2160);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();
    await engine.loadSpec(makeBaseSpec(), { animateEntrance: false });

    engine.setViewportSize(3840, 2160);
    const saved = engine.captureViewState();
    expect(saved.pixelRatio).toBeLessThan(1);
    expect(3840 * saved.pixelRatio * (2160 * saved.pixelRatio)).toBeLessThanOrEqual(2_800_000);

    engine.setViewportSize(1080, 1080, 1);
    expect(engine.captureViewState().pixelRatio).toBe(1);

    engine.restoreViewState(saved);
    const restored = engine.captureViewState();
    expect(restored.width).toBe(3840);
    expect(restored.height).toBe(2160);
    expect(restored.pixelRatio).toBeCloseTo(saved.pixelRatio, 6);
    expect(restored.width * restored.pixelRatio * (restored.height * restored.pixelRatio)).toBeLessThanOrEqual(
      2_800_000,
    );

    engine.dispose();
  });

  it('L1 palette-only updates refresh live and batched vertex-role materials without hex collisions or snapping mood transitions', async () => {
    const bakeSpy = vi.spyOn(staticBatcher, 'bakeStaticSubtree');
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });

    const baseToon = createToonStyle();
    const applyEnvSpy = vi.fn(
      (state: unknown, env: TinySceneSpec['environment'], palette: TinySceneSpec['palette']) => {
        baseToon.applyEnvironment?.(state as never, env, palette);
      },
    );
    engine.getRegistries().registerStyle({
      ...baseToon,
      applyEnvironment: applyEnvSpy,
    });

    // Register topper and layout using explicit paletteRole tags + a fixed #FFFFFF mesh with no role
    engine.getRegistries().registerKit({
      id: 'drink-kit',
      name: 'Drink Kit',
      presets: [],
      toppers: {
        flat_lid: (_topper, _container, ctx) => {
          const g = new THREE.Group();
          const cap = new THREE.Mesh(
            new THREE.BoxGeometry(0.1, 0.05, 0.1),
            createManagedMaterial({
              kind: 'toon',
              color: '#AAAAAA',
              uniforms: ctx.uniforms,
              paletteRole: 'secondary',
            }),
          );
          cap.name = 'topper_secondary';
          g.add(cap);
          return g;
        },
      },
      layouts: {
        annex_slide: (_spec, ctx) => {
          const g = new THREE.Group();
          const accentMesh = new THREE.Mesh(
            new THREE.BoxGeometry(0.1, 0.1, 0.1),
            createManagedMaterial({
              kind: 'toon',
              color: '#AAAAAA',
              uniforms: ctx.uniforms,
              paletteRole: 'accent',
            }),
          );
          accentMesh.name = 'layout_accent';
          const awningMesh = new THREE.Mesh(
            new THREE.BoxGeometry(0.1, 0.04, 0.1),
            createManagedMaterial({
              kind: 'toon',
              color: '#FFFFFF',
              uniforms: ctx.uniforms,
              paletteRole: 'awning0',
            }),
          );
          awningMesh.name = 'layout_awning0';
          const fixedWhite = new THREE.Mesh(
            new THREE.BoxGeometry(0.05, 0.05, 0.05),
            createManagedMaterial({
              kind: 'toon',
              color: '#FFFFFF',
              uniforms: ctx.uniforms,
            }),
          );
          fixedWhite.name = 'layout_fixed_white';
          g.add(accentMesh, awningMesh, fixedWhite);
          return g;
        },
      },
    });

    await engine.init();
    const street = createStreetAddon();
    const streetState = engine.useAddon(street);

    // Intentionally share initial hexes across secondary/accent (#AAAAAA) and awning0/fixed (#FFFFFF)
    const base = makeBaseSpec({
      palette: {
        primary: '#EFE7DB',
        secondary: '#AAAAAA',
        accent: '#AAAAAA',
        awning: ['#FFFFFF', '#4DA3D9'],
        ink: '#1F1A17',
      },
    });
    await engine.loadSpec(base, { animateEntrance: false });
    expect(bakeSpy).toHaveBeenCalledTimes(1);

    const active = streetState.host.getMounted()[0];
    let batchedMesh: THREE.Mesh | null = null;
    active.contentGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.name === 'batched_opaque_toon') {
        batchedMesh = obj;
      }
    });
    expect(batchedMesh).not.toBeNull();
    const roles = batchedMesh!.geometry.userData.paletteVertexRoles as Uint8Array;
    expect(roles).toBeInstanceOf(Uint8Array);
    expect(roles.includes(2)).toBe(true); // secondary
    expect(roles.includes(3)).toBe(true); // accent
    expect(roles.includes(4)).toBe(true); // awning0
    expect(roles.includes(0)).toBe(true); // fixed white

    // Start a mid-flight mood transition so we can prove palette-only L1 never snaps it
    engine.setMood('sunset', false);
    const applyEnvCallsBeforePalette = applyEnvSpy.mock.calls.length;
    const lightBeforePalette = streetState.host.uniforms.getLightColor();

    // Update palette roles distinctly (including splitting shared #AAAAAA and changing awning0 away from #FFFFFF)
    const paletteSpec = structuredClone(base);
    paletteSpec.palette = {
      primary: '#123456',
      secondary: '#22AA44',
      accent: '#EE5522',
      awning: ['#3366FF', '#4DA3D9'],
      ink: '#221133',
    };
    const level1 = await engine.updateSpec(paletteSpec);
    expect(level1).toBe('L1_UNIFORM');
    expect(bakeSpy).toHaveBeenCalledTimes(1);

    // Must NOT call applyEnvironment or snap the active mood transition
    expect(applyEnvSpy).toHaveBeenCalledTimes(applyEnvCallsBeforePalette);
    expect(streetState.host.uniforms.getLightColor()).toBe(lightBeforePalette);

    // Verify baked vertex colors updated per role while fixed #FFFFFF stayed unchanged
    const colorAttr = batchedMesh!.geometry.getAttribute('color');
    const expSec = new THREE.Color('#22AA44');
    const expAcc = new THREE.Color('#EE5522');
    const expAwn0 = new THREE.Color('#3366FF');
    const expWhite = new THREE.Color('#FFFFFF');
    for (let i = 0; i < roles.length; i++) {
      const r = colorAttr.getX(i);
      const g = colorAttr.getY(i);
      const b = colorAttr.getZ(i);
      if (roles[i] === 2) {
        expect(r).toBeCloseTo(expSec.r, 5);
        expect(g).toBeCloseTo(expSec.g, 5);
        expect(b).toBeCloseTo(expSec.b, 5);
      } else if (roles[i] === 3) {
        expect(r).toBeCloseTo(expAcc.r, 5);
        expect(g).toBeCloseTo(expAcc.g, 5);
        expect(b).toBeCloseTo(expAcc.b, 5);
      } else if (roles[i] === 4) {
        expect(r).toBeCloseTo(expAwn0.r, 5);
        expect(g).toBeCloseTo(expAwn0.g, 5);
        expect(b).toBeCloseTo(expAwn0.b, 5);
      } else if (roles[i] === 0) {
        expect(r).toBeCloseTo(expWhite.r, 5);
        expect(g).toBeCloseTo(expWhite.g, 5);
        expect(b).toBeCloseTo(expWhite.b, 5);
      }
    }

    // Verify unbaked container primary and outline ink updated
    let foundUpdatedPrimary = false;
    let foundUpdatedInk = false;
    active.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m.userData?.toonSpec?.color?.toLowerCase() === '#123456') foundUpdatedPrimary = true;
        if (m.userData?.outlineSpec?.inkHex?.toLowerCase() === '#221133') foundUpdatedInk = true;
      }
    });
    expect(foundUpdatedPrimary).toBe(true);
    expect(foundUpdatedInk).toBe(true);

    // L2-only edit must NOT increment uniformUpdates or snap active mood transition
    const uniformsBeforeL2 = engine.getStats().uniformUpdates;
    const l2Only = structuredClone(paletteSpec);
    l2Only.attachments = [l2Only.attachments[0]];
    const level2 = await engine.updateSpec(l2Only);
    expect(level2).toBe('L2_ATTACHMENTS');
    expect(engine.getStats().uniformUpdates).toBe(uniformsBeforeL2);
    expect(applyEnvSpy).toHaveBeenCalledTimes(applyEnvCallsBeforePalette);
    expect(bakeSpy).toHaveBeenCalledTimes(1);

    engine.dispose();
  });

  it('applyAtmosphere updates the celestial sun visibility when transitioning between day and night', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();

    const street = createStreetAddon();
    const streetState = engine.useAddon(street);
    await engine.loadSpec(makeBaseSpec(), { animateEntrance: false });

    const sunGroup = streetState.host.scene.getObjectByName('weather_sun');
    expect(sunGroup).toBeDefined();
    expect(sunGroup!.visible).toBe(true);

    engine.setMood('night', true);
    expect(sunGroup!.visible).toBe(false);

    engine.setMood('day', true);
    expect(sunGroup!.visible).toBe(true);

    engine.dispose();
  });

  it('rounded_box decorations (crease, ribbon, frame, flap without topper color) update on L1 palette-only edits', async () => {
    const bakeSpy = vi.spyOn(staticBatcher, 'bakeStaticSubtree');
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();

    const street = createStreetAddon();
    const streetState = engine.useAddon(street);

    // Load rounded_box with ribbon + windowFront (no topper override)
    const ribbonSpec = makeBaseSpec({
      id: 'box-ribbon',
      container: {
        shape: 'rounded_box',
        width: 0.34,
        depth: 0.3,
        height: 0.36,
        bevelRadius: 0.025,
        lidStyle: 'ribbon',
        windowFront: true,
      },
      topper: undefined,
    });
    await engine.loadSpec(ribbonSpec, { animateEntrance: false });
    expect(bakeSpy).toHaveBeenCalledTimes(1);

    const nextRibbon = structuredClone(ribbonSpec);
    nextRibbon.palette = {
      primary: '#112233',
      secondary: '#44AA66',
      accent: '#DD4433',
      awning: ['#FFFFFF', '#DD4433'],
      ink: '#221144',
    };
    expect(await engine.updateSpec(nextRibbon)).toBe('L1_UNIFORM');
    expect(bakeSpy).toHaveBeenCalledTimes(1);

    const activeRibbon = streetState.host.getMounted()[0];
    const crease = activeRibbon.containerGroup.getObjectByName('container_lid_crease') as THREE.Mesh;
    const ribbonX = activeRibbon.containerGroup.getObjectByName('container_ribbon_x') as THREE.Mesh;
    const winGroup = activeRibbon.containerGroup.getObjectByName('container_window_front')!;
    const frameBar = winGroup.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.name !== 'container_window_glass',
    )!;
    expect((crease.material as THREE.Material).userData?.toonSpec?.color?.toLowerCase()).toBe('#221144');
    expect((ribbonX.material as THREE.Material).userData?.toonSpec?.color?.toLowerCase()).toBe('#dd4433');
    expect((frameBar.material as THREE.Material).userData?.toonSpec?.color?.toLowerCase()).toBe('#44aa66');

    // Load rounded_box with tuck_flap and NO topper so flap inherits secondary palette role
    const flapSpec = makeBaseSpec({
      id: 'box-flap',
      container: {
        shape: 'rounded_box',
        width: 0.34,
        depth: 0.3,
        height: 0.36,
        bevelRadius: 0.025,
        lidStyle: 'tuck_flap',
      },
      topper: undefined,
    });
    await engine.loadSpec(flapSpec, { animateEntrance: false });
    expect(bakeSpy).toHaveBeenCalledTimes(2);

    const nextFlap = structuredClone(flapSpec);
    nextFlap.palette.secondary = '#7733CC';
    expect(await engine.updateSpec(nextFlap)).toBe('L1_UNIFORM');
    expect(bakeSpy).toHaveBeenCalledTimes(2);

    const activeFlap = streetState.host.getMounted()[0];
    const flap = activeFlap.containerGroup.getObjectByName('container_lid_flap') as THREE.Mesh;
    expect((flap.material as THREE.Material).userData?.toonSpec?.color?.toLowerCase()).toBe('#7733cc');

    engine.dispose();
  });

  it('skips default plinth on parametric_tiers and studio specs without spec.plinth while preserving plinth on drink/box dioramas', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });

    const addonHooks = { host: null as any };
    engine.useAddon({
      id: 'plinth-probe',
      attach(host) {
        addonHooks.host = host;
        return {};
      },
    });
    await engine.init();

    // 1. parametric_tiers + studio without spec.plinth -> NO plinth
    await engine.loadSpec(
      makeBaseSpec({
        id: 'cake-studio',
        kit: 'cake-kit',
        style: 'studio',
        container: {
          shape: 'parametric_tiers',
          tiers: [{ radius: 0.45, height: 0.25, shape: 'round', color: '#FFF5EB' }],
        },
        surfaces: {},
        attachments: [],
        layout: undefined,
        topper: undefined,
        plinth: undefined,
      }),
      { animateEntrance: false },
    );
    const cakeStudioRec = addonHooks.host.getMounted()[0];
    expect(cakeStudioRec.root.getObjectByName('plinth')).toBeUndefined();
    expect(cakeStudioRec.localBox.isEmpty()).toBe(false);
    expect(cakeStudioRec.restingWorldBox.isEmpty()).toBe(false);

    // 2. parametric_tiers + toon without spec.plinth -> NO plinth
    await engine.loadSpec(
      makeBaseSpec({
        id: 'cake-toon',
        kit: 'cake-kit',
        style: 'toon',
        container: {
          shape: 'parametric_tiers',
          tiers: [{ radius: 0.45, height: 0.25, shape: 'round', color: '#FFF5EB' }],
        },
        surfaces: {},
        attachments: [],
        layout: undefined,
        topper: undefined,
        plinth: undefined,
      }),
      { animateEntrance: false },
    );
    expect(addonHooks.host.getMounted()[0].root.getObjectByName('plinth')).toBeUndefined();

    // 3. frustum + studio without spec.plinth -> NO plinth
    await engine.loadSpec(
      makeBaseSpec({
        id: 'drink-studio',
        style: 'studio',
        plinth: undefined,
        attachments: [],
      }),
      { animateEntrance: false },
    );
    expect(addonHooks.host.getMounted()[0].root.getObjectByName('plinth')).toBeUndefined();

    // 4. frustum + toon WITH spec.plinth -> HAS plinth
    await engine.loadSpec(
      makeBaseSpec({
        id: 'drink-toon',
        style: 'toon',
        plinth: { style: 'grass_curb', size: PLINTH_SIZE },
        attachments: [],
      }),
      { animateEntrance: false },
    );
    expect(addonHooks.host.getMounted()[0].root.getObjectByName('plinth')).toBeDefined();

    // 5. rounded_box + toon without spec.plinth -> HAS default plinth
    await engine.loadSpec(
      makeBaseSpec({
        id: 'box-toon-default',
        kit: 'box-kit',
        style: 'toon',
        container: {
          shape: 'rounded_box',
          width: 0.34,
          depth: 0.3,
          height: 0.36,
          bevelRadius: 0.025,
          lidStyle: 'flat',
        },
        plinth: undefined,
        attachments: [],
        topper: undefined,
        layout: undefined,
      }),
      { animateEntrance: false },
    );
    expect(addonHooks.host.getMounted()[0].root.getObjectByName('plinth')).toBeDefined();

    engine.dispose();
  });

  it('disposes procedural_3d partFactory registered textures once across L2 update/removal, stale-token abort, and dispose, and disposes unused L2 outlineMat', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const pendingRef: { resolve: ((tex: THREE.Texture | null) => void) | null } = { resolve: null };
    let notifyPendingStarted: (() => void) | null = null;
    const pendingStarted = new Promise<void>((resolve) => {
      notifyPendingStarted = resolve;
    });

    const engine = createTinyVerseEngine(canvas, {
      rendererFactory: () => renderer,
      assetResolver: {
        loadTexture: async (uri: string) => {
          if (uri === 'pending-cutout') {
            notifyPendingStarted?.();
            return new Promise<THREE.Texture | null>((resolve) => {
              pendingRef.resolve = resolve;
            });
          }
          return null;
        },
        releaseTexture: () => {},
        registerProtocol: () => {},
        disposeAll: () => {},
        getStats: () => ({
          cachedEntries: 0,
          activeRefs: 0,
          inFlight: 0,
          hits: 0,
          misses: 0,
          evictions: 0,
          disposed: 0,
        }),
      },
    });

    const createdTextures: Array<{ tex: THREE.Texture; spy: ReturnType<typeof vi.spyOn> }> = [];
    engine.getRegistries().registerKit({
      id: 'cake-kit',
      name: 'Cake Kit',
      presets: [],
      parts: {
        textured_topper: (_att, ctx) => {
          const tex = new THREE.DataTexture(new Uint8Array([255, 220, 180, 255]), 1, 1);
          const spy = vi.spyOn(tex, 'dispose');
          createdTextures.push({ tex, spy });
          // Register twice intentionally to verify deduplication prevents double-dispose
          ctx.registerTexture?.(tex);
          ctx.registerTexture?.(tex);
          const g = new THREE.Group();
          const mesh = new THREE.Mesh(
            new THREE.PlaneGeometry(0.1, 0.1),
            new THREE.MeshBasicMaterial({ map: tex }),
          );
          g.add(mesh);
          return g;
        },
      },
    });

    await engine.init();

    const makeCakeWithToppers = (attachments: TinySceneSpec['attachments']): TinySceneSpec =>
      makeBaseSpec({
        id: 'cake-tex-test',
        kit: 'cake-kit',
        style: 'studio',
        container: {
          shape: 'parametric_tiers',
          tiers: [{ radius: 0.45, height: 0.25, shape: 'round', color: '#FFF5EB' }],
        },
        surfaces: {},
        layout: undefined,
        topper: undefined,
        plinth: undefined,
        attachments,
      });

    // 1. Initial mount creates tex0
    await engine.loadSpec(
      makeCakeWithToppers([
        {
          id: 'topper-a',
          kind: 'procedural_3d',
          anchor: { mode: 'surface', surfaceId: 'tier_0', uv: [0.5, 0.5] },
          source: { partId: 'textured_topper' },
        },
      ]),
      { animateEntrance: false },
    );
    expect(createdTextures).toHaveLength(1);
    expect(createdTextures[0].spy).toHaveBeenCalledTimes(0);

    // 2. L2 update replaces topper-a (creates tex1, disposes tex0 once) and disposes unused outlineMat
    const matDisposeSpy = vi.spyOn(THREE.MeshBasicNodeMaterial.prototype, 'dispose');
    expect(
      await engine.updateSpec(
        makeCakeWithToppers([
          {
            id: 'topper-a',
            kind: 'procedural_3d',
            anchor: { mode: 'surface', surfaceId: 'tier_0', uv: [0.65, 0.5] },
            source: { partId: 'textured_topper' },
          },
        ]),
      ),
    ).toBe('L2_ATTACHMENTS');
    expect(createdTextures).toHaveLength(2);
    expect(createdTextures[0].spy).toHaveBeenCalledTimes(1);
    expect(createdTextures[1].spy).toHaveBeenCalledTimes(0);
    // Unused outlineMat created during L2_ATTACHMENTS must have been disposed immediately
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);
    matDisposeSpy.mockRestore();

    // 3. L2 removal disposes tex1 once
    expect(await engine.updateSpec(makeCakeWithToppers([]))).toBe('L2_ATTACHMENTS');
    expect(createdTextures[1].spy).toHaveBeenCalledTimes(1);

    // 4. Stale-token abort during L2_ATTACHMENTS disposes staged tex2 once
    const pendingL2 = engine.updateSpec(
      makeCakeWithToppers([
        {
          id: 'topper-b',
          kind: 'procedural_3d',
          anchor: { mode: 'surface', surfaceId: 'tier_0', uv: [0.5, 0.5] },
          source: { partId: 'textured_topper' },
        },
        {
          id: 'cutout-pending',
          kind: 'cutout_25d',
          anchor: { mode: 'surface', surfaceId: 'tier_0', uv: [0.3, 0.5] },
          source: { assetUri: 'pending-cutout', grid: [1, 1], cell: [0, 0] },
        },
      ]),
    );
    await pendingStarted;
    expect(createdTextures).toHaveLength(3);
    const supersede = engine.loadSpec(
      makeCakeWithToppers([
        {
          id: 'topper-c',
          kind: 'procedural_3d',
          anchor: { mode: 'surface', surfaceId: 'tier_0', uv: [0.5, 0.5] },
          source: { partId: 'textured_topper' },
        },
      ]),
      { animateEntrance: false },
    );
    pendingRef.resolve?.(new THREE.Texture());
    expect(await pendingL2).toBe('none');
    await supersede;
    expect(createdTextures[2].spy).toHaveBeenCalledTimes(1);
    expect(createdTextures).toHaveLength(4);
    expect(createdTextures[3].spy).toHaveBeenCalledTimes(0);

    // 5. engine.dispose() disposes tex3 exactly once
    engine.dispose();
    expect(createdTextures[3].spy).toHaveBeenCalledTimes(1);
  });
});
