import * as THREE from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  PLINTH_SIZE,
  type AddonPlugin,
  type CameraPresetId,
  type TinySceneSpec,
} from '@tinyverse/schema';
import {
  classifySpecDiff,
  createCameraRig,
  createTinyVerseEngine,
  type EngineAddonHost,
} from '@tinyverse/engine';
import { renderMoodPack, renderSnapshot } from '@tinyverse/engine/export';
import {
  createBillboardCutoutRig,
  createExtrudedCutoutMesh,
} from '@tinyverse/engine/cutout';
import {
  createSharedOutlineMaterial,
  createSharedSceneUniforms,
} from '../src/materials/index';
import * as staticBatcher from '../src/geometry/staticBatcher';

function makeBaseSpec(overrides: Partial<TinySceneSpec> = {}): TinySceneSpec {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'scene-001',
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
          date: '2026-12-22',
          note: 'Cozy corner',
          rating: 5,
        },
      },
    },
    attachments: [
      {
        id: 'att-1',
        kind: 'cutout_25d',
        anchor: { mode: 'slot', slotId: 'door_front' },
        source: { grid: [3, 2], cell: [0, 0] },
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
  return canvas as unknown as HTMLCanvasElement;
}

function makeFakeRenderer(renderImpl?: () => void) {
  let pixelRatio = 1;
  let clearAlpha = 0;
  let renderCalls = 0;
  let disposed = false;
  return {
    backend: { isWebGPUBackend: true },
    init: vi.fn(async () => {}),
    render: vi.fn(() => {
      renderCalls += 1;
      renderImpl?.();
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

function makeCutoutCtx() {
  const uniforms = createSharedSceneUniforms();
  return {
    uniforms,
    outlineMat: createSharedOutlineMaterial('#1F1A17', uniforms),
  };
}

function makeSizedTexture(width: number, height: number): THREE.Texture {
  const tex = new THREE.Texture();
  tex.image = { width, height };
  return tex;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CameraRig dual-projection and preset poses', () => {
  it('switches cleanly between orthographic and perspective (FOV 40°), preserving world direction and framing', () => {
    const target = new THREE.Vector3(0, 0.27, 0);
    const rig = createCameraRig({ projection: 'orthographic', fovDeg: 40 });

    expect(rig.getProjection()).toBe('orthographic');
    expect(rig.getFovDeg()).toBe(40);
    const orthoCam = rig.getActiveCamera();
    expect(orthoCam).toBeInstanceOf(THREE.OrthographicCamera);

    rig.updateViewport(800, 600, 0.64);
    const orthoDist = 8.0;
    const az = THREE.MathUtils.degToRad(45);
    const el = THREE.MathUtils.degToRad(26);
    orthoCam.position.set(
      target.x + Math.sin(az) * Math.cos(el) * orthoDist,
      target.y + Math.sin(el) * orthoDist,
      target.z + Math.cos(az) * Math.cos(el) * orthoDist,
    );
    orthoCam.lookAt(target);
    const dirBefore = orthoCam.position.clone().sub(target).normalize();
    const visibleHalfHBefore =
      (((orthoCam as THREE.OrthographicCamera).top -
        (orthoCam as THREE.OrthographicCamera).bottom) *
        0.5) /
      orthoCam.zoom;

    // Swap to perspective (FOV 40°)
    const perspCam = rig.setProjection('perspective', {
      fovDeg: 40,
      target,
      frustumHalf: 0.64,
      width: 800,
      height: 600,
    });
    expect(rig.getProjection()).toBe('perspective');
    expect(rig.getActiveCamera()).toBe(perspCam);
    expect(perspCam).toBeInstanceOf(THREE.PerspectiveCamera);
    expect((perspCam as THREE.PerspectiveCamera).fov).toBe(40);

    const dirPersp = perspCam.position.clone().sub(target).normalize();
    expect(dirPersp.x).toBeCloseTo(dirBefore.x, 5);
    expect(dirPersp.y).toBeCloseTo(dirBefore.y, 5);
    expect(dirPersp.z).toBeCloseTo(dirBefore.z, 5);

    const perspDist = rig.getCameraDistance();
    const expectedDist = visibleHalfHBefore / Math.tan(THREE.MathUtils.degToRad(20));
    expect(perspDist).toBeCloseTo(expectedDist, 4);
    expect(perspCam.position.distanceTo(target)).toBeCloseTo(expectedDist, 4);

    // Adjust distance explicitly and confirm persistence
    rig.setCameraDistance(2.5, target);
    expect(rig.getCameraDistance()).toBeCloseTo(2.5, 5);
    expect(perspCam.position.distanceTo(target)).toBeCloseTo(2.5, 5);
    const dirAfterDist = perspCam.position.clone().sub(target).normalize();
    expect(dirAfterDist.x).toBeCloseTo(dirBefore.x, 5);
    expect(dirAfterDist.y).toBeCloseTo(dirBefore.y, 5);
    expect(dirAfterDist.z).toBeCloseTo(dirBefore.z, 5);

    const visibleHalfHAt25 = 2.5 * Math.tan(THREE.MathUtils.degToRad(20));

    // Swap back to orthographic: world direction and visible framing match perspective
    const backToOrtho = rig.setProjection('orthographic', {
      target,
      frustumHalf: 0.64,
      width: 800,
      height: 600,
    });
    expect(rig.getProjection()).toBe('orthographic');
    expect(backToOrtho).toBeInstanceOf(THREE.OrthographicCamera);

    const dirOrthoBack = backToOrtho.position.clone().sub(target).normalize();
    expect(dirOrthoBack.x).toBeCloseTo(dirBefore.x, 5);
    expect(dirOrthoBack.y).toBeCloseTo(dirBefore.y, 5);
    expect(dirOrthoBack.z).toBeCloseTo(dirBefore.z, 5);

    const visibleHalfHAfter =
      (((backToOrtho as THREE.OrthographicCamera).top -
        (backToOrtho as THREE.OrthographicCamera).bottom) *
        0.5) /
      backToOrtho.zoom;
    expect(visibleHalfHAfter).toBeCloseTo(visibleHalfHAt25, 4);
  });

  it('computes finite poses for all 5 presets (hero_45, front, top, back, iso)', () => {
    const rig = createCameraRig({ projection: 'perspective', fovDeg: 40 });
    const bounds = new THREE.Box3(
      new THREE.Vector3(-0.35, 0, -0.35),
      new THREE.Vector3(0.35, 0.55, 0.35),
    );
    const presets: CameraPresetId[] = ['hero_45', 'front', 'top', 'back', 'iso'];

    const poses = presets.map((preset) => rig.computePresetPose(preset, bounds));
    for (let i = 0; i < presets.length; i++) {
      const pose = poses[i];
      expect(pose.preset).toBe(presets[i]);
      expect(Number.isFinite(pose.azimuthRad)).toBe(true);
      expect(Number.isFinite(pose.elevationRad)).toBe(true);
      expect(Number.isFinite(pose.zoom)).toBe(true);
      expect(Number.isFinite(pose.distance)).toBe(true);
      expect(pose.zoom).toBeGreaterThan(0);
      expect(pose.distance).toBeGreaterThan(0);
      expect(pose.target).toHaveLength(3);
      for (const coord of pose.target) {
        expect(Number.isFinite(coord)).toBe(true);
      }
      expect(pose.target[1]).toBeCloseTo(0.275, 4);
    }

    const byPreset = Object.fromEntries(poses.map((p) => [p.preset, p])) as Record<
      CameraPresetId,
      (typeof poses)[number]
    >;
    expect(byPreset.top.elevationRad).toBeGreaterThan(byPreset.iso.elevationRad);
    expect(byPreset.iso.elevationRad).toBeGreaterThan(byPreset.hero_45.elevationRad);
    expect(Math.abs(byPreset.back.azimuthRad - byPreset.front.azimuthRad)).toBeCloseTo(Math.PI, 4);
  });
});

describe('multi-addon hooks, snapshot wrapping, SurfaceDescriptor, and updateSpec(spec, specId)', () => {
  it('fires hooks for multiple concurrent addons and unsubscribing addon 1 leaves addon 2 active', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();

    const log: string[] = [];
    let unsub1: (() => void) | null = null;
    let hostRef: EngineAddonHost | null = null;

    const addon1: AddonPlugin<EngineAddonHost, { unsub: () => void }> = {
      id: 'addon-1',
      attach(host) {
        hostRef = host;
        const unsub = host.registerAddonHooks({
          onClear: () => log.push('a1:clear'),
          onTriggerAttachment: (id) => {
            log.push(`a1:trigger:${id}`);
            return id === 'only-1';
          },
          onBeforeSnapshot: () => log.push('a1:before'),
          onAfterSnapshot: () => log.push('a1:after'),
        });
        unsub1 = unsub;
        return { unsub };
      },
      dispose(state) {
        state.unsub();
      },
    };

    const addon2: AddonPlugin<EngineAddonHost, { unsub: () => void }> = {
      id: 'addon-2',
      attach(host) {
        const unsub = host.registerAddonHooks({
          onClear: () => log.push('a2:clear'),
          onTriggerAttachment: (id) => {
            log.push(`a2:trigger:${id}`);
            return id === 'only-2';
          },
          onBeforeSnapshot: () => log.push('a2:before'),
          onAfterSnapshot: () => log.push('a2:after'),
        });
        return { unsub };
      },
      dispose(state) {
        state.unsub();
      },
    };

    engine.useAddon(addon1);
    engine.useAddon(addon2);

    // Passing null must be safe and must not clear addon 1 or addon 2
    const nullUnsub = hostRef!.registerAddonHooks(null);
    nullUnsub();

    hostRef!.clearMounted();
    expect(log).toEqual(['a1:clear', 'a2:clear']);

    log.length = 0;
    engine.renderOnce();
    expect(log).toContain('a1:before');
    expect(log).toContain('a2:before');
    expect(log).toContain('a1:after');
    expect(log).toContain('a2:after');

    // Unsubscribe addon 1 (twice to confirm idempotency)
    unsub1!();
    unsub1!();

    log.length = 0;
    hostRef!.clearMounted();
    expect(log).toEqual(['a2:clear']);

    log.length = 0;
    engine.renderOnce();
    expect(log).toEqual(['a2:before', 'a2:after']);

    engine.dispose();
  });

  it('updateSpec(spec, specId) targets a matching mounted plot without clobbering sibling plots', async () => {
    const bakeSpy = vi.spyOn(staticBatcher, 'bakeStaticSubtree');
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'inspector',
      attach(host) {
        hostRef = host;
        return {};
      },
    });

    const specA = makeBaseSpec({ id: 'plot-a' });
    const specB = makeBaseSpec({ id: 'plot-b' });
    const token = hostRef!.nextLoadToken();
    await hostRef!.mountSpec(specA, [-1, 0], token, { deferPickSync: true });
    await hostRef!.mountSpec(specB, [1, 0], token, { deferPickSync: true });
    expect(hostRef!.getMounted()).toHaveLength(2);
    const bakesBefore = bakeSpy.mock.calls.length;

    // Unknown specId must not clobber either mounted plot
    const missed = await engine.updateSpec(makeBaseSpec({ id: 'plot-missing' }), 'plot-missing');
    expect(missed).toBe('none');
    expect(hostRef!.getMounted()).toHaveLength(2);

    // L2 update targeting plot-b modifies only plot-b and keeps plot-a intact
    const nextB = structuredClone(specB);
    nextB.attachments.push({
      id: 'att-b2',
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: 'corner_right' },
      source: { grid: [3, 2], cell: [1, 0] },
    });
    const l2Level = await engine.updateSpec(nextB, 'plot-b');
    expect(l2Level).toBe('L2_ATTACHMENTS');
    expect(bakeSpy.mock.calls.length).toBe(bakesBefore);

    const mountedAfterL2 = hostRef!.getMounted();
    expect(mountedAfterL2).toHaveLength(2);
    const plotAAfterL2 = mountedAfterL2.find((m) => m.spec.id === 'plot-a')!;
    const plotBAfterL2 = mountedAfterL2.find((m) => m.spec.id === 'plot-b')!;
    expect(plotAAfterL2.attachmentsById.size).toBe(1);
    expect(plotBAfterL2.attachmentsById.size).toBe(2);
    // Attachment node must carry logical userData.attachmentId for editor picking
    expect(plotBAfterL2.attachmentsById.get('att-b2')!.node.userData.attachmentId).toBe('att-b2');

    // L3 update targeting plot-b rebuilds only plot-b at its same position without clobbering plot-a
    const plotARootBefore = plotAAfterL2.root;
    const plotBPosBefore = plotBAfterL2.root.position.clone();
    const l3B = structuredClone(nextB);
    l3B.container = {
      shape: 'rounded_box',
      width: 0.34,
      depth: 0.3,
      height: 0.36,
      bevelRadius: 0.025,
    };
    const l3Level = await engine.updateSpec(l3B, 'plot-b');
    expect(l3Level).toBe('L3_STRUCTURAL');

    const mountedAfterL3 = hostRef!.getMounted();
    expect(mountedAfterL3).toHaveLength(2);
    const plotAAfterL3 = mountedAfterL3.find((m) => m.spec.id === 'plot-a')!;
    const plotBAfterL3 = mountedAfterL3.find((m) => m.spec.id === 'plot-b')!;
    expect(plotAAfterL3.root).toBe(plotARootBefore);
    expect(plotBAfterL3.root.position.x).toBeCloseTo(plotBPosBefore.x, 5);
    expect(plotBAfterL3.root.position.z).toBeCloseTo(plotBPosBefore.z, 5);
    expect(plotBAfterL3.spec.container.shape).toBe('rounded_box');

    engine.dispose();
  });

  it('wraps renderOnce safely with onBeforeSnapshot/onAfterSnapshot and round-trips projection and cameraDistance', async () => {
    const canvas = makeFakeCanvas();
    let shouldThrow = false;
    const renderer = makeFakeRenderer(() => {
      if (shouldThrow) throw new Error('render boom');
    });
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });

    // Register a perspective style to test projection switching & round-trip
    engine.getRegistries().registerStyle({
      id: 'studio',
      preferredProjection: 'perspective',
      cameraFovDeg: 40,
      setup: () => ({}),
    });

    const events: string[] = [];
    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'gizmo',
      attach(host) {
        hostRef = host;
        const unsub = host.registerAddonHooks({
          onBeforeSnapshot: () => events.push('before'),
          onAfterSnapshot: () => events.push('after'),
        });
        return { unsub };
      },
      dispose(state) {
        state.unsub();
      },
    });

    await engine.init();
    await engine.loadSpec(makeBaseSpec({ style: 'studio' }), { animateEntrance: false });
    expect(engine.getProjection()).toBe('perspective');

    // Standalone renderOnce wraps render() even when render throws
    events.length = 0;
    engine.renderOnce();
    expect(events).toEqual(['before', 'after']);

    events.length = 0;
    shouldThrow = true;
    expect(() => engine.renderOnce()).toThrow('render boom');
    expect(events).toEqual(['before', 'after']);
    shouldThrow = false;

    // captureViewState and restoreViewState are pure (no side-effect hook latching)
    events.length = 0;
    const saved = engine.captureViewState();
    expect(saved.projection).toBe('perspective');
    expect(saved.cameraFovDeg).toBe(40);
    expect(saved.cameraDistance).toBeGreaterThan(0);
    expect(events).toEqual([]);

    // Explicit bracket suppresses double-firing inside renderOnce and unwinds once
    engine.runBeforeSnapshotHooks();
    engine.renderOnce();
    expect(events).toEqual(['before']);
    engine.runAfterSnapshotHooks();
    engine.runAfterSnapshotHooks(); // idempotent when depth is already 0
    expect(events).toEqual(['before', 'after']);

    // Switch projection to orthographic via restoreViewState without firing snapshot hooks
    events.length = 0;
    const alteredDistance = saved.cameraDistance! * 1.5;
    engine.restoreViewState({
      ...saved,
      projection: 'orthographic',
      cameraDistance: 8.0,
    });
    expect(engine.getProjection()).toBe('orthographic');
    expect(events).toEqual([]);

    const savedPersp = {
      ...saved,
      projection: 'perspective' as const,
      cameraDistance: alteredDistance,
      cameraFovDeg: 40,
    };
    engine.restoreViewState(savedPersp);
    expect(engine.getProjection()).toBe('perspective');
    const roundTripped = engine.captureViewState();
    expect(roundTripped.projection).toBe('perspective');
    expect(roundTripped.cameraDistance).toBeCloseTo(alteredDistance, 4);
    expect(roundTripped.cameraFovDeg).toBe(40);
    engine.restoreViewState(roundTripped);

    // Host camera preset method must update camera to finite coordinates
    hostRef!.setCameraPreset('top', true);
    const camPos = hostRef!.camera.position;
    expect(Number.isFinite(camPos.x)).toBe(true);
    expect(Number.isFinite(camPos.y)).toBe(true);
    expect(Number.isFinite(camPos.z)).toBe(true);
    expect(camPos.y).toBeGreaterThan(camPos.z);

    engine.dispose();
  });

  it('isolates snapshot hook errors and only exits previously entered hooks', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();

    const log: string[] = [];
    const throwInAfter1 = true;
    engine.useAddon({
      id: 'h1',
      attach(host) {
        const unsub = host.registerAddonHooks({
          onBeforeSnapshot: () => {
            log.push('h1:before');
          },
          onAfterSnapshot: () => {
            log.push('h1:after');
            if (throwInAfter1) throw new Error('h1 cleanup boom');
          },
        });
        return { unsub };
      },
      dispose(s) {
        s.unsub();
      },
    });
    engine.useAddon({
      id: 'h2',
      attach(host) {
        const unsub = host.registerAddonHooks({
          onBeforeSnapshot: () => {
            log.push('h2:before');
            throw new Error('h2 enter boom');
          },
          onAfterSnapshot: () => {
            log.push('h2:after');
          },
        });
        return { unsub };
      },
      dispose(s) {
        s.unsub();
      },
    });
    engine.useAddon({
      id: 'h3',
      attach(host) {
        const unsub = host.registerAddonHooks({
          onBeforeSnapshot: () => log.push('h3:before'),
          onAfterSnapshot: () => log.push('h3:after'),
        });
        return { unsub };
      },
      dispose(s) {
        s.unsub();
      },
    });

    // h2 throws on enter: only h1's onAfterSnapshot runs (its error is isolated), original h2 error rethrows
    expect(() => engine.runBeforeSnapshotHooks()).toThrow('h2 enter boom');
    expect(log).toEqual(['h1:before', 'h2:before', 'h1:after']);

    // Depth must be reset to 0 so subsequent runAfterSnapshotHooks is a no-op
    log.length = 0;
    engine.runAfterSnapshotHooks();
    expect(log).toEqual([]);

    engine.dispose();
  });

  it('runs remaining onAfterSnapshot hooks when an earlier exit hook throws', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();

    const log: string[] = [];
    engine.useAddon({
      id: 'a',
      attach(host) {
        const unsub = host.registerAddonHooks({
          onBeforeSnapshot: () => log.push('a:before'),
          onAfterSnapshot: () => log.push('a:after'),
        });
        return { unsub };
      },
      dispose(s) {
        s.unsub();
      },
    });
    engine.useAddon({
      id: 'b',
      attach(host) {
        const unsub = host.registerAddonHooks({
          onBeforeSnapshot: () => log.push('b:before'),
          onAfterSnapshot: () => {
            log.push('b:after');
            throw new Error('b cleanup boom');
          },
        });
        return { unsub };
      },
      dispose(s) {
        s.unsub();
      },
    });

    engine.runBeforeSnapshotHooks();
    expect(() => engine.runAfterSnapshotHooks()).toThrow('b cleanup boom');
    expect(log).toEqual(['a:before', 'b:before', 'b:after', 'a:after']);

    engine.dispose();
  });

  it('brackets renderSnapshot and renderMoodPack with snapshot hooks once each', async () => {
    const canvas = makeFakeCanvas();
    (canvas as unknown as { toBlob: (cb: BlobCallback, type?: string) => void }).toBlob = (
      cb,
      type,
    ) => {
      cb(new Blob(['img'], { type: type ?? 'image/png' }));
    };
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    const log: string[] = [];
    engine.useAddon({
      id: 'gizmo',
      attach(host) {
        const unsub = host.registerAddonHooks({
          onBeforeSnapshot: () => log.push('before'),
          onAfterSnapshot: () => log.push('after'),
        });
        return { unsub };
      },
      dispose(s) {
        s.unsub();
      },
    });
    await engine.init();
    await engine.loadSpec(makeBaseSpec(), { animateEntrance: false });

    log.length = 0;
    await renderSnapshot(engine, { mood: 'day', transparent: true });
    // Export bracket fires before/after once; post-restore renderOnce wraps its own frame safely
    expect(log).toEqual(['before', 'after', 'before', 'after']);

    log.length = 0;
    await renderMoodPack(engine, { transparent: true });
    // All 3 mood renders share a single before/after bracket (+ 1 post-restore renderOnce wrap)
    expect(log).toEqual(['before', 'after', 'before', 'after']);

    engine.dispose();
  });

  it('does not double-scale perspective framing on setCameraPreset (immediate and animated)', async () => {
    const canvas = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    engine.getRegistries().registerStyle({
      id: 'studio',
      preferredProjection: 'perspective',
      cameraFovDeg: 40,
      setup: () => ({}),
    });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });

    await engine.init();
    const rigCheck = createCameraRig({ projection: 'perspective', fovDeg: 40 });
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(20));

    // Small container -> fitHalf = 0.45 (pose.zoom > 1 in ortho, must stay zoom=1 in perspective)
    await engine.loadSpec(
      makeBaseSpec({
        style: 'studio',
        container: {
          shape: 'parametric_tiers',
          tiers: [{ radius: 0.2, height: 0.12, shape: 'round', color: '#FFFFFF' }],
        },
        plinth: undefined,
        layout: undefined,
        topper: undefined,
        attachments: [],
      }),
      { animateEntrance: false },
    );
    const smallMounted = hostRef!.getMounted()[0];
    const smallPose = rigCheck.computePresetPose('front', smallMounted.restingWorldBox);
    const expectedSmallHalfH = smallPose.distance * tanHalfFov;

    engine.setCameraPreset('front', true);
    const smallCam = hostRef!.camera as THREE.PerspectiveCamera;
    expect(smallCam.zoom).toBe(1);
    const smallTarget = new THREE.Vector3(...smallPose.target);
    const actualSmallHalfH = (smallCam.position.distanceTo(smallTarget) * tanHalfFov) / smallCam.zoom;
    expect(actualSmallHalfH).toBeCloseTo(expectedSmallHalfH, 4);

    // Animated preset from zoomed-in state converges to zoom=1 and exact distance (no double scaling)
    engine.setCameraPose({ azimuthRad: 0.8, elevationRad: 0.35, zoom: 1.4 });
    engine.setCameraPreset('back', false);
    for (let i = 0; i < 20; i++) engine.step(0.03);
    const backPose = rigCheck.computePresetPose('back', smallMounted.restingWorldBox);
    expect(smallCam.zoom).toBeCloseTo(1, 4);
    expect(smallCam.position.distanceTo(new THREE.Vector3(...backPose.target))).toBeCloseTo(
      backPose.distance,
      4,
    );

    // Large container -> fitHalf = 1.2 (pose.zoom < 1 in ortho, must stay zoom=1 in perspective)
    await engine.loadSpec(
      makeBaseSpec({
        style: 'studio',
        container: {
          shape: 'parametric_tiers',
          tiers: [{ radius: 1.4, height: 1.2, shape: 'round', color: '#FFFFFF' }],
        },
        layout: undefined,
        topper: undefined,
        attachments: [],
      }),
      { animateEntrance: false },
    );
    const largeMounted = hostRef!.getMounted()[0];
    const largePose = rigCheck.computePresetPose('hero_45', largeMounted.restingWorldBox);
    expect(largePose.zoom).toBeLessThan(1);

    engine.setCameraPreset('hero_45', true);
    const largeCam = hostRef!.camera as THREE.PerspectiveCamera;
    expect(largeCam.zoom).toBe(1);
    const actualLargeHalfH =
      (largeCam.position.distanceTo(new THREE.Vector3(...largePose.target)) * tanHalfFov) /
      largeCam.zoom;
    expect(actualLargeHalfH).toBeCloseTo(largePose.distance * tanHalfFov, 4);

    engine.dispose();
  });

  it('tracks live perspective camera distance after external dolly across captureViewState, setCameraPose, and animated presets', async () => {
    const canvas = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    engine.getRegistries().registerStyle({
      id: 'studio',
      preferredProjection: 'perspective',
      cameraFovDeg: 40,
      setup: () => ({}),
    });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });

    await engine.init();
    await engine.loadSpec(makeBaseSpec({ style: 'studio' }), { animateEntrance: false });

    const beforeDolly = engine.captureViewState();
    const target = new THREE.Vector3(...beforeDolly.cameraTarget);
    const dir = hostRef!.camera.position.clone().sub(target).normalize();

    // Simulate OrbitControls dolly directly moving PerspectiveCamera.position
    const dolliedDist = 3.25;
    hostRef!.camera.position.copy(target).addScaledVector(dir, dolliedDist);

    const afterDolly = engine.captureViewState();
    expect(afterDolly.cameraDistance).toBeCloseTo(dolliedDist, 4);

    // setCameraPose must preserve the live dollied distance rather than snapping back to cached distance
    engine.setCameraPose({ azimuthRad: Math.PI / 2, elevationRad: 0.4 });
    expect(hostRef!.camera.position.distanceTo(target)).toBeCloseTo(dolliedDist, 4);

    // Animated preset starts smoothly from live post-dolly distance
    hostRef!.camera.position.copy(
      target
        .clone()
        .add(
          hostRef!.camera.position
            .clone()
            .sub(target)
            .normalize()
            .multiplyScalar(4.1),
        ),
    );
    engine.setCameraPreset('front', false);
    engine.step(0.02); // small step right at start of transition
    expect(hostRef!.camera.position.distanceTo(target)).toBeGreaterThan(3.5);

    engine.dispose();
  });

  it('exposes SurfaceDescriptor[] for parametric_tiers (including lower-tier innerExcludeRadius) via EngineAddonHost', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    await engine.init();

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'editor-test',
      attach(host) {
        hostRef = host;
        return {};
      },
    });

    const cakeSpec = makeBaseSpec({
      id: 'cake-2tier',
      container: {
        shape: 'parametric_tiers',
        tiers: [
          { radius: 0.3, height: 0.14, shape: 'round', color: '#FFE8D6' },
          { radius: 0.2, height: 0.12, shape: 'heart', color: '#FFFFFF' },
        ],
      },
      layout: undefined,
      topper: undefined,
      attachments: [],
    });

    await engine.loadSpec(cakeSpec, { animateEntrance: false });
    const descriptors = hostRef!.getSurfaceDescriptors('cake-2tier');
    expect(descriptors).toHaveLength(2);
    const tier0 = descriptors.find((d) => d.surfaceId === 'tier_0')!;
    const tier1 = descriptors.find((d) => d.surfaceId === 'tier_1')!;
    expect(tier0).toMatchObject({
      surfaceId: 'tier_0',
      shape: 'heart',
      centerY: 0.26,
      radiusX: 0.2,
      radiusZ: 0.2,
    });
    expect(tier0.innerExcludeRadius).toBeUndefined();
    expect(tier1).toMatchObject({
      surfaceId: 'tier_1',
      shape: 'round',
      centerY: 0.14,
      radiusX: 0.3,
      radiusZ: 0.3,
      innerExcludeRadius: 0.2,
      innerExcludeShape: 'heart',
    });

    engine.dispose();
  });

  it('gates parametric_tiers PBR/gradient and inscription L1 classification behind capability flags', () => {
    const base = makeBaseSpec({
      container: {
        shape: 'parametric_tiers',
        tiers: [
          { radius: 0.28, height: 0.14, shape: 'round', color: '#FFFFFF', roughness: 0.6 },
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
    });

    // Solid color-only tier edit is live right now -> L1_UNIFORM by default
    const colorOnly = structuredClone(base);
    if (colorOnly.container.shape === 'parametric_tiers') {
      colorOnly.container.tiers[0].color = '#FADADD';
    }
    expect(classifySpecDiff(base, colorOnly)).toBe('L1_UNIFORM');

    // Gradient / secondaryColor / roughness / sheen default to L3_STRUCTURAL until liveTierPbr=true
    const pbrEdit = structuredClone(base);
    if (pbrEdit.container.shape === 'parametric_tiers') {
      pbrEdit.container.tiers[0].color = '#FADADD';
      pbrEdit.container.tiers[0].gradient = true;
      pbrEdit.container.tiers[0].secondaryColor = '#FFF0F5';
      pbrEdit.container.tiers[0].roughness = 0.4;
      pbrEdit.container.tiers[0].sheen = 0.35;
    }
    expect(classifySpecDiff(base, pbrEdit)).toBe('L3_STRUCTURAL');
    expect(classifySpecDiff(base, pbrEdit, { liveTierPbr: true })).toBe('L1_UNIFORM');

    // Inscription edit defaults to L3_STRUCTURAL until liveInscription=true
    const inscriptionEdit = structuredClone(base);
    inscriptionEdit.surfaces.inscription!.inscription!.text = 'Congrats!';
    expect(classifySpecDiff(base, inscriptionEdit)).toBe('L3_STRUCTURAL');
    expect(classifySpecDiff(base, inscriptionEdit, { liveInscription: true })).toBe('L1_UNIFORM');

    // Structural edits stay L3_STRUCTURAL even when both capability flags are enabled
    const radiusChanged = structuredClone(base);
    if (radiusChanged.container.shape === 'parametric_tiers') {
      radiusChanged.container.tiers[0].radius = 0.32;
    }
    expect(
      classifySpecDiff(base, radiusChanged, { liveTierPbr: true, liveInscription: true }),
    ).toBe('L3_STRUCTURAL');

    const shapeChanged = structuredClone(base);
    if (shapeChanged.container.shape === 'parametric_tiers') {
      shapeChanged.container.tiers[0].shape = 'heart';
    }
    expect(
      classifySpecDiff(base, shapeChanged, { liveTierPbr: true, liveInscription: true }),
    ).toBe('L3_STRUCTURAL');

    const tierCountChanged = structuredClone(base);
    if (tierCountChanged.container.shape === 'parametric_tiers') {
      tierCountChanged.container.tiers.push({ radius: 0.18, height: 0.1, shape: 'round' });
    }
    expect(
      classifySpecDiff(base, tierCountChanged, { liveTierPbr: true, liveInscription: true }),
    ).toBe('L3_STRUCTURAL');
  });
});

