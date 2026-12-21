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
  createTinyVerseEngine,
  easeInOutCubic,
} from '@tinyverse/engine';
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

    const saved = engine.captureViewState();
    expect(saved.width).toBe(640);
    expect(saved.height).toBe(480);
    expect(saved.pixelRatio).toBe(1.5);
    expect(saved.backdropVisible).toBe(true);
    expect(saved.mood).toBe('day');
    expect(saved.weather).toBe('clear');

    engine.setViewportSize(1024, 1024, 1);
    engine.setCameraPose({ azimuthRad: Math.PI, elevationRad: 0.35, zoom: 1.4 });
    engine.setBackdropVisible(false);
    engine.setMood('night', true);
    engine.setWeather('snow', true);
    engine.setWindSpeed(28, true);
    const beforeRender = renderer.getRenderCalls();
    engine.renderOnce();
    expect(renderer.getRenderCalls()).toBe(beforeRender + 1);

    const altered = engine.captureViewState();
    expect(altered.width).toBe(1024);
    expect(altered.backdropVisible).toBe(false);
    expect(altered.cameraZoom).toBeCloseTo(1.4, 5);
    expect(altered.mood).toBe('night');

    engine.restoreViewState(saved);
    const restored = engine.captureViewState();
    expect(restored.width).toBe(640);
    expect(restored.height).toBe(480);
    expect(restored.pixelRatio).toBe(1.5);
    expect(restored.backdropVisible).toBe(true);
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
