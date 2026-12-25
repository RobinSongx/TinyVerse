import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type {
  EnvironmentSpec,
  MoodId,
  PaletteSpec,
  StudioLightPresetId,
  StylePlugin,
  TinySceneSpec,
  WeatherId,
} from '@tinyverse/schema';
import {
  createGoldMaterial,
  createOakMaterial,
  createPorcelainMaterial,
  createShadowCatcherMaterial,
} from '../../materials/index';

export interface StudioLightPresetConfig {
  id: StudioLightPresetId;
  background: string;
  plateColor: string;
  plateRoughness: number;
  plateClearcoat: number;
  plateClearcoatRoughness: number;
  rimColor: string;
  rimMetalness: number;
  rimRoughness: number;
  footColor: string;
  footRoughness: number;
  plinthColor: string;
  plinthRoughness: number;
  shadowColor: string;
  shadowOpacity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  keyColor: string;
  keyIntensity: number;
  fillColor: string;
  fillIntensity: number;
  frontBounceColor: string;
  frontBounceIntensity: number;
  envIntensity: number;
}

export const STUDIO_LIGHT_PRESETS: Record<StudioLightPresetId, StudioLightPresetConfig> = {
  patisserie_warm: {
    id: 'patisserie_warm',
    background: '#EDE6DC',
    plateColor: '#FAF5EE',
    plateRoughness: 0.32,
    plateClearcoat: 0.25,
    plateClearcoatRoughness: 0.28,
    rimColor: '#D4B58D',
    rimMetalness: 0.82,
    rimRoughness: 0.28,
    footColor: '#B9916B',
    footRoughness: 0.68,
    plinthColor: '#A87F59',
    plinthRoughness: 0.72,
    shadowColor: '#5A4636',
    shadowOpacity: 0.18,
    hemiSky: '#FFFBF4',
    hemiGround: '#D4C3B0',
    hemiIntensity: 0.52,
    keyColor: '#FFF4E4',
    keyIntensity: 1.18,
    fillColor: '#E9E2DC',
    fillIntensity: 0.34,
    frontBounceColor: '#FFF3E6',
    frontBounceIntensity: 0.16,
    envIntensity: 0.24,
  },
  minimal_bright: {
    id: 'minimal_bright',
    background: '#F4F2EE',
    plateColor: '#FCFAF7',
    plateRoughness: 0.28,
    plateClearcoat: 0.3,
    plateClearcoatRoughness: 0.24,
    rimColor: '#E0CBB8',
    rimMetalness: 0.78,
    rimRoughness: 0.3,
    footColor: '#E8D8CC',
    footRoughness: 0.64,
    plinthColor: '#DAC7B9',
    plinthRoughness: 0.68,
    shadowColor: '#7A5648',
    shadowOpacity: 0.16,
    hemiSky: '#FFFFFF',
    hemiGround: '#E6E1DA',
    hemiIntensity: 0.62,
    keyColor: '#FFF9F0',
    keyIntensity: 1.25,
    fillColor: '#EEF2F7',
    fillIntensity: 0.42,
    frontBounceColor: '#FFF8F2',
    frontBounceIntensity: 0.22,
    envIntensity: 0.28,
  },
  editorial_moody: {
    id: 'editorial_moody',
    background: '#262122',
    plateColor: '#2B292D',
    plateRoughness: 0.46,
    plateClearcoat: 0.28,
    plateClearcoatRoughness: 0.36,
    rimColor: '#A89C92',
    rimMetalness: 0.86,
    rimRoughness: 0.26,
    footColor: '#1E1D20',
    footRoughness: 0.64,
    plinthColor: '#18171A',
    plinthRoughness: 0.68,
    shadowColor: '#050406',
    shadowOpacity: 0.32,
    hemiSky: '#FAF5EE',
    hemiGround: '#4A3E3B',
    hemiIntensity: 0.44,
    keyColor: '#FFF4E4',
    keyIntensity: 1.42,
    fillColor: '#D8CFE8',
    fillIntensity: 0.46,
    frontBounceColor: '#FFF1E6',
    frontBounceIntensity: 0.24,
    envIntensity: 0.26,
  },
};

export function resolveStudioLightPreset(preset?: string): StudioLightPresetConfig {
  if (preset && preset in STUDIO_LIGHT_PRESETS) {
    return STUDIO_LIGHT_PRESETS[preset as StudioLightPresetId];
  }
  return STUDIO_LIGHT_PRESETS.patisserie_warm;
}

