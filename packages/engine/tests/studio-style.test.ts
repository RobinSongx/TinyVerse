import * as THREE from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  PLINTH_SIZE,
  type StudioLightPresetId,
  type TinySceneSpec,
} from '@tinyverse/schema';
import { createTinyVerseEngine, type EngineAddonHost } from '@tinyverse/engine';
import { renderSnapshot } from '@tinyverse/engine/export';
import {
  STUDIO_LIGHT_PRESETS,
  createStudioStyle,
  type StudioStyleState,
} from '@tinyverse/engine/styles/studio';

function makeSpec(overrides: Partial<TinySceneSpec> = {}): TinySceneSpec {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'studio-scene-001',
    kit: 'cake-kit',
    style: 'studio',
    container: {
      shape: 'parametric_tiers',
      tiers: [{ radius: 0.75, height: 0.4, shape: 'round', color: '#FFF8EE' }],
    },
    surfaces: {},
    attachments: [],
    palette: {
      primary: '#FFF8EE',
      secondary: '#F6C6D0',
      accent: '#DFBC70',
      awning: ['#FFFFFF', '#F6C6D0'],
      ink: '#1F1A17',
    },
    environment: {
      mood: 'day',
      weather: 'clear',
      windSpeedKmh: 0,
      studioLightPreset: 'patisserie_warm',
    },
    ...overrides,
  };
}

function makeToonSpec(overrides: Partial<TinySceneSpec> = {}): TinySceneSpec {
  return makeSpec({
    id: 'toon-scene-001',
    kit: 'drink-kit',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.24,
      bottomRadius: 0.17,
      height: 0.42,
      translucent: false,
    },
    plinth: { style: 'grass_curb', size: PLINTH_SIZE },
    environment: {
      mood: 'day',
      weather: 'clear',
      windSpeedKmh: 8,
      particles: ['steam'],
    },
    ...overrides,
  });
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
    toBlob: (cb: BlobCallback, type?: string) => {
      cb(new Blob(['png'], { type: type ?? 'image/png' }));
    },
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