describe('cutoutMesh non-square atlas cellAspect', () => {
  it('derives square cell aspect 1.0 from a 192x128 3x2 atlas instead of 2/3', () => {
    const ctx = makeCutoutCtx();
    const tex = makeSizedTexture(192, 128);
    const attachment = {
      id: 'square-cell',
      kind: 'cutout_25d' as const,
      anchor: { mode: 'slot' as const, slotId: 'door_front' },
      source: { grid: [3, 2] as [number, number], cell: [0, 0] as [number, number] },
      behavior: { style: 'billboard' as const, action: 'none' as const },
    };

    const rig = createBillboardCutoutRig({
      attachment,
      position: new THREE.Vector3(0, 0, 0),
      texture: tex,
      cellRgba: null,
      ctx,
    });
    const sprite = rig.billboard.children[0] as THREE.Mesh;
    const params = (sprite.geometry as THREE.PlaneGeometry).parameters;
    expect(params.width / params.height).toBeCloseTo(1.0, 5);

    const extruded = createExtrudedCutoutMesh({
      attachment: { ...attachment, behavior: { style: 'extruded', action: 'none' } },
      position: new THREE.Vector3(0, 0, 0),
      texture: tex,
      cellRgba: null,
      ctx,
    });
    const fallbackPlane = extruded.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.geometry instanceof THREE.PlaneGeometry,
    )!;
    const exParams = (fallbackPlane.geometry as THREE.PlaneGeometry).parameters;
    expect(exParams.width / exParams.height).toBeCloseTo(1.0, 5);

    // Missing image dimensions fall back to 1:1 square cell aspect
    const noDimsTex = new THREE.Texture();
    const fallbackRig = createBillboardCutoutRig({
      attachment,
      position: new THREE.Vector3(0, 0, 0),
      texture: noDimsTex,
      cellRgba: null,
      ctx,
    });
    const fbSprite = fallbackRig.billboard.children[0] as THREE.Mesh;
    const fbParams = (fbSprite.geometry as THREE.PlaneGeometry).parameters;
    expect(fbParams.width / fbParams.height).toBeCloseTo(1.0, 5);
  });
});