const DEFAULT_STUDIO_FOV_DEG = 40;
const BASE_PLATE_RADIUS = 1.38;
const MIN_PLATE_RADIUS = 1.32;
const MAX_PLATE_RADIUS = 1.65;
const PLATE_PADDING = 0.38;
const BOARD_OFFSET = 0.008;
const PLATE_HEIGHT = 0.06;
const FOOT_HEIGHT = 0.14;
const PLINTH_HEIGHT = 0.02;
const FLOOR_Y = -(BOARD_OFFSET + PLATE_HEIGHT + FOOT_HEIGHT + PLINTH_HEIGHT); // -0.228

export interface StudioStyleContext {
  scene?: THREE.Scene;
  renderer?: unknown;
  defaultPreset?: string;
}

export interface StudioStyleState {
  preset: string;
  mood: MoodId;
  weather: WeatherId;
  accentHex: string;
  elapsedSeconds: number;
  disposed: boolean;
  plateRadius: number;
  hasEnvMap: boolean;
  backdropVisible: boolean;
  scene: THREE.Scene | null;
  turntableGroup: THREE.Group | null;
  plateMesh: THREE.Mesh | null;
  rimMesh: THREE.Mesh | null;
  footMesh: THREE.Mesh | null;
  plinthMesh: THREE.Mesh | null;
  shadowPlane: THREE.Mesh | null;
  hemiLight: THREE.HemisphereLight | null;
  keyLight: THREE.DirectionalLight | null;
  fillLight: THREE.DirectionalLight | null;
  frontBounceLight: THREE.DirectionalLight | null;
  setBackdropVisible: (visible: boolean) => void;
  updateTurntableRadius: (maxRadius: number) => void;
}

export interface StudioStylePlugin extends StylePlugin<StudioStyleContext, StudioStyleState> {
  updateTurntableRadius(state: StudioStyleState, maxRadius: number): void;
}

interface SavedSceneState {
  background: THREE.Scene['background'];
  environment: THREE.Scene['environment'];
  environmentIntensity: number;
}

const studioCleanupMap = new WeakMap<
  StudioStyleState,
  {
    savedScene: SavedSceneState | null;
    ownedBgColor: THREE.Color | null;
    envMapCleanup: (() => void) | null;
  }
>();

function disposeTurntableTree(root: THREE.Object3D): void {
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  root.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      if (node.geometry && !disposedGeos.has(node.geometry)) {
        disposedGeos.add(node.geometry);
        node.geometry.dispose();
      }
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const m of mats) {
        if (m && !disposedMats.has(m)) {
          disposedMats.add(m);
          m.dispose();
        }
      }
    }
  });
}

function applyPlateRadiusToMeshes(state: StudioStyleState, radius: number): void {
  const scaleRatio = radius / BASE_PLATE_RADIUS;
  state.plateMesh?.scale.set(radius, 1, radius);
  state.rimMesh?.scale.set(radius, radius, 1);
  state.footMesh?.scale.set(scaleRatio, 1, scaleRatio);
  state.plinthMesh?.scale.set(scaleRatio, 1, scaleRatio);
  state.plateRadius = radius;
}

function applyPresetToState(state: StudioStyleState, cfg: StudioLightPresetConfig): void {
  if (state.scene) {
    if (state.backdropVisible) {
      const meta = studioCleanupMap.get(state);
      if (meta?.ownedBgColor) {
        meta.ownedBgColor.set(cfg.background);
        state.scene.background = meta.ownedBgColor;
      } else {
        const bgColor = new THREE.Color(cfg.background);
        if (meta) meta.ownedBgColor = bgColor;
        state.scene.background = bgColor;
      }
    } else {
      state.scene.background = null;
    }
    state.scene.environmentIntensity = cfg.envIntensity;
  }

  if (state.hemiLight) {
    state.hemiLight.color.set(cfg.hemiSky);
    state.hemiLight.groundColor.set(cfg.hemiGround);
    state.hemiLight.intensity = cfg.hemiIntensity;
  }
  if (state.keyLight) {
    state.keyLight.color.set(cfg.keyColor);
    state.keyLight.intensity = cfg.keyIntensity;
  }
  if (state.fillLight) {
    state.fillLight.color.set(cfg.fillColor);
    state.fillLight.intensity = cfg.fillIntensity;
  }
  if (state.frontBounceLight) {
    state.frontBounceLight.color.set(cfg.frontBounceColor);
    state.frontBounceLight.intensity = cfg.frontBounceIntensity;
  }

  if (state.plateMesh) {
    const mat = state.plateMesh.material as THREE.MeshPhysicalNodeMaterial;
    mat.color.set(cfg.plateColor);
    mat.roughness = cfg.plateRoughness;
    mat.clearcoat = cfg.plateClearcoat;
    mat.clearcoatRoughness = cfg.plateClearcoatRoughness;
  }
  if (state.rimMesh) {
    const mat = state.rimMesh.material as THREE.MeshPhysicalNodeMaterial;
    mat.color.set(cfg.rimColor);
    mat.metalness = cfg.rimMetalness;
    mat.roughness = cfg.rimRoughness;
  }
  if (state.footMesh) {
    const mat = state.footMesh.material as THREE.MeshStandardNodeMaterial;
    mat.color.set(cfg.footColor);
    mat.roughness = cfg.footRoughness;
  }
  if (state.plinthMesh) {
    const mat = state.plinthMesh.material as THREE.MeshStandardNodeMaterial;
    mat.color.set(cfg.plinthColor);
    mat.roughness = cfg.plinthRoughness;
  }
  if (state.shadowPlane) {
    const mat = state.shadowPlane.material as THREE.ShadowMaterial;
    mat.color.set(cfg.shadowColor);
    mat.opacity = cfg.shadowOpacity;
  }
}