function makeFakeRenderer(
  opts: { onRender?: () => void } = {},
) {
  let pixelRatio = 1;
  let clearAlpha = 0;
  return {
    backend: { isWebGPUBackend: true },
    init: vi.fn(async () => {}),
    render: vi.fn(() => {
      opts.onRender?.();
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
    dispose: vi.fn(() => {}),
    shadowMap: { enabled: false, type: THREE.BasicShadowMap },
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1.0,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('@tinyverse/engine/styles/studio', () => {
  it('(a) declares perspective projection, 40deg FOV, STUDIO_LIGHT_PRESETS, and safe configureRenderer', () => {
    const studio = createStudioStyle();
    expect(studio.id).toBe('studio');
    expect(studio.preferredProjection).toBe('perspective');
    expect(studio.cameraFovDeg).toBe(40);
    expect(typeof studio.configureRenderer).toBe('function');
    expect(typeof studio.updateTurntableRadius).toBe('function');

    const presetIds: StudioLightPresetId[] = [
      'patisserie_warm',
      'minimal_bright',
      'editorial_moody',
    ];
    for (const id of presetIds) {
      expect(STUDIO_LIGHT_PRESETS[id]).toBeDefined();
      expect(STUDIO_LIGHT_PRESETS[id].id).toBe(id);
    }

    // Minimal renderer without shadowMap/toneMapping must not throw
    expect(() => studio.configureRenderer!({})).not.toThrow();
    expect(() => studio.configureRenderer!(null)).not.toThrow();

    // Capable renderer receives ACESFilmicToneMapping + shadowMap enabled
    const mockRenderer = makeFakeRenderer();
    studio.configureRenderer!(mockRenderer);
    expect(mockRenderer.shadowMap.enabled).toBe(true);
    expect(mockRenderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(mockRenderer.toneMappingExposure).toBeCloseTo(0.96, 4);
  });

  it('(b) setup() mounts 3-point + front-bounce lights, porcelain/gold/oak turntable seated at y = -0.008, and shadow catcher at y = -0.228 without throwing in headless mode', () => {
    const scene = new THREE.Scene();
    const studio = createStudioStyle();
    const spec = makeSpec();

    const state = studio.setup!({ scene, renderer: makeFakeRenderer() }, spec);

    // 4 lights: hemi + key + fill + front bounce
    const hemiLights = scene.children.filter((c) => c instanceof THREE.HemisphereLight);
    const dirLights = scene.children.filter((c) => c instanceof THREE.DirectionalLight);
    expect(hemiLights).toHaveLength(1);
    expect(dirLights).toHaveLength(3);

    const keyLight = dirLights.find((l) => l.castShadow) as THREE.DirectionalLight;
    expect(keyLight).toBeDefined();
    expect(keyLight.position.toArray()).toEqual([3.4, 5.2, 3.2]);
    expect(keyLight.shadow.mapSize.x).toBe(1024);
    expect(keyLight.shadow.mapSize.y).toBe(1024);

    // Turntable hierarchy & seated elevations
    const turntable = scene.getObjectByName('studio-turntable');
    expect(turntable).toBeDefined();
    const plate = turntable!.getObjectByName('turntable-plate') as THREE.Mesh;
    const rim = turntable!.getObjectByName('turntable-gold-rim') as THREE.Mesh;
    const foot = turntable!.getObjectByName('turntable-oak-foot') as THREE.Mesh;
    const plinth = turntable!.getObjectByName('turntable-oak-plinth') as THREE.Mesh;
    const shadowCatcher = turntable!.getObjectByName('studio-shadow-catcher') as THREE.Mesh;

    expect(plate).toBeInstanceOf(THREE.Mesh);
    expect(rim).toBeInstanceOf(THREE.Mesh);
    expect(foot).toBeInstanceOf(THREE.Mesh);
    expect(plinth).toBeInstanceOf(THREE.Mesh);
    expect(shadowCatcher).toBeInstanceOf(THREE.Mesh);

    expect(plate.material).toBeInstanceOf(THREE.MeshPhysicalNodeMaterial);
    expect(rim.material).toBeInstanceOf(THREE.MeshPhysicalNodeMaterial);
    expect(foot.material).toBeInstanceOf(THREE.MeshStandardNodeMaterial);
    expect(plinth.material).toBeInstanceOf(THREE.MeshStandardNodeMaterial);
    expect(shadowCatcher.material).toBeInstanceOf(THREE.ShadowMaterial);

    turntable!.updateMatrixWorld(true);
    const plateBox = new THREE.Box3().setFromObject(plate);
    expect(plateBox.max.y).toBeCloseTo(-0.008, 4);
    expect(plateBox.min.y).toBeCloseTo(-0.068, 4);
    expect(shadowCatcher.position.y).toBeCloseTo(-0.228, 4);
    expect(shadowCatcher.receiveShadow).toBe(true);
    expect(plate.receiveShadow).toBe(true);
    expect(plate.castShadow).toBe(true);

    expect(state.disposed).toBe(false);
    expect(scene.background).toBeInstanceOf(THREE.Color);
    expect(`#${(scene.background as THREE.Color).getHexString()}`.toUpperCase()).toBe(
      STUDIO_LIGHT_PRESETS.patisserie_warm.background.toUpperCase(),
    );

    studio.dispose!(state);
  });

  it('(b2) setup() gracefully survives throwing PMREMGenerator in headless environments', () => {
    const fromSceneSpy = vi
      .spyOn(THREE.PMREMGenerator.prototype, 'fromScene')
      .mockImplementation(() => {
        throw new Error('WebGPU not available in headless Node');
      });
    const disposeSpy = vi
      .spyOn(THREE.PMREMGenerator.prototype, 'dispose')
      .mockImplementation(() => {});
    const scene = new THREE.Scene();
    const studio = createStudioStyle();

    let state!: StudioStyleState;
    expect(() => {
      state = studio.setup!({ scene, renderer: makeFakeRenderer() }, makeSpec());
    }).not.toThrow();

    expect(fromSceneSpy).toHaveBeenCalledTimes(1);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(state.hasEnvMap).toBe(false);
    expect(scene.environment).toBeNull();
    studio.dispose!(state);
  });

  it('(c) applyEnvironment() switches cleanly across patisserie_warm, minimal_bright, and editorial_moody', () => {
    const scene = new THREE.Scene();
    const studio = createStudioStyle();
    const spec = makeSpec();
    const state = studio.setup!({ scene }, spec);

    const presets: StudioLightPresetId[] = [
      'patisserie_warm',
      'minimal_bright',
      'editorial_moody',
    ];
    for (const presetId of presets) {
      const cfg = STUDIO_LIGHT_PRESETS[presetId];
      studio.applyEnvironment!(
        state,
        { mood: 'day', weather: 'clear', studioLightPreset: presetId },
        spec.palette,
      );
      expect(state.preset).toBe(presetId);
      expect(`#${(scene.background as THREE.Color).getHexString()}`.toUpperCase()).toBe(
        cfg.background.toUpperCase(),
      );
      expect(scene.environmentIntensity).toBeCloseTo(cfg.envIntensity, 4);
      expect(state.hemiLight?.intensity).toBeCloseTo(cfg.hemiIntensity, 4);
      expect(state.keyLight?.intensity).toBeCloseTo(cfg.keyIntensity, 4);
      expect(state.fillLight?.intensity).toBeCloseTo(cfg.fillIntensity, 4);
      expect(state.frontBounceLight?.intensity).toBeCloseTo(cfg.frontBounceIntensity, 4);

      const plateMat = state.plateMesh!.material as THREE.MeshPhysicalNodeMaterial;
      expect(`#${plateMat.color.getHexString()}`.toUpperCase()).toBe(
        cfg.plateColor.toUpperCase(),
      );
      expect(plateMat.roughness).toBeCloseTo(cfg.plateRoughness, 4);

      const rimMat = state.rimMesh!.material as THREE.MeshPhysicalNodeMaterial;
      expect(rimMat.metalness).toBeCloseTo(cfg.rimMetalness, 4);
      expect(rimMat.roughness).toBeCloseTo(cfg.rimRoughness, 4);

      const shadowMat = state.shadowPlane!.material as THREE.ShadowMaterial;
      expect(shadowMat.opacity).toBeCloseTo(cfg.shadowOpacity, 4);
    }

    // Hiding backdrop keeps scene.background = null across applyEnvironment calls
    state.setBackdropVisible(false);
    expect(scene.background).toBeNull();
    studio.applyEnvironment!(
      state,
      { mood: 'sunset', weather: 'clear', studioLightPreset: 'minimal_bright' },
      spec.palette,
    );
    expect(scene.background).toBeNull();
    state.setBackdropVisible(true);
    expect(scene.background).toBeInstanceOf(THREE.Color);
    expect(`#${(scene.background as THREE.Color).getHexString()}`.toUpperCase()).toBe(
      STUDIO_LIGHT_PRESETS.minimal_bright.background.toUpperCase(),
    );

    studio.dispose!(state);
  });

  it('(d) updateTurntableRadius() scales plate/rim/foot/plinth smoothly clamped to [1.32, 1.65]', () => {
    const scene = new THREE.Scene();
    const studio = createStudioStyle();
    const state = studio.setup!({ scene }, makeSpec());

    // Initial base radius is 1.38
    expect(state.plateRadius).toBeCloseTo(1.38, 4);

    // Small cup (r=0.2) -> 0.2 + 0.38 = 0.58 -> clamped to 1.32
    studio.updateTurntableRadius(state, 0.2);
    expect(state.plateRadius).toBeCloseTo(1.32, 4);
    expect(state.plateMesh!.scale.x).toBeCloseTo(1.32, 4);
    expect(state.plateMesh!.scale.z).toBeCloseTo(1.32, 4);
    expect(state.rimMesh!.scale.x).toBeCloseTo(1.32, 4);
    expect(state.rimMesh!.scale.y).toBeCloseTo(1.32, 4);
    expect(state.footMesh!.scale.x).toBeCloseTo(1.32 / 1.38, 4);
    expect(state.plinthMesh!.scale.x).toBeCloseTo(1.32 / 1.38, 4);

    // Medium-large cake (r=1.08) -> 1.08 + 0.38 = 1.46 (inside clamp)
    studio.updateTurntableRadius(state, 1.08);
    expect(state.plateRadius).toBeCloseTo(1.46, 4);
    expect(state.plateMesh!.scale.x).toBeCloseTo(1.46, 4);
    expect(state.rimMesh!.scale.x).toBeCloseTo(1.46, 4);
    expect(state.footMesh!.scale.x).toBeCloseTo(1.46 / 1.38, 4);

    // Large 8in+ cake (r=1.5) -> 1.5 + 0.38 = 1.88 -> clamped to 1.65
    studio.updateTurntableRadius(state, 1.5);
    expect(state.plateRadius).toBeCloseTo(1.65, 4);
    expect(state.plateMesh!.scale.x).toBeCloseTo(1.65, 4);
    expect(state.rimMesh!.scale.x).toBeCloseTo(1.65, 4);
    expect(state.plinthMesh!.scale.x).toBeCloseTo(1.65 / 1.38, 4);

    // Invalid inputs clamp safely to 1.32
    studio.updateTurntableRadius(state, Number.NaN);
    expect(state.plateRadius).toBeCloseTo(1.32, 4);
    studio.updateTurntableRadius(state, -5);
    expect(state.plateRadius).toBeCloseTo(1.32, 4);

    studio.dispose!(state);
  });

  it('(e) dispose() removes lights/turntable, disposes all geometries/materials/PMREM target, and restores scene background/environment', () => {
    const fakeEnvTex = new THREE.Texture();
    const fakePmremTarget = {
      texture: fakeEnvTex,
      dispose: vi.fn(),
    };
    const fromSceneSpy = vi
      .spyOn(THREE.PMREMGenerator.prototype, 'fromScene')
      .mockReturnValue(fakePmremTarget as unknown as ReturnType<THREE.PMREMGenerator['fromScene']>);
    const pmremDisposeSpy = vi
      .spyOn(THREE.PMREMGenerator.prototype, 'dispose')
      .mockImplementation(() => {});

    const priorBg = new THREE.Color('#123456');
    const priorEnv = new THREE.Texture();
    const scene = new THREE.Scene();
    scene.background = priorBg;
    scene.environment = priorEnv;
    scene.environmentIntensity = 0.77;

    const studio = createStudioStyle();
    const state = studio.setup!({ scene, renderer: makeFakeRenderer() }, makeSpec());

    expect(fromSceneSpy).toHaveBeenCalledTimes(1);
    expect(scene.environment).toBe(fakeEnvTex);
    expect(scene.background).not.toBe(priorBg);
    expect(state.hasEnvMap).toBe(true);
    expect(pmremDisposeSpy).toHaveBeenCalledTimes(1);

    // Track dispose calls on every turntable geometry & material
    const disposedGeos: Array<{ spy: ReturnType<typeof vi.spyOn> }> = [];
    const disposedMats: Array<{ spy: ReturnType<typeof vi.spyOn> }> = [];
    state.turntableGroup!.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        disposedGeos.push({ spy: vi.spyOn(node.geometry, 'dispose') });
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const m of mats) {
          disposedMats.push({ spy: vi.spyOn(m, 'dispose') });
        }
      }
    });
    expect(disposedGeos).toHaveLength(5);
    expect(disposedMats).toHaveLength(5);

    studio.dispose!(state);
    // Double-dispose is safe and idempotent
    studio.dispose!(state);

    expect(state.disposed).toBe(true);
    expect(scene.children).toHaveLength(0);
    for (const g of disposedGeos) expect(g.spy).toHaveBeenCalledTimes(1);
    for (const m of disposedMats) expect(m.spy).toHaveBeenCalledTimes(1);
    expect(fakePmremTarget.dispose).toHaveBeenCalledTimes(1);

    expect(scene.background).toBe(priorBg);
    expect(`#${(scene.background as THREE.Color).getHexString()}`.toUpperCase()).toBe('#123456');
    expect(scene.environment).toBe(priorEnv);
    expect(scene.environmentIntensity).toBeCloseTo(0.77, 4);

    // Calls on a disposed handle must not mutate the restored scene or plate radius
    const radiusBeforePostDispose = state.plateRadius;
    studio.applyEnvironment!(
      state,
      { mood: 'night', weather: 'rain', studioLightPreset: 'editorial_moody' },
      makeSpec().palette,
    );
    state.setBackdropVisible(false);
    studio.updateTurntableRadius(state, 1.6);
    expect(scene.background).toBe(priorBg);
    expect(scene.environmentIntensity).toBeCloseTo(0.77, 4);
    expect(state.plateRadius).toBe(radiusBeforePostDispose);
  });

  it('(f) switches live TinyVerseEngine toon (ortho) -> studio (persp) -> toon (ortho) with renderer config, turntable sizing, transparent snapshot, and restoreViewState round-trip', async () => {
    const canvas = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const capturedBgsDuringRender: Array<THREE.Color | THREE.Texture | null> = [];
    let sceneRef: THREE.Scene | null = null;
    renderer.render.mockImplementation(() => {
      if (sceneRef) capturedBgsDuringRender.push(sceneRef.background);
    });

    const engine = createTinyVerseEngine(canvas, { rendererFactory: () => renderer });
    let hostRef: EngineAddonHost | null = null;
    const bridgeCalls: string[] = [];
    const setCameraSpy = vi.fn((_cam: THREE.OrthographicCamera | THREE.PerspectiveCamera) => {
      bridgeCalls.push('setCamera');
    });
    const syncAfterTeleportSpy = vi.fn(() => {
      bridgeCalls.push('syncAfterTeleport');
    });
    engine.useAddon({
      id: 'studio-probe',
      attach(host) {
        hostRef = host;
        sceneRef = host.scene;
        const target = new THREE.Vector3(0, 0.27, 0);
        host.registerControlsBridge({
          getAutoRotate: () => false,
          setAutoRotate: () => {},
          syncAfterTeleport: syncAfterTeleportSpy,
          getTarget: () => target.clone(),
          setTarget: (x, y, z) => target.set(x, y, z),
          setCamera: setCameraSpy,
        });
        return {};
      },
    });

    await engine.init();

    // 1. Mount toon (orthographic)
    await engine.loadSpec(makeToonSpec(), { animateEntrance: false });
    expect(engine.getProjection()).toBe('orthographic');
    expect(hostRef!.camera).toBeInstanceOf(THREE.OrthographicCamera);
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping);
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(hostRef!.scene.getObjectByName('studio-turntable')).toBeUndefined();

    engine.setCameraPose({ azimuthRad: 0.9, elevationRad: 0.45, zoom: 1.25 });
    const toonSaved = engine.captureViewState();
    expect(toonSaved.projection).toBe('orthographic');

    // Start an animated preset so we can verify switching cancels in-flight presetAnim
    engine.setCameraPreset('top', false);
    bridgeCalls.length = 0;

    // 2. Switch toon -> studio (perspective, FOV 40, schema-clamped cake radius=0.42 -> turntable=1.32, vs initial 1.38)
    await engine.loadSpec(
      makeSpec({
        container: {
          shape: 'parametric_tiers',
          tiers: [{ radius: 0.42, height: 0.35, shape: 'round', color: '#FFF8EE' }],
        },
        environment: {
          mood: 'day',
          weather: 'clear',
          windSpeedKmh: 0,
          studioLightPreset: 'editorial_moody',
        },
      }),
      { animateEntrance: false },
    );

    expect(engine.getProjection()).toBe('perspective');
    expect(hostRef!.camera).toBeInstanceOf(THREE.PerspectiveCamera);
    expect((hostRef!.camera as THREE.PerspectiveCamera).fov).toBe(40);
    expect(setCameraSpy).toHaveBeenLastCalledWith(hostRef!.camera);
    expect(syncAfterTeleportSpy).toHaveBeenCalled();
    expect(bridgeCalls.indexOf('setCamera')).toBeGreaterThanOrEqual(0);
    expect(bridgeCalls[bridgeCalls.indexOf('setCamera') + 1]).toBe('syncAfterTeleport');
    expect(renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(renderer.shadowMap.enabled).toBe(true);

    const turntable = hostRef!.scene.getObjectByName('studio-turntable');
    expect(turntable).toBeDefined();
    const plate = turntable!.getObjectByName('turntable-plate') as THREE.Mesh;
    expect(plate.scale.x).toBeCloseTo(1.32, 4);
    expect(
      `#${(hostRef!.scene.background as THREE.Color).getHexString()}`.toUpperCase(),
    ).toBe(STUDIO_LIGHT_PRESETS.editorial_moody.background.toUpperCase());

    // Mounting an additional plot at x=0.7 extends radial reach to 1.12 -> plate scales to 1.50
    await engine.loadSpec(
      makeSpec({
        id: 'studio-scene-002',
        container: {
          shape: 'parametric_tiers',
          tiers: [{ radius: 0.42, height: 0.3, shape: 'round', color: '#FFF8EE' }],
        },
        environment: {
          mood: 'day',
          weather: 'clear',
          windSpeedKmh: 0,
          studioLightPreset: 'editorial_moody',
        },
      }),
      { position: [0.7, 0], clearExisting: false, animateEntrance: false },
    );
    expect(plate.scale.x).toBeCloseTo(1.5, 4);

    // In-flight toon presetAnim was cancelled -> stepping must not jerk perspective camera to top view
    const perspPosBeforeStep = hostRef!.camera.position.clone();
    engine.step(0.1);
    expect(hostRef!.camera.position.distanceTo(perspPosBeforeStep)).toBeLessThan(1e-4);

    // Transparent snapshot in studio sets scene.background = null during snapshot render, then restores it
    capturedBgsDuringRender.length = 0;
    await renderSnapshot(engine, { transparent: true, mood: 'day' });
    expect(capturedBgsDuringRender.length).toBeGreaterThanOrEqual(2);
    expect(capturedBgsDuringRender[0]).toBeNull();
    expect(capturedBgsDuringRender[1]).toBeInstanceOf(THREE.Color);
    expect(hostRef!.scene.background).toBeInstanceOf(THREE.Color);
    expect(
      `#${(hostRef!.scene.background as THREE.Color).getHexString()}`.toUpperCase(),
    ).toBe(STUDIO_LIGHT_PRESETS.editorial_moody.background.toUpperCase());

    const studioSaved = engine.captureViewState();
    expect(studioSaved.projection).toBe('perspective');
    expect(studioSaved.cameraFovDeg).toBe(40);
    expect(Number.isFinite(studioSaved.cameraDistance)).toBe(true);

    // 3. Switch studio -> toon (orthographic)
    bridgeCalls.length = 0;
    await engine.loadSpec(makeToonSpec(), { animateEntrance: false });
    expect(engine.getProjection()).toBe('orthographic');
    expect(hostRef!.camera).toBeInstanceOf(THREE.OrthographicCamera);
    expect(setCameraSpy).toHaveBeenLastCalledWith(hostRef!.camera);
    expect(bridgeCalls.indexOf('setCamera')).toBeGreaterThanOrEqual(0);
    expect(bridgeCalls[bridgeCalls.indexOf('setCamera') + 1]).toBe('syncAfterTeleport');
    expect(hostRef!.scene.getObjectByName('studio-turntable')).toBeUndefined();
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping);
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(hostRef!.scene.background).toBeNull();

    // 4. restoreViewState() round-trip for both toon and studio views
    engine.restoreViewState(studioSaved);
    expect(engine.getProjection()).toBe('perspective');
    const studioRestored = engine.captureViewState();
    expect(studioRestored.cameraDistance).toBeCloseTo(studioSaved.cameraDistance!, 4);
    expect(studioRestored.cameraAzimuthRad).toBeCloseTo(studioSaved.cameraAzimuthRad, 4);
    expect(studioRestored.cameraElevationRad).toBeCloseTo(studioSaved.cameraElevationRad, 4);
    expect(studioRestored.cameraFovDeg).toBe(40);

    engine.restoreViewState(toonSaved);
    expect(engine.getProjection()).toBe('orthographic');
    const toonRestored = engine.captureViewState();
    expect(toonRestored.cameraAzimuthRad).toBeCloseTo(toonSaved.cameraAzimuthRad, 4);
    expect(toonRestored.cameraElevationRad).toBeCloseTo(toonSaved.cameraElevationRad, 4);
    expect(toonRestored.cameraZoom).toBeCloseTo(toonSaved.cameraZoom, 4);

    engine.dispose();
  });

  it('provides mood-responsive lightweight lights in toon mode for PBR meshes and disposes them on style switch and engine dispose', async () => {
    const canvas = makeFakeCanvas();
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(canvas, {
      rendererFactory: () => renderer,
      styles: [createStudioStyle()],
    });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'toon-light-probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });
    await engine.init();

    const collectLights = (root: THREE.Object3D): THREE.Light[] => {
      const lights: THREE.Light[] = [];
      root.traverse((obj) => {
        if (obj instanceof THREE.Light) lights.push(obj);
      });
      return lights;
    };

    // Start in studio mode with a cake (parametric_tiers) spec
    const cakeSpec = makeSpec({ style: 'studio' });
    await engine.loadSpec(cakeSpec, { animateEntrance: false });
    expect(collectLights(hostRef!.scene).length).toBeGreaterThanOrEqual(2);

    // Switch cake from studio -> toon
    await engine.loadSpec({ ...cakeSpec, style: 'toon' }, { animateEntrance: false });
    const toonLights = collectLights(hostRef!.scene);
    const hemi = toonLights.find((l): l is THREE.HemisphereLight => l instanceof THREE.HemisphereLight);
    const dir = toonLights.find((l): l is THREE.DirectionalLight => l instanceof THREE.DirectionalLight);
    expect(hemi).toBeDefined();
    expect(dir).toBeDefined();
    expect(dir!.castShadow).toBe(false);

    const dayDirHex = `#${dir!.color.getHexString()}`.toUpperCase();
    const dayDirIntensity = dir!.intensity;
    expect(dayDirHex).toBe('#FFF7E8');

    // Switching mood updates toon light color & intensity immediately
    engine.setMood('night', true);
    const nightDirHex = `#${dir!.color.getHexString()}`.toUpperCase();
    expect(nightDirHex).toBe('#9BB8FF');
    expect(dir!.intensity).toBeLessThan(dayDirIntensity);

    // Spy dispose before switching back to studio
    const hemiDispose = vi.spyOn(hemi!, 'dispose');
    const dirDispose = vi.spyOn(dir!, 'dispose');
    await engine.loadSpec({ ...cakeSpec, style: 'studio' }, { animateEntrance: false });
    expect(hemiDispose).toHaveBeenCalledTimes(1);
    expect(dirDispose).toHaveBeenCalledTimes(1);
    expect(hostRef!.scene.getObjectByName('toon-hemi-light')).toBeUndefined();
    expect(hostRef!.scene.getObjectByName('toon-key-light')).toBeUndefined();

    // Switch back to toon and dispose engine -> cleans up and disposes lights
    await engine.loadSpec({ ...cakeSpec, style: 'toon' }, { animateEntrance: false });
    const toonLights2 = collectLights(hostRef!.scene);
    const hemi2 = toonLights2.find((l): l is THREE.HemisphereLight => l instanceof THREE.HemisphereLight)!;
    const dir2 = toonLights2.find((l): l is THREE.DirectionalLight => l instanceof THREE.DirectionalLight)!;
    const hemiDispose2 = vi.spyOn(hemi2, 'dispose');
    const dirDispose2 = vi.spyOn(dir2, 'dispose');

    engine.dispose();
    expect(hemiDispose2).toHaveBeenCalledTimes(1);
    expect(dirDispose2).toHaveBeenCalledTimes(1);
    expect(hostRef!.scene.getObjectByName('toon-hemi-light')).toBeUndefined();
    expect(hostRef!.scene.getObjectByName('toon-key-light')).toBeUndefined();
  });
});