/**
 * Generates a soft studio PMREM environment map using RoomEnvironment.
 * Gracefully degrades to `null` on headless or mock renderers without PMREM/WebGPU support.
 */
export function setupStudioEnvMap(
  renderer: unknown,
  scene: THREE.Scene,
  envIntensity: number,
): (() => void) | null {
  if (!renderer || typeof renderer !== 'object') return null;
  if (typeof THREE.PMREMGenerator !== 'function') return null;

  let envScene: RoomEnvironment | null = null;
  let pmrem: THREE.PMREMGenerator | null = null;
  let renderTarget: ReturnType<THREE.PMREMGenerator['fromScene']> | null = null;
  try {
    envScene = new RoomEnvironment();
    pmrem = new THREE.PMREMGenerator(renderer as THREE.WebGPURenderer);
    renderTarget = pmrem.fromScene(envScene, 0.04);
    if (!renderTarget || !renderTarget.texture) {
      renderTarget?.dispose?.();
      return null;
    }
    const envTexture = renderTarget.texture;
    scene.environment = envTexture;
    scene.environmentIntensity = envIntensity;
    return () => {
      if (scene.environment === envTexture) {
        scene.environment = null;
      }
      renderTarget?.dispose();
    };
  } catch {
    renderTarget?.dispose?.();
    return null;
  } finally {
    envScene?.dispose?.();
    pmrem?.dispose?.();
  }
}

/**
 * Full neutral PBR studio style plugin with 3-point + front-bounce lighting,
 * porcelain/gold/oak turntable pedestal (top seated at `y = -0.008`),
 * shadow catcher (`y = -0.228`), safe PMREM environment map lifecycle,
 * and perspective framing (FOV 40deg). Exposes zero `three/tsl` types.
 */
export function createStudioStyle(): StudioStylePlugin {
  const updateTurntableRadius = (state: StudioStyleState, maxRadius: number): void => {
    if (state.disposed) return;
    const safeRadius = Number.isFinite(maxRadius) ? Math.max(0, maxRadius) : 0.75;
    const target = Math.max(
      MIN_PLATE_RADIUS,
      Math.min(MAX_PLATE_RADIUS, safeRadius + PLATE_PADDING),
    );
    applyPlateRadiusToMeshes(state, target);
  };

  return {
    id: 'studio',
    description:
      'Patisserie PBR studio style with 3-point lighting, porcelain/gold/oak turntable pedestal, shadow catcher, and RoomEnvironment PMREM.',
    preferredProjection: 'perspective',
    cameraFovDeg: DEFAULT_STUDIO_FOV_DEG,

    configureRenderer(renderer: unknown): void {
      if (!renderer || typeof renderer !== 'object') return;
      const r = renderer as {
        shadowMap?: { enabled?: boolean; type?: number };
        toneMapping?: number;
        toneMappingExposure?: number;
      };
      if (r.shadowMap && typeof r.shadowMap === 'object') {
        r.shadowMap.enabled = true;
        if ('type' in r.shadowMap) {
          r.shadowMap.type = THREE.PCFSoftShadowMap;
        }
      }
      if ('toneMapping' in r) {
        r.toneMapping = THREE.ACESFilmicToneMapping;
      }
      if ('toneMappingExposure' in r) {
        r.toneMappingExposure = 0.96;
      }
    },

    setup(context: StudioStyleContext, spec: TinySceneSpec): StudioStyleState {
      const preset =
        spec.environment.studioLightPreset ?? context.defaultPreset ?? 'patisserie_warm';
      const cfg = resolveStudioLightPreset(preset);
      const scene = context.scene ?? null;

      const state: StudioStyleState = {
        preset,
        mood: spec.environment.mood,
        weather: spec.environment.weather ?? 'clear',
        accentHex: spec.palette.accent,
        elapsedSeconds: 0,
        disposed: false,
        plateRadius: BASE_PLATE_RADIUS,
        hasEnvMap: false,
        backdropVisible: true,
        scene,
        turntableGroup: null,
        plateMesh: null,
        rimMesh: null,
        footMesh: null,
        plinthMesh: null,
        shadowPlane: null,
        hemiLight: null,
        keyLight: null,
        fillLight: null,
        frontBounceLight: null,
        setBackdropVisible(visible: boolean): void {
          if (state.disposed) return;
          state.backdropVisible = visible;
          if (!state.scene) return;
          if (visible) {
            const activeCfg = resolveStudioLightPreset(state.preset);
            const meta = studioCleanupMap.get(state);
            if (meta?.ownedBgColor) {
              meta.ownedBgColor.set(activeCfg.background);
              state.scene.background = meta.ownedBgColor;
            } else {
              const bgColor = new THREE.Color(activeCfg.background);
              if (meta) meta.ownedBgColor = bgColor;
              state.scene.background = bgColor;
            }
          } else {
            state.scene.background = null;
          }
        },
        updateTurntableRadius(maxRadius: number): void {
          updateTurntableRadius(state, maxRadius);
        },
      };

      if (!scene) {
        studioCleanupMap.set(state, {
          savedScene: null,
          ownedBgColor: null,
          envMapCleanup: null,
        });
        return state;
      }

      const savedScene: SavedSceneState = {
        background: scene.background,
        environment: scene.environment,
        environmentIntensity: scene.environmentIntensity,
      };

      const hemiLight = new THREE.HemisphereLight(cfg.hemiSky, cfg.hemiGround, cfg.hemiIntensity);
      hemiLight.name = 'studio-hemi-light';

      const keyLight = new THREE.DirectionalLight(cfg.keyColor, cfg.keyIntensity);
      keyLight.name = 'studio-key-light';
      keyLight.position.set(3.4, 5.2, 3.2);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.015;
      keyLight.shadow.radius = 3;
      keyLight.shadow.camera.left = -2.2;
      keyLight.shadow.camera.right = 2.2;
      keyLight.shadow.camera.top = 2.2;
      keyLight.shadow.camera.bottom = -2.2;
      keyLight.shadow.camera.near = 1.0;
      keyLight.shadow.camera.far = 14.0;
      keyLight.shadow.camera.updateProjectionMatrix();

      const fillLight = new THREE.DirectionalLight(cfg.fillColor, cfg.fillIntensity);
      fillLight.name = 'studio-fill-light';
      fillLight.position.set(-3.6, 2.8, -2.5);

      const frontBounceLight = new THREE.DirectionalLight(
        cfg.frontBounceColor,
        cfg.frontBounceIntensity,
      );
      frontBounceLight.name = 'studio-front-bounce-light';
      frontBounceLight.position.set(0, 1.4, 4.0);

      const turntableGroup = new THREE.Group();
      turntableGroup.name = 'studio-turntable';

      // Porcelain top plate: spans [-0.068, -0.008] to leave room for the cake board.
      const plateGeo = new THREE.CylinderGeometry(1, 0.985, PLATE_HEIGHT, 72);
      const plateMat = createPorcelainMaterial(cfg.plateColor) as THREE.MeshPhysicalNodeMaterial;
      const plateMesh = new THREE.Mesh(plateGeo, plateMat);
      plateMesh.name = 'turntable-plate';
      plateMesh.position.y = -(BOARD_OFFSET + PLATE_HEIGHT / 2);
      plateMesh.receiveShadow = true;
      plateMesh.castShadow = true;

      // Metallic rim accent wrapping the upper outer edge recessed with the plate.
      const rimGeo = new THREE.TorusGeometry(1, 0.0085, 16, 96);
      const rimMat = createGoldMaterial(cfg.rimRoughness, cfg.rimColor) as THREE.MeshPhysicalNodeMaterial;
      const rimMesh = new THREE.Mesh(rimGeo, rimMat);
      rimMesh.name = 'turntable-gold-rim';
      rimMesh.rotation.x = Math.PI / 2;
      rimMesh.position.y = -0.017;
      rimMesh.receiveShadow = true;

      // Tapered oak pedestal foot (y = -0.068 to -0.208).
      const footGeo = new THREE.CylinderGeometry(0.66, 0.54, FOOT_HEIGHT, 64);
      const footMat = createOakMaterial(cfg.footColor) as THREE.MeshStandardNodeMaterial;
      const footMesh = new THREE.Mesh(footGeo, footMat);
      footMesh.name = 'turntable-oak-foot';
      footMesh.position.y = -(BOARD_OFFSET + PLATE_HEIGHT + FOOT_HEIGHT / 2);
      footMesh.castShadow = true;
      footMesh.receiveShadow = true;

      const plinthGeo = new THREE.CylinderGeometry(0.7, 0.72, PLINTH_HEIGHT, 64);
      const plinthMat = createOakMaterial(cfg.plinthColor) as THREE.MeshStandardNodeMaterial;
      const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
      plinthMesh.name = 'turntable-oak-plinth';
      plinthMesh.position.y = -(BOARD_OFFSET + PLATE_HEIGHT + FOOT_HEIGHT + PLINTH_HEIGHT / 2);
      plinthMesh.castShadow = true;
      plinthMesh.receiveShadow = true;

      // Subtle shadow-catcher plane resting beneath the pedestal at y = -0.228.
      const shadowGeo = new THREE.CircleGeometry(3.8, 64);
      const shadowMat = createShadowCatcherMaterial(cfg.shadowColor, cfg.shadowOpacity);
      const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
      shadowPlane.name = 'studio-shadow-catcher';
      shadowPlane.rotation.x = -Math.PI / 2;
      shadowPlane.position.y = FLOOR_Y;
      shadowPlane.receiveShadow = true;

      turntableGroup.add(plateMesh, rimMesh, footMesh, plinthMesh, shadowPlane);
      scene.add(hemiLight, keyLight, fillLight, frontBounceLight, turntableGroup);

      state.turntableGroup = turntableGroup;
      state.plateMesh = plateMesh;
      state.rimMesh = rimMesh;
      state.footMesh = footMesh;
      state.plinthMesh = plinthMesh;
      state.shadowPlane = shadowPlane;
      state.hemiLight = hemiLight;
      state.keyLight = keyLight;
      state.fillLight = fillLight;
      state.frontBounceLight = frontBounceLight;

      studioCleanupMap.set(state, {
        savedScene,
        ownedBgColor: new THREE.Color(cfg.background),
        envMapCleanup: null,
      });

      applyPresetToState(state, cfg);
      applyPlateRadiusToMeshes(state, BASE_PLATE_RADIUS);

      const envMapCleanup = context.renderer
        ? setupStudioEnvMap(context.renderer, scene, cfg.envIntensity)
        : null;
      state.hasEnvMap = envMapCleanup !== null;
      const meta = studioCleanupMap.get(state);
      if (meta) meta.envMapCleanup = envMapCleanup;

      return state;
    },

    applyEnvironment(state: StudioStyleState, env: EnvironmentSpec, palette: PaletteSpec): void {
      if (state.disposed) return;
      if (env.studioLightPreset) {
        state.preset = env.studioLightPreset;
      }
      state.mood = env.mood;
      state.weather = env.weather ?? 'clear';
      state.accentHex = palette.accent;
      applyPresetToState(state, resolveStudioLightPreset(state.preset));
    },

    updateTurntableRadius,

    update(state: StudioStyleState, _dtSeconds: number, elapsedSeconds: number): void {
      state.elapsedSeconds = elapsedSeconds;
    },

    dispose(state: StudioStyleState): void {
      if (state.disposed) return;
      state.disposed = true;

      const meta = studioCleanupMap.get(state);
      studioCleanupMap.delete(state);

      if (meta?.envMapCleanup) {
        meta.envMapCleanup();
      }

      if (state.scene) {
        if (state.hemiLight) state.scene.remove(state.hemiLight);
        if (state.keyLight) state.scene.remove(state.keyLight);
        if (state.fillLight) state.scene.remove(state.fillLight);
        if (state.frontBounceLight) state.scene.remove(state.frontBounceLight);
        if (state.turntableGroup) state.scene.remove(state.turntableGroup);
      }

      state.hemiLight?.dispose();
      state.keyLight?.dispose();
      state.fillLight?.dispose();
      state.frontBounceLight?.dispose();

      if (state.turntableGroup) {
        disposeTurntableTree(state.turntableGroup);
      }

      if (state.scene && meta?.savedScene) {
        state.scene.background = meta.savedScene.background;
        state.scene.environment = meta.savedScene.environment;
        state.scene.environmentIntensity = meta.savedScene.environmentIntensity;
      }
    },
  };
}
