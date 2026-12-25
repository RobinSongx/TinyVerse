import * as THREE from 'three/webgpu';
import {
  PLINTH_SIZE,
  surfaceUvToNormalized,
  validateSpec,
  type AddonPlugin,
  type AttachmentSpec,
  type BackendKind,
  type CameraPresetId,
  type InscriptionSpec,
  type MoodId,
  type PaletteSpec,
  type SignboardSpec,
  type SurfaceDescriptor,
  type TierShape,
  type TinySceneSpec,
  type WeatherId,
} from '@tinyverse/schema';
import { createAssetResolver, type AssetResolver, type AssetResolverStats } from './assets/resolver';
import {
  DEFAULT_PERSPECTIVE_FOV_DEG,
  createCameraRig,
  type CameraProjection,
} from './cameraRig';
import {
  createBillboardCutoutRig,
  createExtrudedCutoutMesh,
  extractCellRgba,
  loadAtlasTexture,
  type BillboardCutoutRig,
} from './cutout/index';
import { buildContainer, type ContainerMetrics, type ResolvedSurfaceMaps } from './geometry/containers';
import { extractGlbSlots } from './geometry/glbSlots';
import { createInscriptionHandle, type InscriptionHandle } from './geometry/inscription';
import { buildPlinth } from './geometry/plinth';
import { bakeStaticSubtree, captureLocalTargetBoxes } from './geometry/staticBatcher';
import { getTierByTopIndex, type TierLayout } from './geometry/tiers';
import {
  createManagedMaterial,
  createSharedOutlineMaterial,
  createSharedSceneUniforms,
  type PaletteRole,
  type SharedSceneUniformsHandle,
  type StudioButtercreamHandle,
} from './materials/index';
import {
  BASE_FRUSTUM_HALF,
  LoadGeneration,
  clampDeltaTime,
  classifySpecDiff,
  computeEffectivePixelRatio,
  computeSpringPop,
  deepEqual,
  diffAttachments,
  easeInOutCubic,
  toSchemaDirtyLevel,
  type ReconcileDirtyLevel,
} from './reconciler';
import {
  createEngineRegistries,
  type AnyStylePlugin,
  type EngineBuildContext,
  type EngineCategoryKit,
  type EngineRegistries,
} from './registries';
import {
  createStudioStyle,
  type StudioStylePlugin,
  type StudioStyleState,
} from './styles/studio/index';
import {
  MOOD_PRESETS,
  WEATHER_PRESETS,
  combineAtmosphere,
  computeSunState,
  createToonStyle,
  kmhToBeaufort,
  lerpMoodValues,
  lerpWeatherValues,
  type MoodValues,
  type ToonStyleState,
  type WeatherValues,
} from './styles/toon/index';

const BASE_OUTLINE_WIDTH = 0.0095;
const MOOD_TRANSITION_SEC = 0.6;
const WEATHER_TRANSITION_SEC = 0.8;
const PRESET_TRANSITION_SEC = 0.4;
const DEFAULT_BUTTERCREAM_ROUGHNESS = 0.76;
const DEFAULT_BUTTERCREAM_SHEEN = 0.26;
const DEFAULT_TARGET = new THREE.Vector3(0, 0.27, 0);

function resolveActiveInscription(spec: TinySceneSpec): InscriptionSpec | undefined {
  const dedicated = spec.surfaces?.inscription?.inscription;
  if (dedicated) return dedicated;
  for (const surface of Object.values(spec.surfaces ?? {})) {
    if (surface?.inscription) return surface.inscription;
  }
  return undefined;
}

function resolveInscriptionTierShape(
  layout: TierLayout,
  inscription: InscriptionSpec,
): TierShape {
  if (layout.tiers.length === 0) return 'round';
  const topIndex = inscription.placement === 'top' ? 0 : layout.tiers.length - 1;
  return getTierByTopIndex(layout, topIndex).shape;
}

function shortestAngleDelta(fromRad: number, toRad: number): number {
  let diff = (toRad - fromRad) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export interface RendererLike {
  backend?: unknown;
  init(): Promise<unknown>;
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  setPixelRatio(value: number): void;
  getPixelRatio(): number;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  setClearColor(color: number, alpha?: number): void;
  getClearAlpha(): number;
  dispose(): void;
}

export interface SignboardCanvasOptions {
  width?: number;
  height?: number;
  palette?: Partial<PaletteSpec>;
  createCanvas?: (width: number, height: number) => HTMLCanvasElement;
}

/**
 * Generates a crisp 2D canvas texture for signboard/textCanvas surfaces.
 * Reusable across kits and in-place L1 `updateSurfaceText()` updates.
 */
export function createSignboardCanvasSurface(
  signboard: SignboardSpec,
  options: SignboardCanvasOptions = {},
): THREE.CanvasTexture | null {
  const width = options.width ?? 512;
  const height = options.height ?? 320;
  const ink = options.palette?.ink ?? '#1F1A17';
  const accent = options.palette?.accent ?? '#4DA3D9';
  const bg = options.palette?.secondary ?? '#FFF8EE';

  let canvas: HTMLCanvasElement | null = null;
  if (options.createCanvas) {
    canvas = options.createCanvas(width, height);
  } else if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    canvas = document.createElement('canvas');
  }
  if (!canvas) return null;

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (!ctx) return null;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = ink;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, width - 28, height - 28);

  ctx.fillStyle = accent;
  ctx.fillRect(24, 24, width - 48, 64);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
  ctx.fillText(signboard.title.slice(0, 22), width * 0.5, 56);

  ctx.fillStyle = ink;
  ctx.font = '600 26px system-ui, -apple-system, sans-serif';
  ctx.fillText(signboard.subtitle.slice(0, 28), width * 0.5, 130);

  const stars = '★'.repeat(Math.max(1, Math.min(5, Math.round(signboard.rating))));
  ctx.fillStyle = '#E6A119';
  ctx.font = '28px system-ui, -apple-system, sans-serif';
  ctx.fillText(stars, width * 0.5, 184);

  ctx.fillStyle = ink;
  ctx.font = '20px system-ui, -apple-system, sans-serif';
  ctx.fillText(signboard.note.slice(0, 34), width * 0.5, 232);

  ctx.globalAlpha = 0.72;
  ctx.font = '18px system-ui, -apple-system, sans-serif';
  ctx.fillText(signboard.date, width * 0.5, 274);
  ctx.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData.isSignboardCanvas = true;
  tex.userData.ownsTexture = true;
  tex.needsUpdate = true;
  return tex;
}

export function disposeObjectTree(obj: THREE.Object3D): void {
  const disposedGeo = new Set<THREE.BufferGeometry>();
  const disposedMat = new Set<THREE.Material>();
  obj.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      if (node.geometry && !disposedGeo.has(node.geometry)) {
        disposedGeo.add(node.geometry);
        node.geometry.dispose();
      }
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const m of mats) {
        if (m && !disposedMat.has(m)) {
          disposedMat.add(m);
          m.dispose();
        }
      }
    }
  });
}

export function orientBillboardsToward(
  rigs: BillboardCutoutRig[],
  origin: THREE.Vector3,
  cameraWorldPos: THREE.Vector3,
): () => void {
  const prev = rigs.map((r) => r.billboard.rotation.y);
  const localCamX = cameraWorldPos.x - origin.x;
  const localCamZ = cameraWorldPos.z - origin.z;
  for (const rig of rigs) {
    rig.billboard.rotation.y = Math.atan2(
      localCamX - rig.root.position.x,
      localCamZ - rig.root.position.z,
    );
  }
  return () => {
    for (let i = 0; i < rigs.length; i++) {
      rigs[i].billboard.rotation.y = prev[i];
    }
  };
}

export interface MountedAttachmentRecord {
  spec: AttachmentSpec;
  node: THREE.Object3D;
  rig: BillboardCutoutRig | null;
  textureUris: string[];
  ownedTextures: THREE.Texture[];
}

export interface MountedSceneRecord {
  id: string;
  spec: TinySceneSpec;
  root: THREE.Group;
  /** Child group above the plinth that receives hover pop while keeping plinth flush with street. */
  contentGroup: THREE.Group;
  containerGroup: THREE.Group;
  attachmentsGroup: THREE.Group;
  attachmentsById: Map<string, MountedAttachmentRecord>;
  metrics: ContainerMetrics;
  rigs: BillboardCutoutRig[];
  slideCurve: THREE.CatmullRomCurve3 | null;
  slideReturnPath: THREE.Vector3[] | null;
  moodTargetBoxes: THREE.Box3[];
  localBox: THREE.Box3;
  restingWorldBox: THREE.Box3;
  signboardTargets: Map<string, THREE.Object3D>;
  textures: THREE.Texture[];
  textureUris: string[];
  popElapsed: number;
  popDelay: number;
  popDuration: number;
  hoverAmount: number;
  customSlots: Record<string, THREE.Matrix4>;
  surfaceDescriptors: SurfaceDescriptor[];
  tierLayout: TierLayout | null;
  buttercreamHandles: StudioButtercreamHandle[];
  inscriptionHandle: InscriptionHandle | null;
}

export interface AddonLifecycleHooks {
  onClear?: () => void;
  onTriggerAttachment?: (id: string) => boolean;
  onBeforeSnapshot?: () => void;
  onAfterSnapshot?: () => void;
}

export interface CameraControlsBridge {
  getAutoRotate(): boolean;
  setAutoRotate(enabled: boolean): void;
  setEnabled?(enabled: boolean): void;
  syncAfterTeleport(): void;
  getTarget(): THREE.Vector3;
  setTarget(x: number, y: number, z: number): void;
  setCamera?(camera: THREE.OrthographicCamera | THREE.PerspectiveCamera): void;
}

export interface EngineEventMap {
  backendReady: BackendKind;
  moodChange: MoodId;
  weatherChange: WeatherId;
  windChange: number;
  specChange: { spec: TinySceneSpec; dirty: ReconcileDirtyLevel };
  contextLost: string;
  warning: string;
  selectSurface: { specId: string; surfaceId: string; textCanvas?: SignboardSpec };
  interactAttachment: { specId: string; attachmentId: string };
  hoverScene: { specId: string; title: string; x: number; y: number } | null;
  hoverMove: { x: number; y: number };
  clickScene: string;
}

export interface EngineViewState {
  width: number;
  height: number;
  pixelRatio: number;
  mood: MoodId;
  weather: WeatherId;
  windSpeedKmh: number;
  backdropVisible: boolean;
  cameraAzimuthRad: number;
  cameraElevationRad: number;
  cameraZoom: number;
  frustumHalf: number;
  cameraTarget: [number, number, number];
  autoRotate: boolean;
  renderPaused: boolean;
  projection?: CameraProjection;
  cameraDistance?: number;
  cameraFovDeg?: number;
}

export interface EngineStats {
  backend: BackendKind | null;
  mountedCount: number;
  attachmentCount: number;
  drawCalls: number;
  elapsedSeconds: number;
  structuralBuilds: number;
  staticBakes: number;
  attachmentReconciles: number;
  uniformUpdates: number;
  assets: AssetResolverStats;
}

export interface MountSpecOptions {
  popDelay?: number;
  popDuration?: number;
  deferPickSync?: boolean;
}

export interface EngineAddonHost {
  canvas: HTMLCanvasElement | null;
  scene: THREE.Scene;
  worldGroup: THREE.Group;
  camera: THREE.OrthographicCamera | THREE.PerspectiveCamera;
  uniforms: SharedSceneUniformsHandle;
  getMounted(): MountedSceneRecord[];
  setMounted(items: MountedSceneRecord[]): void;
  clearMounted(): void;
  mountSpec(
    rawSpec: TinySceneSpec,
    position: [number, number],
    token: number,
    options?: MountSpecOptions,
  ): Promise<MountedSceneRecord | null>;
  nextLoadToken(): number;
  isTokenCurrent(token: number): boolean;
  getViewportSize(): { width: number; height: number };
  getFrustumHalf(): number;
  setFrustumHalf(value: number): void;
  updateCameraFrustum(): void;
  getSurfaceDescriptors(specId?: string): SurfaceDescriptor[];
  setCameraPreset(preset: CameraPresetId, immediate?: boolean): void;
  setSkyTransform(offset: THREE.Vector3, sunScale: number, cloudScale: number): void;
  getSkyScale(): { sunScale: number; cloudScale: number; weatherScale: THREE.Vector3 };
  setWeatherScale(x: number, y: number, z: number): void;
  setMood(mood: MoodId, immediate?: boolean): void;
  getMood(): MoodId;
  setWeather(weather: WeatherId, immediate?: boolean): void;
  setWindSpeed(kmh: number, immediate?: boolean): void;
  syncPickTargets(): void;
  registerControlsBridge(bridge: CameraControlsBridge | null): void;
  setControlsEnabled?(enabled: boolean): void;
  registerPickSync(syncFn: (() => void) | null): void;
  registerAddonHooks(hooks: AddonLifecycleHooks | null): () => void;
  emit<K extends keyof EngineEventMap>(event: K, payload: EngineEventMap[K]): void;
  disposeObjectTree: typeof disposeObjectTree;
  releaseRecordTextures: (item: MountedSceneRecord) => void;
  orientBillboards: typeof orientBillboardsToward;
}

export interface TinyVerseEngineOptions {
  canvas?: HTMLCanvasElement;
  forceWebGL?: boolean;
  pixelRatioCap?: number;
  registries?: EngineRegistries;
  kits?: EngineCategoryKit[];
  styles?: AnyStylePlugin[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  addons?: Array<AddonPlugin<any, any>>;
  assetResolver?: AssetResolver;
  autoRegisterDefaultStyles?: boolean;
  rendererFactory?: (options: {
    canvas: HTMLCanvasElement;
    antialias: boolean;
    alpha: boolean;
    forceWebGL: boolean;
  }) => RendererLike;
}

export interface TinyVerseEngine {
  init(): Promise<BackendKind>;
  loadSpec(
    spec: TinySceneSpec,
    options?: { position?: [number, number]; clearExisting?: boolean; animateEntrance?: boolean },
  ): Promise<void>;
  updateSpec(nextSpec: TinySceneSpec, specId?: string): Promise<ReconcileDirtyLevel>;
  setCameraPreset(preset: CameraPresetId, immediate?: boolean): void;
  getProjection(): CameraProjection;
  runBeforeSnapshotHooks(): void;
  runAfterSnapshotHooks(): void;
  setMood(mood: MoodId, immediate?: boolean): void;
  getMood(): MoodId;
  setWeather(weather: WeatherId, immediate?: boolean): void;
  getWeather(): WeatherId;
  setWindSpeed(kmh: number, immediate?: boolean): void;
  getWindSpeed(): number;
  updateSurfaceText(surfaceId: string, next: SignboardSpec, specId?: string): boolean;
  step(dtSeconds: number): void;
  start(): void;
  stop(): void;
  setRenderPaused(paused: boolean): void;
  resize(width: number, height: number): void;
  on<K extends keyof EngineEventMap>(event: K, listener: (payload: EngineEventMap[K]) => void): () => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  useAddon<TState>(addon: AddonPlugin<EngineAddonHost, TState>): TState;
  getRegistries(): EngineRegistries;
  getAssetResolver(): AssetResolver;
  getStats(): EngineStats;
  dispose(): void;
  // Export hooks (Task 6)
  getCanvas(): HTMLCanvasElement | null;
  getBackend(): BackendKind | null;
  renderOnce(): void;
  captureViewState(): EngineViewState;
  restoreViewState(state: EngineViewState): void;
  setCameraPose(pose: { azimuthRad?: number; elevationRad?: number; zoom?: number }): void;
  setViewportSize(width: number, height: number, pixelRatio?: number): void;
  setBackdropVisible(visible: boolean): void;
}

function isToonStyleState(state: unknown): state is ToonStyleState {
  if (!state || typeof state !== 'object') return false;
  const candidate = state as Partial<ToonStyleState>;
  return 'root' in candidate && 'uniforms' in candidate && 'particleUniforms' in candidate;
}

function isStudioStyleState(state: unknown): state is StudioStyleState {
  if (!state || typeof state !== 'object') return false;
  const candidate = state as Partial<StudioStyleState>;
  return (
    'turntableGroup' in candidate &&
    'keyLight' in candidate &&
    typeof candidate.setBackdropVisible === 'function'
  );
}

interface CapturedRendererState {
  hasShadowMap: boolean;
  shadowEnabled?: boolean;
  hasShadowType: boolean;
  shadowType?: number;
  hasToneMapping: boolean;
  toneMapping?: number;
  hasToneMappingExposure: boolean;
  toneMappingExposure?: number;
}

function captureRendererState(renderer: RendererLike): CapturedRendererState {
  const r = renderer as {
    shadowMap?: { enabled?: boolean; type?: number };
    toneMapping?: number;
    toneMappingExposure?: number;
  };
  const hasShadowMap = Boolean(r.shadowMap && typeof r.shadowMap === 'object');
  const hasShadowType = hasShadowMap && 'type' in (r.shadowMap as object);
  return {
    hasShadowMap,
    shadowEnabled: r.shadowMap?.enabled,
    hasShadowType,
    shadowType: r.shadowMap?.type,
    hasToneMapping: 'toneMapping' in r,
    toneMapping: r.toneMapping,
    hasToneMappingExposure: 'toneMappingExposure' in r,
    toneMappingExposure: r.toneMappingExposure,
  };
}

function restoreRendererState(renderer: RendererLike, state: CapturedRendererState): void {
  const r = renderer as {
    shadowMap?: { enabled?: boolean; type?: number };
    toneMapping?: number;
    toneMappingExposure?: number;
  };
  if (state.hasShadowMap && r.shadowMap && typeof r.shadowMap === 'object') {
    r.shadowMap.enabled = state.shadowEnabled;
    if (state.hasShadowType) {
      r.shadowMap.type = state.shadowType;
    }
  }
  if (state.hasToneMapping) {
    r.toneMapping = state.toneMapping;
  }
  if (state.hasToneMappingExposure) {
    r.toneMappingExposure = state.toneMappingExposure;
  }
}

function countSceneMeshes(root: THREE.Object3D): number {
  let count = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.visible) count += 1;
  });
  return count;
}

function getCameraAnglesFromVectors(
  camPos: THREE.Vector3,
  target: THREE.Vector3,
): { azimuthRad: number; elevationRad: number } {
  const offset = camPos.clone().sub(target);
  const horiz = Math.hypot(offset.x, offset.z);
  const azimuthRad = Math.atan2(offset.x, offset.z);
  const elevationRad = Math.atan2(offset.y, Math.max(1e-6, horiz));
  return { azimuthRad, elevationRad };
}

function applyCanvasTextureToTarget(
  target: THREE.Object3D,
  texture: THREE.CanvasTexture,
  uniforms: SharedSceneUniformsHandle,
  ownedTextures?: THREE.Texture[],
): boolean {
  let anyUpdated = false;
  const visitedMeshes = new Set<THREE.Object3D>();
  const disposedOldMaps = new Set<THREE.Texture>();

  const pruneAndDisposeOldMap = (oldMap: THREE.Texture | null | undefined) => {
    if (!oldMap || oldMap === texture || disposedOldMaps.has(oldMap)) return;
    if (oldMap.userData?.isSignboardCanvas || oldMap.userData?.ownsTexture) {
      disposedOldMaps.add(oldMap);
      oldMap.dispose();
      if (ownedTextures) {
        const idx = ownedTextures.indexOf(oldMap);
        if (idx >= 0) ownedTextures.splice(idx, 1);
      }
    }
  };

  const replaceMaterial = (mat: THREE.Material): { mat: THREE.Material; replaced: boolean } => {
    if (!mat || typeof mat !== 'object' || mat.userData?.isSignboardFace === false) {
      return { mat, replaced: false };
    }
    const toonSpec = mat.userData?.toonSpec as
      | {
          color: string;
          preserveMapBrightness: number;
          receiveSnow: boolean;
          transparent: boolean;
          opacity: number;
          alphaTest: number;
          side: THREE.Side;
          depthWrite: boolean;
          map: THREE.Texture | null;
        }
      | undefined;
    if (toonSpec) {
      pruneAndDisposeOldMap(toonSpec.map);
      const nextMat = createManagedMaterial({
        kind: 'toon',
        color: '#FFFFFF',
        map: texture,
        uniforms,
        preserveMapBrightness: Math.max(0.75, toonSpec.preserveMapBrightness),
        receiveSnow: false,
        transparent: toonSpec.transparent,
        opacity: toonSpec.opacity,
        alphaTest: toonSpec.alphaTest,
        side: toonSpec.side,
        depthWrite: toonSpec.depthWrite,
      });
      nextMat.userData.isSignboardFace = true;
      nextMat.userData.ownsSignboardMat = true;
      if (mat.userData?.ownsSignboardMat) {
        mat.dispose();
      }
      return { mat: nextMat, replaced: true };
    }
    if ('map' in mat) {
      pruneAndDisposeOldMap((mat as THREE.MeshBasicMaterial).map);
      const cloned = mat.clone();
      (cloned as THREE.MeshBasicMaterial).map = texture;
      cloned.userData.isSignboardFace = true;
      cloned.userData.ownsSignboardMat = true;
      cloned.needsUpdate = true;
      if (mat.userData?.ownsSignboardMat) {
        mat.dispose();
      }
      return { mat: cloned, replaced: true };
    }
    return { mat, replaced: false };
  };

  const updateMesh = (mesh: THREE.Mesh): boolean => {
    if (visitedMeshes.has(mesh)) return false;
    visitedMeshes.add(mesh);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let meshUpdated = false;
    const nextMats = mats.map((m) => {
      const res = replaceMaterial(m);
      if (res.replaced) meshUpdated = true;
      return res.mat;
    });
    if (meshUpdated) {
      mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
      anyUpdated = true;
    }
    return meshUpdated;
  };

  if (target instanceof THREE.Mesh && !target.userData.isOutline) {
    updateMesh(target);
  }
  target.traverse((node) => {
    if (node === target || visitedMeshes.has(node)) return;
    if (node instanceof THREE.Mesh && !node.userData.isOutline && node.userData.isSignboardFace) {
      updateMesh(node);
    }
  });
  if (!anyUpdated) {
    target.traverse((node) => {
      if (anyUpdated || node === target || visitedMeshes.has(node)) return;
      if (node instanceof THREE.Mesh && !node.userData.isOutline) {
        updateMesh(node);
      }
    });
  }
  if (anyUpdated) {
    ownedTextures?.push(texture);
  } else {
    texture.dispose();
  }
  return anyUpdated;
}

function resolveCanvasHost(
  host: HTMLElement | null | undefined,
  explicitCanvas?: HTMLCanvasElement,
): { canvas: HTMLCanvasElement | null; ownsCanvas: boolean } {
  if (explicitCanvas) return { canvas: explicitCanvas, ownsCanvas: false };
  if (!host) return { canvas: null, ownsCanvas: false };
  if (host.tagName === 'CANVAS') {
    return { canvas: host as unknown as HTMLCanvasElement, ownsCanvas: false };
  }
  const existing =
    typeof host.querySelector === 'function' ? host.querySelector('canvas') : null;
  if (existing) {
    return { canvas: existing as HTMLCanvasElement, ownsCanvas: false };
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const created = document.createElement('canvas');
    created.style.width = '100%';
    created.style.height = '100%';
    created.style.display = 'block';
    host.appendChild(created);
    return { canvas: created, ownsCanvas: true };
  }
  return { canvas: null, ownsCanvas: false };
}

export function createTinyVerseEngine(
  host: HTMLElement,
  options: TinyVerseEngineOptions = {},
): TinyVerseEngine {
  const { canvas, ownsCanvas } = resolveCanvasHost(host, options.canvas);
  const pixelRatioCap = options.pixelRatioCap ?? 2;
  const registries = options.registries ?? createEngineRegistries();
  if (options.autoRegisterDefaultStyles !== false) {
    if (!registries.getStyle('toon')) registries.registerStyle(createToonStyle());
    if (!registries.getStyle('studio')) registries.registerStyle(createStudioStyle());
  }
  if (options.kits) {
    for (const kit of options.kits) registries.registerKit(kit);
  }
  if (options.styles) {
    for (const style of options.styles) registries.registerStyle(style);
  }

  const assetResolver = options.assetResolver ?? createAssetResolver();
  const scene = new THREE.Scene();
  const worldGroup = new THREE.Group();
  worldGroup.name = 'tinyverse_world';
  scene.add(worldGroup);

  const cameraRig = createCameraRig({
    projection: 'orthographic',
    fovDeg: DEFAULT_PERSPECTIVE_FOV_DEG,
  });
  const cameraTarget = DEFAULT_TARGET.clone();
  const uniforms = createSharedSceneUniforms();
  const loadGate = new LoadGeneration();

  const listeners = new Map<keyof EngineEventMap, Set<(payload: unknown) => void>>();
  const emit = <K extends keyof EngineEventMap>(event: K, payload: EngineEventMap[K]): void => {
    const set = listeners.get(event);
    if (!set) return;
    for (const fn of set) fn(payload);
  };

  let renderer: RendererLike | null = null;
  let baseRendererState: CapturedRendererState | null = null;
  let backend: BackendKind | null = null;
  let initialized = false;
  let running = false;
  let renderPaused = false;
  let rafId: number | null = null;
  let lastRafMs: number | null = null;

  let viewportWidth = canvas?.clientWidth || 800;
  let viewportHeight = canvas?.clientHeight || 600;
  let frustumHalf = BASE_FRUSTUM_HALF;
  let elapsedSeconds = 0;
  let mountSeq = 0;
  let backdropVisible = true;

  let currentMood: MoodId = 'day';
  let moodFrom: MoodValues = { ...MOOD_PRESETS.day };
  let moodTo: MoodValues = { ...MOOD_PRESETS.day };
  let moodT = 1;

  let currentWeather: WeatherId = 'clear';
  let weatherFrom: WeatherValues = { ...WEATHER_PRESETS.clear };
  let weatherTo: WeatherValues = { ...WEATHER_PRESETS.clear };
  let weatherT = 1;

  let windSpeedKmh = 8;
  let windTargetStrength = kmhToBeaufort(8).strength;
  let currentWindStrength = windTargetStrength;

  let activeStyle: AnyStylePlugin | null = null;
  let activeStyleState: unknown = null;
  let mounted: MountedSceneRecord[] = [];
  let structuralBuilds = 0;
  let staticBakes = 0;
  let attachmentReconciles = 0;
  let uniformUpdates = 0;

  let controlsBridge: CameraControlsBridge | null = null;
  let pickSyncFn: (() => void) | null = null;
  const addonHooksList: AddonLifecycleHooks[] = [];
  let snapshotBracketDepth = 0;
  let snapshotEnteredHooks: AddonLifecycleHooks[] = [];
  let presetAnim: {
    elapsed: number;
    duration: number;
    fromAz: number;
    toAz: number;
    fromEl: number;
    toEl: number;
    fromZoom: number;
    toZoom: number;
    fromDist: number;
    toDist: number;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
  } | null = null;
  const addons: Array<{ addon: AddonPlugin<EngineAddonHost, unknown>; state: unknown }> = [];

  const unwindSnapshotHooks = (hooks: AddonLifecycleHooks[]): unknown => {
    let firstError: unknown = undefined;
    let hasError = false;
    for (let i = hooks.length - 1; i >= 0; i--) {
      try {
        hooks[i].onAfterSnapshot?.();
      } catch (err) {
        if (!hasError) {
          firstError = err;
          hasError = true;
        }
      }
    }
    return hasError ? firstError : undefined;
  };

  const runAfterSnapshotHooks = (): void => {
    if (snapshotBracketDepth <= 0) return;
    snapshotBracketDepth -= 1;
    if (snapshotBracketDepth > 0) return;
    const toExit = snapshotEnteredHooks;
    snapshotEnteredHooks = [];
    const cleanupError = unwindSnapshotHooks(toExit);
    if (cleanupError !== undefined) {
      throw cleanupError;
    }
  };

  const runBeforeSnapshotHooks = (): void => {
    if (snapshotBracketDepth > 0) {
      snapshotBracketDepth += 1;
      return;
    }
    const entered: AddonLifecycleHooks[] = [];
    for (const hook of [...addonHooksList]) {
      try {
        hook.onBeforeSnapshot?.();
        entered.push(hook);
      } catch (err) {
        unwindSnapshotHooks(entered);
        snapshotBracketDepth = 0;
        snapshotEnteredHooks = [];
        throw err;
      }
    }
    snapshotEnteredHooks = entered;
    snapshotBracketDepth = 1;
  };

  const getActiveTarget = (): THREE.Vector3 => {
    return controlsBridge ? controlsBridge.getTarget() : cameraTarget;
  };

  const setCameraAngles = (
    azimuthRad: number,
    elevationRad: number,
    distanceOverride?: number,
  ): void => {
    const activeCam = cameraRig.getActiveCamera();
    const target = getActiveTarget();
    const radius = distanceOverride ?? cameraRig.getCameraDistance(target);
    const horiz = Math.cos(elevationRad) * radius;
    activeCam.position.set(
      target.x + Math.sin(azimuthRad) * horiz,
      target.y + Math.sin(elevationRad) * radius,
      target.z + Math.cos(azimuthRad) * horiz,
    );
    activeCam.lookAt(target);
    if (distanceOverride !== undefined) {
      cameraRig.setCameraDistance(distanceOverride, target);
    }
  };

  setCameraAngles(THREE.MathUtils.degToRad(45), THREE.MathUtils.degToRad(26));

  const updateCameraFrustum = (): void => {
    cameraRig.updateViewport(viewportWidth, viewportHeight, frustumHalf);
  };

  const computeMountedBounds = (): THREE.Box3 | undefined => {
    if (mounted.length === 0) return undefined;
    const union = new THREE.Box3();
    for (const item of mounted) {
      if (!item.restingWorldBox.isEmpty()) {
        union.union(item.restingWorldBox);
      }
    }
    return union.isEmpty() ? undefined : union;
  };

  const setCameraPreset = (preset: CameraPresetId, immediate = true): void => {
    const pose = cameraRig.computePresetPose(preset, computeMountedBounds());
    const activeCam = cameraRig.getActiveCamera();
    const toTarget = new THREE.Vector3(pose.target[0], pose.target[1], pose.target[2]);
    const isPersp = cameraRig.getProjection() === 'perspective';
    const targetZoom = isPersp ? 1 : pose.zoom;

    if (immediate) {
      presetAnim = null;
      controlsBridge?.setAutoRotate(false);
      controlsBridge?.setTarget(toTarget.x, toTarget.y, toTarget.z);
      if (!controlsBridge) cameraTarget.copy(toTarget);
      activeCam.zoom = targetZoom;
      setCameraAngles(pose.azimuthRad, pose.elevationRad, isPersp ? pose.distance : undefined);
      activeCam.updateProjectionMatrix();
      controlsBridge?.syncAfterTeleport();
      return;
    }

    const fromTarget = getActiveTarget().clone();
    const fromAngles = getCameraAnglesFromVectors(activeCam.position, fromTarget);
    const fromDist = cameraRig.getCameraDistance(fromTarget);
    presetAnim = {
      elapsed: 0,
      duration: PRESET_TRANSITION_SEC,
      fromAz: fromAngles.azimuthRad,
      toAz: pose.azimuthRad,
      fromEl: fromAngles.elevationRad,
      toEl: pose.elevationRad,
      fromZoom: activeCam.zoom,
      toZoom: targetZoom,
      fromDist,
      toDist: isPersp ? pose.distance : fromDist,
      fromTarget,
      toTarget,
    };
    controlsBridge?.setAutoRotate(false);
  };

  const getSurfaceDescriptors = (specId?: string): SurfaceDescriptor[] => {
    const target = specId
      ? mounted.find((m) => m.spec.id === specId || m.id === specId)
      : mounted[0];
    if (!target) return [];
    return target.surfaceDescriptors.map((desc) => ({ ...desc }));
  };

  const computeMountedTurntableRadius = (): number => {
    let maxRadius = 0;
    for (const item of mounted) {
      const m = item.metrics;
      const itemRadius = Math.max(
        m.bottomRadius,
        m.topRadius,
        (m.width ?? 0) * 0.5,
        (m.depth ?? 0) * 0.5,
        item.tierLayout?.maxRadius ?? 0,
      );
      const radialReach = Math.hypot(item.root.position.x, item.root.position.z) + itemRadius;
      if (Number.isFinite(radialReach) && radialReach > maxRadius) {
        maxRadius = radialReach;
      }
    }
    return maxRadius;
  };

  const syncStudioTurntable = (): void => {
    if (
      activeStyle &&
      activeStyle.id === 'studio' &&
      isStudioStyleState(activeStyleState) &&
      'updateTurntableRadius' in activeStyle &&
      typeof (activeStyle as StudioStylePlugin).updateTurntableRadius === 'function' &&
      mounted.length > 0
    ) {
      (activeStyle as StudioStylePlugin).updateTurntableRadius(
        activeStyleState,
        computeMountedTurntableRadius(),
      );
    }
  };

  const applyBackdropVisibility = (visible: boolean): void => {
    backdropVisible = visible;
    if (isToonStyleState(activeStyleState) && activeStyleState.backdrop) {
      activeStyleState.backdrop.mesh.visible = visible;
    } else if (isStudioStyleState(activeStyleState)) {
      activeStyleState.setBackdropVisible(visible);
    }
  };

  const applyAtmosphere = (mood: MoodValues, weather: WeatherValues, windStrength: number): void => {
    const combined = combineAtmosphere(mood, weather);
    if (isToonStyleState(activeStyleState)) {
      const styleState = activeStyleState;
      styleState.currentMood = { ...mood };
      styleState.currentWeather = { ...weather };
      styleState.currentCombined = combined;
      styleState.windStrength = windStrength;
      styleState.particleUniforms.setWindStrength(windStrength);
      styleState.particleUniforms.setRainOpacity(weather.rainOpacity);
      styleState.particleUniforms.setSnowOpacity(weather.snowParticleOpacity);
      styleState.particleUniforms.setFireflyOpacity(combined.fireflyOpacity);
      styleState.uniforms.setLightColor(combined.lightColor);
      styleState.uniforms.setShadowTint(combined.shadowTint);
      styleState.uniforms.setSnowAmount(weather.snowAmount);
      styleState.uniforms.setWindowEmissive(combined.windowEmissive);
      styleState.backdrop?.setColors(combined.bgTop, combined.bgBottom);
      styleState.sun?.setState(computeSunState(mood, weather, currentMood));
      styleState.clouds?.setAppearance(
        weather.cloudOpacity,
        weather.cloudScale,
        weather.cloudTint,
      );
      if (styleState.light) {
        styleState.light.color.set(combined.lightColor);
        styleState.light.intensity = combined.lightIntensity;
      }
      if (styleState.ambientLight) {
        styleState.ambientLight.color.set(combined.shadowTint);
      }
      if (styleState.hemiLight) {
        styleState.hemiLight.color.set(combined.lightColor);
        styleState.hemiLight.groundColor.set(combined.shadowTint);
        styleState.hemiLight.intensity = 0.35 + 0.55 * combined.lightIntensity;
      }
      if (styleState.backdrop) {
        styleState.backdrop.mesh.visible = backdropVisible;
      }
    } else if (activeStyle?.applyEnvironment && mounted[0]) {
      activeStyle.applyEnvironment(
        activeStyleState,
        {
          ...mounted[0].spec.environment,
          mood: currentMood,
          weather: currentWeather,
          windSpeedKmh,
        },
        mounted[0].spec.palette,
      );
    }
  };

  const disposeActiveStyle = (): void => {
    if (activeStyle && activeStyleState !== null) {
      activeStyle.dispose?.(activeStyleState);
    }
    activeStyle = null;
    activeStyleState = null;
  };

  const ensureStyleForSpec = (spec: TinySceneSpec): void => {
    const nextPlugin = registries.getStyle(spec.style) ?? registries.getStyle('toon') ?? null;
    if (!nextPlugin) return;
    if (activeStyle && activeStyle.id === nextPlugin.id && activeStyleState !== null) {
      activeStyle.applyEnvironment?.(activeStyleState, spec.environment, spec.palette);
      if (isToonStyleState(activeStyleState) && activeStyleState.backdrop) {
        activeStyleState.backdrop.mesh.visible = backdropVisible;
      }
      return;
    }
    const hadPreviousStyle = activeStyle !== null;
    presetAnim = null;
    disposeActiveStyle();
    activeStyle = nextPlugin;
    if (renderer) {
      if (baseRendererState) {
        restoreRendererState(renderer, baseRendererState);
      }
      nextPlugin.configureRenderer?.(renderer);
    }
    if (nextPlugin.preferredProjection !== undefined || hadPreviousStyle) {
      const nextProj = nextPlugin.preferredProjection ?? 'orthographic';
      const nextCam = cameraRig.setProjection(nextProj, {
        fovDeg: nextPlugin.cameraFovDeg,
        target: getActiveTarget(),
        frustumHalf,
        width: viewportWidth,
        height: viewportHeight,
      });
      controlsBridge?.setCamera?.(nextCam);
      controlsBridge?.syncAfterTeleport();
    }
    activeStyleState =
      nextPlugin.setup?.(
        {
          scene,
          uniforms,
          camera: cameraRig.getActiveCamera(),
          renderer: renderer ?? undefined,
          enableBackdrop: true,
          enableCelestial: true,
          enableClouds: true,
          enableParticles: true,
        },
        spec,
      ) ?? null;
    applyBackdropVisibility(backdropVisible);
    syncStudioTurntable();
  };

  const releaseAttachmentTextures = (
    att: MountedAttachmentRecord,
    disposed: Set<THREE.Texture> = new Set(),
  ): void => {
    for (const tex of att.ownedTextures) {
      if (disposed.has(tex)) continue;
      disposed.add(tex);
      tex.dispose();
    }
    att.ownedTextures = [];
    for (const uri of att.textureUris) {
      assetResolver.releaseTexture(uri);
    }
    att.textureUris = [];
  };

  const releaseItemTextures = (item: MountedSceneRecord): Set<THREE.Texture> => {
    const disposed = new Set<THREE.Texture>();
    for (const tex of item.textures) {
      if (disposed.has(tex)) continue;
      if (
        tex.userData?.isTextureView ||
        tex.userData?.ownsTexture ||
        tex.userData?.isSignboardCanvas
      ) {
        disposed.add(tex);
        tex.dispose();
      }
    }
    item.textures = [];
    for (const uri of item.textureUris) {
      assetResolver.releaseTexture(uri);
    }
    item.textureUris = [];
    return disposed;
  };

  const releaseRecordTexturesAll = (item: MountedSceneRecord): void => {
    const disposed = releaseItemTextures(item);
    for (const att of item.attachmentsById.values()) {
      releaseAttachmentTextures(att, disposed);
    }
    item.attachmentsById.clear();
  };

  const releaseRecordHandles = (item: MountedSceneRecord): void => {
    if (item.inscriptionHandle) {
      item.inscriptionHandle.dispose();
      item.inscriptionHandle = null;
    }
    for (const handle of item.buttercreamHandles) {
      handle.dispose();
    }
    item.buttercreamHandles = [];
  };

  const clearMounted = (): void => {
    presetAnim = null;
    for (const hook of [...addonHooksList]) {
      hook.onClear?.();
    }
    for (const item of mounted) {
      worldGroup.remove(item.root);
      releaseRecordHandles(item);
      disposeObjectTree(item.root);
      releaseRecordTexturesAll(item);
    }
    mounted = [];
    pickSyncFn?.();
  };

  const syncMoodWeatherFromSpec = (spec: TinySceneSpec, immediate: boolean): void => {
    setMood(spec.environment.mood, immediate);
    if (spec.environment.weather) {
      setWeather(spec.environment.weather, immediate);
    }
    if (spec.environment.windSpeedKmh !== undefined) {
      setWindSpeed(spec.environment.windSpeedKmh, immediate);
    } else if (spec.environment.windLevel !== undefined) {
      const approxKmh = spec.environment.windLevel * 5;
      setWindSpeed(approxKmh, immediate);
    }
  };

  const resolveAttachmentPosition = (
    attachment: AttachmentSpec,
    spec: TinySceneSpec,
    metrics: ContainerMetrics,
    customSlots: Record<string, THREE.Matrix4>,
    surfaces: SurfaceDescriptor[] = metrics.surfaceDescriptors ?? [],
  ): THREE.Vector3 => {
    if (attachment.anchor.mode === 'slot') {
      const slotId = attachment.anchor.slotId;
      const glbMat = customSlots[slotId];
      if (glbMat) {
        const pos = new THREE.Vector3();
        pos.setFromMatrixPosition(glbMat);
        return pos;
      }
      const slot = registries.resolveSlot(spec, slotId);
      if (slot) {
        const y = slot.relativeToContainerTop ? metrics.topY + slot.position[1] : slot.position[1];
        return new THREE.Vector3(slot.position[0], y, slot.position[2]);
      }
      return new THREE.Vector3(0, 0, 0);
    }
    const anchorSurfaceId = attachment.anchor.surfaceId;
    const planarSurface = surfaces.find((d) => d.surfaceId === anchorSurfaceId);
    if (planarSurface) {
      const { x: normX, z: normZ } = surfaceUvToNormalized(attachment.anchor.uv);
      return new THREE.Vector3(
        normX * planarSurface.radiusX,
        planarSurface.centerY + (attachment.anchor.offsetY ?? 0),
        normZ * planarSurface.radiusZ,
      );
    }
    const [u, v] = attachment.anchor.uv;
    const angle = (u - 0.5) * Math.PI * 2 + Math.PI * 0.25;
    const radius = Math.max(metrics.bottomRadius, metrics.topRadius) + 0.01;
    const y = v * metrics.height + (attachment.anchor.offsetY ?? 0);
    return new THREE.Vector3(Math.sin(angle) * radius, y, Math.cos(angle) * radius);
  };

  const mountSingleAttachment = async (
    attachment: AttachmentSpec,
    spec: TinySceneSpec,
    metrics: ContainerMetrics,
    customSlots: Record<string, THREE.Matrix4>,
    outlineMat: THREE.Material,
    mountId: number,
    token: number,
    surfaces: SurfaceDescriptor[] = metrics.surfaceDescriptors ?? [],
  ): Promise<MountedAttachmentRecord | null> => {
    const position = resolveAttachmentPosition(attachment, spec, metrics, customSlots, surfaces);
    const textureUris: string[] = [];
    const ownedTextures: THREE.Texture[] = [];
    const registeredTextures = new Set<THREE.Texture>();
    const registerTexture = (tex: THREE.Texture): void => {
      if (!registeredTextures.has(tex)) {
        registeredTextures.add(tex);
        ownedTextures.push(tex);
      }
    };

    if (attachment.kind === 'procedural_3d' || attachment.kind === 'glb_mesh') {
      const partFactory = attachment.source.partId
        ? registries.getPart(attachment.source.partId, spec.kit)
        : undefined;
      if (partFactory) {
        const node = partFactory(attachment, {
          uniforms,
          outlineMat,
          assetResolver,
          textures: {},
          metrics,
          registerTexture,
          onWarning: (msg) => emit('warning', msg),
        });
        node.position.copy(position);
        node.userData.attachmentId = attachment.id;
        return { spec: attachment, node, rig: null, textureUris, ownedTextures };
      }
      const placeholder = new THREE.Group();
      placeholder.name = `attachment_${attachment.id}`;
      placeholder.position.copy(position);
      placeholder.userData.attachmentId = attachment.id;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.06, 0.06),
        createManagedMaterial({ kind: 'toon', color: spec.palette.accent, uniforms }),
      );
      mesh.userData.attachmentId = attachment.id;
      placeholder.add(mesh);
      return { spec: attachment, node: placeholder, rig: null, textureUris, ownedTextures };
    }

    let atlasTex: THREE.Texture | null = null;
    if (attachment.source.assetUri) {
      atlasTex = await loadAtlasTexture(attachment.source.assetUri, assetResolver);
      if (!loadGate.isCurrent(token)) {
        if (atlasTex?.userData?.isTextureView) atlasTex.dispose();
        assetResolver.releaseTexture(attachment.source.assetUri);
        return null;
      }
      if (atlasTex) {
        textureUris.push(attachment.source.assetUri);
      }
    }

    const grid: [number, number] = attachment.source.grid ?? [3, 2];
    const cell: [number, number] = attachment.source.cell ?? [0, 0];
    const rawImg = atlasTex?.image as
      | { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }
      | undefined;
    const cellRgba = rawImg
      ? extractCellRgba(rawImg, cell, grid, 96, (msg) => emit('warning', msg))
      : null;

    const style = attachment.behavior?.style ?? 'extruded';
    if (style === 'billboard') {
      const rig = createBillboardCutoutRig({
        attachment: { ...attachment, id: `m${mountId}::${spec.id}::${attachment.id}` },
        position,
        texture: atlasTex,
        cellRgba,
        ctx: { uniforms, outlineMat },
        accentHex: spec.palette.accent,
      });
      rig.root.userData.attachmentKey = attachment.id;
      rig.root.userData.attachmentId = attachment.id;
      return { spec: attachment, node: rig.root, rig, textureUris, ownedTextures };
    }

    const group = createExtrudedCutoutMesh({
      attachment,
      position,
      texture: atlasTex,
      cellRgba,
      ctx: { uniforms, outlineMat },
      sideColor: spec.palette.ink,
    });
    group.userData.attachmentKey = attachment.id;
    group.userData.attachmentId = attachment.id;
    return { spec: attachment, node: group, rig: null, textureUris, ownedTextures };
  };

  const resolveSurfaceTextures = async (
    spec: TinySceneSpec,
  ): Promise<{ maps: ResolvedSurfaceMaps; uris: string[]; rawTextures: THREE.Texture[] }> => {
    const maps: ResolvedSurfaceMaps = {};
    const uris: string[] = [];
    const rawTextures: THREE.Texture[] = [];

    for (const [surfaceId, surface] of Object.entries(spec.surfaces ?? {})) {
      const albedoUri = surface.maps?.albedo;
      if (!albedoUri) continue;
      const tex = await loadAtlasTexture(albedoUri, assetResolver, {
        wrapS: surfaceId === 'wrap' ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
      });
      if (tex) {
        maps[surfaceId] = tex;
        uris.push(albedoUri);
        if (tex.userData?.isTextureView) rawTextures.push(tex);
      }
    }
    return { maps, uris, rawTextures };
  };

  const mountSpec = async (
    rawSpec: TinySceneSpec,
    position: [number, number],
    token: number,
    opts: MountSpecOptions = {},
  ): Promise<MountedSceneRecord | null> => {
    const { spec, warnings } = validateSpec(rawSpec);
    for (const w of warnings) emit('warning', w);

    const { maps: surfaceMaps, uris: textureUris, rawTextures } = await resolveSurfaceTextures(spec);
    if (!loadGate.isCurrent(token)) {
      for (const tex of rawTextures) tex.dispose();
      for (const uri of textureUris) assetResolver.releaseTexture(uri);
      return null;
    }

    ensureStyleForSpec(spec);

    const outlineMat = createSharedOutlineMaterial(spec.palette.ink, uniforms);
    mountSeq += 1;
    const mountId = mountSeq;

    const root = new THREE.Group();
    root.name = `scene_${spec.id}_${mountId}`;

    const ownedTextures: THREE.Texture[] = [...rawTextures];
    const shouldBuildPlinth =
      spec.plinth !== undefined ||
      (spec.container.shape !== 'parametric_tiers' && spec.style !== 'studio');
    if (shouldBuildPlinth) {
      const plinthGroup = buildPlinth(
        spec,
        { uniforms, outlineMat },
        { registerTexture: (tex) => ownedTextures.push(tex) },
      );
      root.add(plinthGroup);
    }

    const contentGroup = new THREE.Group();
    contentGroup.name = 'scene_content';
    root.add(contentGroup);

    const containerRes = buildContainer(spec, surfaceMaps, { uniforms, outlineMat });
    const containerGroup = containerRes.group;
    const metrics = containerRes.metrics;
    const tierLayout = containerRes.tierLayout ?? null;
    const buttercreamHandles = containerRes.buttercreamHandles ?? [];
    let inscriptionHandle: InscriptionHandle | null = null;
    if (tierLayout && tierLayout.tiers.length > 0) {
      inscriptionHandle = createInscriptionHandle();
      const initialInscription = resolveActiveInscription(spec);
      if (initialInscription) {
        inscriptionHandle.update(
          initialInscription,
          tierLayout,
          resolveInscriptionTierShape(tierLayout, initialInscription),
        );
      }
      containerGroup.add(inscriptionHandle.group);
    }
    contentGroup.add(containerGroup);

    const customSlots = extractGlbSlots(containerGroup).slots;
    const signboardTargets = new Map<string, THREE.Object3D>();
    const moodTargets: THREE.Object3D[] = [];
    let slideCurve: THREE.CatmullRomCurve3 | null = null;
    let slideReturnPath: THREE.Vector3[] | null = null;

    const buildCtx: EngineBuildContext = {
      uniforms,
      outlineMat,
      assetResolver,
      textures: surfaceMaps,
      metrics,
      palette: spec.palette,
      registerTexture: (tex) => ownedTextures.push(tex),
      registerSignboardTarget: (target, surfaceId = 'signboard') => {
        if (!target.name) {
          target.name = `signboard_target_${surfaceId}`;
        }
        signboardTargets.set(surfaceId, target);
      },
      registerMoodTarget: (target) => {
        moodTargets.push(target);
      },
      registerSlidePath: (curve, returnPath) => {
        slideCurve = curve;
        slideReturnPath = returnPath ?? null;
      },
      updateSignboardCanvas: (target, signboard) => {
        const tex = createSignboardCanvasSurface(signboard, { palette: spec.palette });
        if (!tex) return false;
        return applyCanvasTextureToTarget(target, tex, uniforms, ownedTextures);
      },
      onWarning: (msg) => emit('warning', msg),
    };

    if (spec.topper) {
      const topperFactory = registries.getTopper(spec.topper.type, spec.kit);
      if (topperFactory) {
        contentGroup.add(topperFactory(spec.topper, spec.container, buildCtx));
      }
    }

    if (spec.layout) {
      const layoutFactory = registries.getLayout(spec.layout, spec.kit);
      if (layoutFactory) {
        contentGroup.add(layoutFactory(spec, buildCtx));
      }
    }

    const attachmentsGroup = new THREE.Group();
    attachmentsGroup.name = 'scene_attachments';
    const attachmentsById = new Map<string, MountedAttachmentRecord>();
    const rigs: BillboardCutoutRig[] = [];

    for (const attachment of spec.attachments) {
      const rec = await mountSingleAttachment(
        attachment,
        spec,
        metrics,
        customSlots,
        outlineMat,
        mountId,
        token,
      );
      if (!loadGate.isCurrent(token)) {
        const disposed = new Set<THREE.Texture>();
        if (rec) {
          disposeObjectTree(rec.node);
          releaseAttachmentTextures(rec, disposed);
        }
        for (const prevRec of attachmentsById.values()) {
          disposeObjectTree(prevRec.node);
          releaseAttachmentTextures(prevRec, disposed);
        }
        attachmentsById.clear();
        inscriptionHandle?.dispose();
        for (const handle of buttercreamHandles) handle.dispose();
        disposeObjectTree(root);
        for (const tex of ownedTextures) {
          if (disposed.has(tex)) continue;
          disposed.add(tex);
          tex.dispose();
        }
        for (const uri of textureUris) assetResolver.releaseTexture(uri);
        return null;
      }
      if (rec) {
        attachmentsById.set(attachment.id, rec);
        attachmentsGroup.add(rec.node);
        if (rec.rig) rigs.push(rec.rig);
      }
    }
    contentGroup.add(attachmentsGroup);

    const moodTargetBoxes = captureLocalTargetBoxes(root, moodTargets);
    const dynamicNames = new Set<string>([containerGroup.name, attachmentsGroup.name]);
    for (const target of signboardTargets.values()) {
      if (target.name) dynamicNames.add(target.name);
    }
    for (const rig of rigs) {
      if (rig.root.name) dynamicNames.add(rig.root.name);
    }
    bakeStaticSubtree(contentGroup, dynamicNames, { uniforms });
    staticBakes += 1;
    structuralBuilds += 1;

    root.updateMatrixWorld(true);
    const localBox = new THREE.Box3();
    root.traverse((obj) => {
      if (
        !(obj instanceof THREE.Mesh) ||
        obj instanceof THREE.InstancedMesh ||
        obj.userData.isOutline
      ) {
        return;
      }
      localBox.expandByObject(obj);
    });
    if (localBox.isEmpty()) {
      localBox.set(
        new THREE.Vector3(-0.5, -0.072, -0.5),
        new THREE.Vector3(0.5, metrics.topY + 0.25, 0.5),
      );
    }

    const baseX = position[0] * PLINTH_SIZE;
    const baseZ = position[1] * PLINTH_SIZE;
    root.position.set(baseX, 0, baseZ);
    const restingWorldBox = localBox.clone().translate(new THREE.Vector3(baseX, 0, baseZ));
    orientBillboardsToward(rigs, root.position, cameraRig.getActiveCamera().position);

    const popDelay = opts.popDelay ?? 0;
    const popDuration = opts.popDuration ?? 0;
    if (popDuration > 0) {
      const initPop = computeSpringPop(0);
      root.scale.setScalar(initPop.scale);
      root.position.y = initPop.offsetY;
    }

    worldGroup.add(root);
    const record: MountedSceneRecord = {
      id: `mount_${mountId}_${spec.id}`,
      spec,
      root,
      contentGroup,
      containerGroup,
      attachmentsGroup,
      attachmentsById,
      metrics,
      rigs,
      slideCurve,
      slideReturnPath,
      moodTargetBoxes,
      localBox,
      restingWorldBox,
      signboardTargets,
      textures: ownedTextures,
      textureUris,
      popElapsed: 0,
      popDelay,
      popDuration,
      hoverAmount: 0,
      customSlots,
      surfaceDescriptors: (metrics.surfaceDescriptors ?? []).map((desc) => ({ ...desc })),
      tierLayout,
      buttercreamHandles,
      inscriptionHandle,
    };
    mounted.push(record);
    syncStudioTurntable();
    if (!opts.deferPickSync) {
      pickSyncFn?.();
    }
    return record;
  };

  const resolvePaletteRoleHex = (palette: PaletteSpec, role: PaletteRole): string => {
    switch (role) {
      case 'primary':
        return palette.primary;
      case 'secondary':
        return palette.secondary;
      case 'accent':
        return palette.accent;
      case 'awning0':
        return palette.awning[0];
      case 'awning1':
        return palette.awning[1];
      case 'ink':
        return palette.ink;
    }
  };

  const applyPaletteToLiveMaterials = (
    item: MountedSceneRecord,
    nextPalette: PaletteSpec,
  ): void => {
    const linearPalette: Array<THREE.Color | null> = [
      null,
      new THREE.Color(nextPalette.primary),
      new THREE.Color(nextPalette.secondary),
      new THREE.Color(nextPalette.accent),
      new THREE.Color(nextPalette.awning[0]),
      new THREE.Color(nextPalette.awning[1]),
      new THREE.Color(nextPalette.ink),
    ];

    const outlineReplacements = new Map<THREE.Material, THREE.Material>();
    const toonReplacements = new Map<THREE.Material, THREE.Material>();
    const oldToDispose = new Set<THREE.Material>();

    item.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;

      // In-place vertex color update for statically batched topper/layout geometry
      const vertexRoles = obj.geometry?.userData?.paletteVertexRoles as Uint8Array | undefined;
      if (vertexRoles) {
        const colorAttr = obj.geometry.getAttribute('color');
        if (colorAttr) {
          let dirtyColors = false;
          const count = Math.min(vertexRoles.length, colorAttr.count);
          for (let i = 0; i < count; i++) {
            const roleCode = vertexRoles[i];
            if (roleCode >= 1 && roleCode <= 6) {
              const c = linearPalette[roleCode]!;
              colorAttr.setXYZ(i, c.r, c.g, c.b);
              dirtyColors = true;
            }
          }
          if (dirtyColors) {
            colorAttr.needsUpdate = true;
          }
        }
      }

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      let changed = false;
      const nextMats = mats.map((m) => {
        if (!m || typeof m !== 'object') return m;
        const outlineMeta = m.userData?.outlineSpec as
          | { inkHex: string; widthMultiplier: number; usesSharedUniforms: boolean }
          | undefined;
        if (
          outlineMeta?.usesSharedUniforms &&
          outlineMeta.inkHex.toLowerCase() !== nextPalette.ink.toLowerCase()
        ) {
          let nextOutline = outlineReplacements.get(m);
          if (!nextOutline) {
            nextOutline = createSharedOutlineMaterial(
              nextPalette.ink,
              uniforms,
              outlineMeta.widthMultiplier,
            );
            outlineReplacements.set(m, nextOutline);
            oldToDispose.add(m);
          }
          changed = true;
          return nextOutline;
        }
        const toonSpec = m.userData?.toonSpec as
          | {
              color: string;
              preserveMapBrightness: number;
              receiveSnow: boolean;
              hasMap: boolean;
              transparent: boolean;
              opacity: number;
              alphaTest: number;
              side: THREE.Side;
              depthWrite: boolean;
              paletteRole?: PaletteRole;
            }
          | undefined;
        const role = (m.userData?.paletteRole ?? toonSpec?.paletteRole) as PaletteRole | undefined;
        if (toonSpec && !toonSpec.hasMap && role) {
          const mappedHex = resolvePaletteRoleHex(nextPalette, role);
          if (mappedHex.toLowerCase() !== toonSpec.color.toLowerCase()) {
            let nextToon = toonReplacements.get(m);
            if (!nextToon) {
              nextToon = createManagedMaterial({
                kind: 'toon',
                color: mappedHex,
                uniforms,
                preserveMapBrightness: toonSpec.preserveMapBrightness,
                receiveSnow: toonSpec.receiveSnow,
                transparent: toonSpec.transparent,
                opacity: toonSpec.opacity,
                alphaTest: toonSpec.alphaTest,
                side: toonSpec.side,
                depthWrite: toonSpec.depthWrite,
                paletteRole: role,
              });
              toonReplacements.set(m, nextToon);
              oldToDispose.add(m);
            }
            changed = true;
            return nextToon;
          }
        }
        return m;
      });
      if (changed) {
        obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
      }
    });

    for (const oldMat of oldToDispose) {
      oldMat.dispose();
    }
  };

  const applyL1Updates = (
    item: MountedSceneRecord,
    prevSpec: TinySceneSpec,
    nextSpec: TinySceneSpec,
  ): void => {
    const envChanged = !deepEqual(prevSpec.environment, nextSpec.environment);
    const paletteChanged = !deepEqual(prevSpec.palette, nextSpec.palette);
    item.spec = nextSpec;

    if (envChanged) {
      syncMoodWeatherFromSpec(nextSpec, true);
      if (activeStyle && activeStyleState !== null) {
        activeStyle.applyEnvironment?.(activeStyleState, nextSpec.environment, nextSpec.palette);
        applyBackdropVisibility(backdropVisible);
      }
    }
    if (paletteChanged) {
      applyPaletteToLiveMaterials(item, nextSpec.palette);
    }

    let anyContainerChanged = false;
    if (
      prevSpec.container.shape === 'parametric_tiers' &&
      nextSpec.container.shape === 'parametric_tiers' &&
      (paletteChanged || !deepEqual(prevSpec.container, nextSpec.container))
    ) {
      anyContainerChanged = !deepEqual(prevSpec.container, nextSpec.container);
      if (item.buttercreamHandles.length > 0 && item.tierLayout) {
        for (
          let i = 0;
          i < Math.min(nextSpec.container.tiers.length, item.buttercreamHandles.length);
          i += 1
        ) {
          const prevTier = prevSpec.container.tiers[i];
          const nextTier = nextSpec.container.tiers[i];
          const layoutTier = item.tierLayout.tiers[i];
          layoutTier.spec = nextTier;
          const roughnessChanged = prevTier?.roughness !== nextTier.roughness;
          const sheenChanged = prevTier?.sheen !== nextTier.sheen;
          item.buttercreamHandles[i].update({
            primaryColor: nextTier.color ?? nextSpec.palette.primary,
            secondaryColor: nextTier.secondaryColor ?? nextSpec.palette.secondary,
            gradientEnabled: Boolean(nextTier.gradient),
            ...(roughnessChanged || nextTier.roughness !== undefined
              ? { roughness: nextTier.roughness ?? DEFAULT_BUTTERCREAM_ROUGHNESS }
              : {}),
            ...(sheenChanged || nextTier.sheen !== undefined
              ? { sheen: nextTier.sheen ?? DEFAULT_BUTTERCREAM_SHEEN }
              : {}),
            minY: layoutTier.baseY,
            maxY: layoutTier.topY,
          });
        }
      } else if (anyContainerChanged) {
        for (let i = 0; i < nextSpec.container.tiers.length; i++) {
          const prevTier = prevSpec.container.tiers[i];
          const nextTier = nextSpec.container.tiers[i];
          if (prevTier.color === nextTier.color) continue;
          const tierMesh = item.containerGroup.getObjectByName(`container_tier_${i}`);
          if (!(tierMesh instanceof THREE.Mesh)) continue;
          const mat = tierMesh.material as THREE.Material;
          const toonSpec = mat.userData?.toonSpec as
            | {
                color: string;
                preserveMapBrightness: number;
                receiveSnow: boolean;
                hasMap: boolean;
                transparent: boolean;
                opacity: number;
                alphaTest: number;
                side: THREE.Side;
                depthWrite: boolean;
              }
            | undefined;
          if (toonSpec && !toonSpec.hasMap) {
            const nextMat = createManagedMaterial({
              kind: 'toon',
              color: nextTier.color ?? nextSpec.palette.primary,
              uniforms,
              preserveMapBrightness: toonSpec.preserveMapBrightness,
              receiveSnow: toonSpec.receiveSnow,
              transparent: toonSpec.transparent,
              opacity: toonSpec.opacity,
              alphaTest: toonSpec.alphaTest,
              side: toonSpec.side,
              depthWrite: toonSpec.depthWrite,
              paletteRole: nextTier.color ? undefined : 'primary',
            });
            tierMesh.material = nextMat;
            mat.dispose();
          }
        }
      }
    }

    let anyTextChanged = false;
    const surfaceIds = new Set([
      ...Object.keys(prevSpec.surfaces ?? {}),
      ...Object.keys(nextSpec.surfaces ?? {}),
    ]);
    for (const surfaceId of surfaceIds) {
      const prevSurf = prevSpec.surfaces?.[surfaceId];
      const nextSurf = nextSpec.surfaces?.[surfaceId];
      const prevText = prevSurf?.textCanvas;
      const nextText = nextSurf?.textCanvas;
      if (!nextText) continue;
      if (!paletteChanged && deepEqual(prevText, nextText)) continue;
      anyTextChanged = true;
      const target = item.signboardTargets.get(surfaceId);
      if (!target) continue;
      const tex = createSignboardCanvasSurface(nextText, { palette: nextSpec.palette });
      if (tex) {
        applyCanvasTextureToTarget(target, tex, uniforms, item.textures);
      }
    }

    let anyInscriptionChanged = false;
    if (item.inscriptionHandle && item.tierLayout) {
      const prevInscription = resolveActiveInscription(prevSpec);
      const nextInscription = resolveActiveInscription(nextSpec);
      if (!deepEqual(prevInscription, nextInscription)) {
        anyInscriptionChanged = true;
        if (nextInscription) {
          item.inscriptionHandle.update(
            nextInscription,
            item.tierLayout,
            resolveInscriptionTierShape(item.tierLayout, nextInscription),
          );
        } else {
          item.inscriptionHandle.dispose();
        }
      }
    }

    if (
      envChanged ||
      paletteChanged ||
      anyTextChanged ||
      anyInscriptionChanged ||
      anyContainerChanged
    ) {
      uniformUpdates += 1;
    }
  };

  const notifyAddonsSpecChange = (spec: TinySceneSpec, dirty: ReconcileDirtyLevel): void => {
    const schemaDirty = toSchemaDirtyLevel(dirty);
    if (!schemaDirty) return;
    for (const entry of addons) {
      entry.addon.onSpecChange?.(entry.state, spec, schemaDirty);
    }
  };

  const detectBackend = (r: RendererLike): BackendKind => {
    const b = r.backend as { isWebGPUBackend?: boolean } | undefined;
    return b?.isWebGPUBackend ? 'webgpu' : 'webgl2';
  };

  const handleWebGLContextLost = (ev: Event) => {
    ev.preventDefault();
    stop();
    emit('contextLost', 'WebGL context lost');
  };

  const init = async (): Promise<BackendKind> => {
    if (initialized && backend) return backend;

    let candidate: RendererLike;
    if (options.rendererFactory) {
      if (!canvas) {
        throw new Error('TinyVerseEngine requires a canvas element');
      }
      candidate = options.rendererFactory({
        canvas,
        antialias: true,
        alpha: true,
        forceWebGL: Boolean(options.forceWebGL),
      });
      await candidate.init();
      backend = detectBackend(candidate);
    } else {
      if (!canvas) {
        throw new Error('TinyVerseEngine requires a canvas element or DOM host');
      }
      const makeReal = (forceWebGL: boolean) =>
        new THREE.WebGPURenderer({
          canvas,
          antialias: true,
          alpha: true,
          forceWebGL,
        }) as unknown as RendererLike;

      candidate = makeReal(Boolean(options.forceWebGL));
      try {
        await candidate.init();
      } catch (err) {
        if (!options.forceWebGL) {
          emit(
            'warning',
            `WebGPU initialization failed (${err instanceof Error ? err.message : String(err)}); falling back to WebGL2`,
          );
          try {
            candidate.dispose();
          } catch {
            // Ignore disposal error from failed WebGPU init attempt
          }
          candidate = makeReal(true);
          await candidate.init();
        } else {
          throw err;
        }
      }
      backend = detectBackend(candidate);
    }

    if (loadGate.isDisposed()) {
      try {
        candidate.dispose();
      } catch {
        // Ignore disposal error from renderer init completing after dispose()
      }
      renderer = null;
      return backend;
    }

    renderer = candidate;
    baseRendererState = captureRendererState(renderer);

    renderer.setClearColor(0x000000, 0);
    if (activeStyle?.configureRenderer) {
      activeStyle.configureRenderer(renderer);
    }
    initialized = true;

    const device = (
      renderer.backend as { device?: { lost?: Promise<{ message?: string }> } } | undefined
    )?.device;
    if (device?.lost) {
      void device.lost.then((info) => {
        if (!loadGate.isDisposed()) {
          stop();
          emit('contextLost', info.message || 'WebGPU device lost');
        }
      });
    }

    canvas?.addEventListener('webglcontextlost', handleWebGLContextLost);
    const rect =
      canvas && typeof canvas.getBoundingClientRect === 'function'
        ? canvas.getBoundingClientRect()
        : { width: viewportWidth, height: viewportHeight };
    resize(rect.width || viewportWidth, rect.height || viewportHeight);
    emit('backendReady', backend);
    return backend;
  };

  const loadSpec = async (
    rawSpec: TinySceneSpec,
    opts: { position?: [number, number]; clearExisting?: boolean; animateEntrance?: boolean } = {},
  ): Promise<void> => {
    const { position = [0, 0], clearExisting = true, animateEntrance = true } = opts;
    const token = loadGate.next();
    if (clearExisting) {
      clearMounted();
      frustumHalf = BASE_FRUSTUM_HALF;
      cameraRig.getActiveCamera().zoom = 1;
      controlsBridge?.setAutoRotate(false);
      controlsBridge?.setTarget(DEFAULT_TARGET.x, DEFAULT_TARGET.y, DEFAULT_TARGET.z);
      if (!controlsBridge) cameraTarget.copy(DEFAULT_TARGET);
      updateCameraFrustum();
      controlsBridge?.syncAfterTeleport();
    }
    const mountedRec = await mountSpec(rawSpec, position, token, {
      popDelay: 0,
      popDuration: animateEntrance ? 0.52 : 0,
    });
    if (clearExisting && mountedRec && loadGate.isCurrent(token)) {
      syncMoodWeatherFromSpec(mountedRec.spec, false);
      notifyAddonsSpecChange(mountedRec.spec, 'L3_STRUCTURAL');
      emit('specChange', { spec: mountedRec.spec, dirty: 'L3_STRUCTURAL' });
    }
  };

  const updateSpec = async (
    rawNextSpec: TinySceneSpec,
    specId?: string,
  ): Promise<ReconcileDirtyLevel> => {
    const { spec: nextSpec, warnings } = validateSpec(rawNextSpec);
    for (const w of warnings) emit('warning', w);

    const active =
      specId !== undefined
        ? mounted.find((m) => m.spec.id === specId || m.id === specId) ?? null
        : mounted[0] ?? null;

    if (specId !== undefined && !active) {
      return 'none';
    }

    const prevSpec = active?.spec ?? null;
    const dirty = classifySpecDiff(
      prevSpec,
      nextSpec,
      active
        ? {
            liveTierPbr: active.buttercreamHandles.length > 0,
            liveInscription: Boolean(active.inscriptionHandle),
          }
        : {},
    );

    if (dirty === 'none') {
      return 'none';
    }

    if (dirty === 'L1_UNIFORM' && active && prevSpec) {
      applyL1Updates(active, prevSpec, nextSpec);
      notifyAddonsSpecChange(nextSpec, 'L1_UNIFORM');
      emit('specChange', { spec: nextSpec, dirty: 'L1_UNIFORM' });
      if (initialized && !loadGate.isDisposed()) {
        renderer?.render(scene, cameraRig.getActiveCamera());
      }
      return 'L1_UNIFORM';
    }

    if (dirty === 'L2_ATTACHMENTS' && active && prevSpec) {
      const token = loadGate.next();
      const diff = diffAttachments(prevSpec.attachments, nextSpec.attachments);
      const outlineMat = createSharedOutlineMaterial(nextSpec.palette.ink, uniforms);
      const toRemove = [...diff.removed, ...diff.updated.map((u) => u.prev)];
      const toAdd = [...diff.added, ...diff.updated.map((u) => u.next)];

      // Stage all async additions BEFORE mutating or disposing live attachments (atomic swap)
      const stagedAdditions: MountedAttachmentRecord[] = [];
      for (const att of toAdd) {
        const rec = await mountSingleAttachment(
          att,
          nextSpec,
          active.metrics,
          active.customSlots,
          outlineMat,
          mountSeq,
          token,
          active.surfaceDescriptors,
        );
        if (!loadGate.isCurrent(token)) {
          const disposed = new Set<THREE.Texture>();
          if (rec) {
            disposeObjectTree(rec.node);
            releaseAttachmentTextures(rec, disposed);
          }
          for (const staged of stagedAdditions) {
            disposeObjectTree(staged.node);
            releaseAttachmentTextures(staged, disposed);
          }
          outlineMat.dispose();
          return 'none';
        }
        if (rec) {
          stagedAdditions.push(rec);
        }
      }

      let outlineUsed = false;
      for (const rec of stagedAdditions) {
        rec.node.traverse((obj) => {
          if (outlineUsed || !(obj instanceof THREE.Mesh)) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          if (mats.includes(outlineMat)) {
            outlineUsed = true;
          }
        });
        if (outlineUsed) break;
      }
      if (!outlineUsed) {
        outlineMat.dispose();
      }

      // Apply removals and staged additions synchronously once token is confirmed current
      for (const rem of toRemove) {
        const rec = active.attachmentsById.get(rem.id);
        if (!rec) continue;
        active.attachmentsGroup.remove(rec.node);
        disposeObjectTree(rec.node);
        releaseAttachmentTextures(rec);
        active.attachmentsById.delete(rem.id);
        if (rec.rig) {
          const idx = active.rigs.indexOf(rec.rig);
          if (idx >= 0) active.rigs.splice(idx, 1);
        }
      }

      for (const rec of stagedAdditions) {
        active.attachmentsById.set(rec.spec.id, rec);
        active.attachmentsGroup.add(rec.node);
        if (rec.rig) active.rigs.push(rec.rig);
      }

      applyL1Updates(active, prevSpec, nextSpec);
      attachmentReconciles += 1;
      orientBillboardsToward(active.rigs, active.root.position, cameraRig.getActiveCamera().position);
      pickSyncFn?.();
      notifyAddonsSpecChange(nextSpec, 'L2_ATTACHMENTS');
      emit('specChange', { spec: nextSpec, dirty: 'L2_ATTACHMENTS' });
      if (initialized && !loadGate.isDisposed()) {
        renderer?.render(scene, cameraRig.getActiveCamera());
      }
      return 'L2_ATTACHMENTS';
    }

    if (active && (specId !== undefined || mounted.length > 1)) {
      const token = loadGate.next();
      const pos: [number, number] = [
        active.root.position.x / PLINTH_SIZE,
        active.root.position.z / PLINTH_SIZE,
      ];
      const prevIndex = mounted.indexOf(active);
      const replacement = await mountSpec(nextSpec, pos, token, {
        popDelay: 0,
        popDuration: 0,
        deferPickSync: true,
      });
      if (!replacement || !loadGate.isCurrent(token)) {
        return 'none';
      }
      const newIdx = mounted.indexOf(replacement);
      if (newIdx >= 0) mounted.splice(newIdx, 1);
      if (prevIndex >= 0) {
        mounted.splice(prevIndex, 1, replacement);
      } else {
        mounted.push(replacement);
      }
      worldGroup.remove(active.root);
      releaseRecordHandles(active);
      disposeObjectTree(active.root);
      releaseRecordTexturesAll(active);
      syncStudioTurntable();
      pickSyncFn?.();
      notifyAddonsSpecChange(replacement.spec, 'L3_STRUCTURAL');
      emit('specChange', { spec: replacement.spec, dirty: 'L3_STRUCTURAL' });
      if (initialized && !loadGate.isDisposed()) {
        renderer?.render(scene, cameraRig.getActiveCamera());
      }
      return 'L3_STRUCTURAL';
    }

    await loadSpec(nextSpec, { animateEntrance: false });
    return 'L3_STRUCTURAL';
  };

  const setMood = (mood: MoodId, immediate = false): void => {
    const prev = currentMood;
    const blended = lerpMoodValues(moodFrom, moodTo, moodT);
    currentMood = mood;
    moodFrom = immediate ? { ...MOOD_PRESETS[mood] } : blended;
    moodTo = { ...MOOD_PRESETS[mood] };
    moodT = immediate ? 1 : 0;
    if (immediate) {
      applyAtmosphere(
        MOOD_PRESETS[mood],
        lerpWeatherValues(weatherFrom, weatherTo, weatherT),
        currentWindStrength,
      );
    }
    if (prev !== mood || immediate) {
      emit('moodChange', mood);
    }
  };

  const setWeather = (weather: WeatherId, immediate = false): void => {
    const prev = currentWeather;
    const blended = lerpWeatherValues(weatherFrom, weatherTo, weatherT);
    currentWeather = weather;
    weatherFrom = immediate ? { ...WEATHER_PRESETS[weather] } : blended;
    weatherTo = { ...WEATHER_PRESETS[weather] };
    weatherT = immediate ? 1 : 0;
    if (immediate) {
      applyAtmosphere(
        lerpMoodValues(moodFrom, moodTo, moodT),
        WEATHER_PRESETS[weather],
        currentWindStrength,
      );
    }
    if (prev !== weather || immediate) {
      emit('weatherChange', weather);
    }
  };

  const setWindSpeed = (kmh: number, immediate = false): void => {
    const safe = Number.isFinite(kmh) ? Math.max(0, Math.round(kmh * 10) / 10) : 0;
    const prev = windSpeedKmh;
    windSpeedKmh = safe;
    windTargetStrength = kmhToBeaufort(safe).strength;
    if (immediate) {
      currentWindStrength = windTargetStrength;
      if (isToonStyleState(activeStyleState)) {
        activeStyleState.windStrength = currentWindStrength;
        activeStyleState.particleUniforms.setWindStrength(currentWindStrength);
      }
    }
    if (prev !== safe || immediate) {
      emit('windChange', safe);
    }
  };

  const updateSurfaceText = (
    surfaceId: string,
    next: SignboardSpec,
    specId?: string,
  ): boolean => {
    let updated = false;
    for (const item of mounted) {
      if (specId && item.spec.id !== specId && item.id !== specId) continue;
      const existingSurface = item.spec.surfaces[surfaceId] ?? {};
      item.spec = {
        ...item.spec,
        surfaces: {
          ...item.spec.surfaces,
          [surfaceId]: { ...existingSurface, textCanvas: { ...next } },
        },
      };
      const target = item.signboardTargets.get(surfaceId);
      if (target) {
        const tex = createSignboardCanvasSurface(next, { palette: item.spec.palette });
        if (tex && applyCanvasTextureToTarget(target, tex, uniforms, item.textures)) {
          updated = true;
        }
      } else {
        updated = true;
      }
    }
    if (updated) {
      uniformUpdates += 1;
      if (initialized && !loadGate.isDisposed()) {
        renderer?.render(scene, cameraRig.getActiveCamera());
      }
    }
    return updated;
  };

  const step = (dtSeconds: number): void => {
    const dt = clampDeltaTime(dtSeconds);
    elapsedSeconds += dt;

    const windAlpha = 1 - Math.exp(-dt * 4);
    currentWindStrength += (windTargetStrength - currentWindStrength) * windAlpha;

    let atmosphereDirty = false;
    if (moodT < 1) {
      moodT = Math.min(1, moodT + dt / MOOD_TRANSITION_SEC);
      atmosphereDirty = true;
    }
    if (weatherT < 1) {
      weatherT = Math.min(1, weatherT + dt / WEATHER_TRANSITION_SEC);
      atmosphereDirty = true;
    }
    if (atmosphereDirty) {
      applyAtmosphere(
        lerpMoodValues(moodFrom, moodTo, moodT),
        lerpWeatherValues(weatherFrom, weatherTo, weatherT),
        currentWindStrength,
      );
    }

    activeStyle?.update?.(activeStyleState, dt, elapsedSeconds);

    const activeCam = cameraRig.getActiveCamera();
    if (presetAnim) {
      presetAnim.elapsed += dt;
      const rawT = Math.min(1, presetAnim.elapsed / Math.max(0.01, presetAnim.duration));
      const eased = easeInOutCubic(rawT);
      const nextTarget = new THREE.Vector3().lerpVectors(
        presetAnim.fromTarget,
        presetAnim.toTarget,
        eased,
      );
      controlsBridge?.setTarget(nextTarget.x, nextTarget.y, nextTarget.z);
      if (!controlsBridge) cameraTarget.copy(nextTarget);
      const nextAz =
        presetAnim.fromAz + shortestAngleDelta(presetAnim.fromAz, presetAnim.toAz) * eased;
      const nextEl = presetAnim.fromEl + (presetAnim.toEl - presetAnim.fromEl) * eased;
      const nextZoom = presetAnim.fromZoom + (presetAnim.toZoom - presetAnim.fromZoom) * eased;
      const isPersp = cameraRig.getProjection() === 'perspective';
      const nextDist = presetAnim.fromDist + (presetAnim.toDist - presetAnim.fromDist) * eased;
      activeCam.zoom = nextZoom;
      setCameraAngles(nextAz, nextEl, isPersp ? nextDist : undefined);
      activeCam.updateProjectionMatrix();
      controlsBridge?.syncAfterTeleport();
      if (rawT >= 1) {
        presetAnim = null;
      }
    }

    const zoom = Math.max(0.5, activeCam.zoom);
    uniforms.setOutlineWidth(BASE_OUTLINE_WIDTH / Math.pow(zoom, 0.7));

    for (const item of mounted) {
      if (item.popDuration > 0 && item.popElapsed < item.popDelay + item.popDuration) {
        item.popElapsed += dt;
        const p = Math.max(0, (item.popElapsed - item.popDelay) / item.popDuration);
        const pop = computeSpringPop(p);
        item.root.scale.setScalar(pop.scale);
        item.root.position.y = pop.offsetY;
      }
    }

    for (const entry of addons) {
      entry.addon.update?.(entry.state, dt, elapsedSeconds);
    }
  };

  const scheduleRaf = (): void => {
    if (rafId !== null || renderPaused || !running || loadGate.isDisposed()) return;
    if (typeof requestAnimationFrame !== 'function') return;
    lastRafMs = null;
    const tick = (nowMs: number) => {
      if (loadGate.isDisposed() || !running || renderPaused) {
        rafId = null;
        return;
      }
      const dt = lastRafMs === null ? 0.016 : (nowMs - lastRafMs) / 1000;
      lastRafMs = nowMs;
      step(dt);
      if (initialized) {
        renderer?.render(scene, cameraRig.getActiveCamera());
      }
      if (running && !renderPaused && !loadGate.isDisposed()) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };
    rafId = requestAnimationFrame(tick);
  };

  const start = (): void => {
    if (loadGate.isDisposed()) return;
    running = true;
    scheduleRaf();
  };

  const stop = (): void => {
    running = false;
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastRafMs = null;
  };

  const setRenderPaused = (paused: boolean): void => {
    if (renderPaused === paused) return;
    renderPaused = paused;
    if (paused) {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastRafMs = null;
    } else if (running && !loadGate.isDisposed()) {
      scheduleRaf();
    }
  };

  const setViewportSize = (width: number, height: number, pixelRatio?: number): void => {
    viewportWidth = Math.max(1, Math.round(width));
    viewportHeight = Math.max(1, Math.round(height));
    const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const dpr =
      pixelRatio !== undefined
        ? Math.max(0.1, pixelRatio)
        : computeEffectivePixelRatio(viewportWidth, viewportHeight, rawDpr, pixelRatioCap);
    renderer?.setPixelRatio(dpr);
    renderer?.setSize(viewportWidth, viewportHeight, false);
    updateCameraFrustum();
  };

  const resize = (width: number, height: number): void => {
    setViewportSize(width, height);
  };

  const on = <K extends keyof EngineEventMap>(
    event: K,
    listener: (payload: EngineEventMap[K]) => void,
  ): (() => void) => {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    const wrapped = listener as (payload: unknown) => void;
    set.add(wrapped);
    return () => {
      set?.delete(wrapped);
    };
  };

  const addonHost: EngineAddonHost = {
    canvas,
    scene,
    worldGroup,
    get camera() {
      return cameraRig.getActiveCamera();
    },
    uniforms,
    getMounted: () => mounted,
    setMounted: (items) => {
      mounted = items;
    },
    clearMounted,
    mountSpec,
    nextLoadToken: () => loadGate.next(),
    isTokenCurrent: (token) => loadGate.isCurrent(token),
    getViewportSize: () => ({ width: viewportWidth, height: viewportHeight }),
    getFrustumHalf: () => frustumHalf,
    setFrustumHalf: (value) => {
      frustumHalf = value;
    },
    updateCameraFrustum,
    getSurfaceDescriptors,
    setCameraPreset,
    setSkyTransform: (offset, sunScale, cloudScale) => {
      if (isToonStyleState(activeStyleState)) {
        if (activeStyleState.sun) {
          activeStyleState.sun.group.position.copy(offset);
          activeStyleState.sun.setGridScale(sunScale);
        }
        if (activeStyleState.clouds) {
          activeStyleState.clouds.group.position.copy(offset);
          activeStyleState.clouds.group.scale.setScalar(cloudScale);
        }
      }
    },
    getSkyScale: () => {
      if (isToonStyleState(activeStyleState)) {
        return {
          sunScale: activeStyleState.sun?.group.scale.x || 1,
          cloudScale: activeStyleState.clouds?.group.scale.x || 1,
          weatherScale: activeStyleState.weatherParticles?.scale.clone() ?? new THREE.Vector3(1, 1, 1),
        };
      }
      return { sunScale: 1, cloudScale: 1, weatherScale: new THREE.Vector3(1, 1, 1) };
    },
    setWeatherScale: (x, y, z) => {
      if (isToonStyleState(activeStyleState) && activeStyleState.weatherParticles) {
        activeStyleState.weatherParticles.scale.set(x, y, z);
      }
    },
    setMood,
    getMood: () => currentMood,
    setWeather,
    setWindSpeed,
    syncPickTargets: () => {
      pickSyncFn?.();
    },
    registerControlsBridge: (bridge) => {
      controlsBridge = bridge;
    },
    setControlsEnabled: (enabled) => {
      controlsBridge?.setEnabled?.(enabled);
    },
    registerPickSync: (syncFn) => {
      pickSyncFn = syncFn;
    },
    registerAddonHooks: (hooks) => {
      if (!hooks) return () => {};
      addonHooksList.push(hooks);
      let unsubscribed = false;
      return () => {
        if (unsubscribed) return;
        unsubscribed = true;
        const idx = addonHooksList.indexOf(hooks);
        if (idx >= 0) addonHooksList.splice(idx, 1);
      };
    },
    emit,
    disposeObjectTree,
    releaseRecordTextures: (item) => {
      releaseRecordHandles(item);
      releaseRecordTexturesAll(item);
    },
    orientBillboards: orientBillboardsToward,
  };

  const useAddon = <TState>(addon: AddonPlugin<EngineAddonHost, TState>): TState => {
    const state = addon.attach ? addon.attach(addonHost) : (undefined as TState);
    addons.push({ addon: addon as AddonPlugin<EngineAddonHost, unknown>, state });
    return state;
  };

  if (options.addons) {
    for (const addon of options.addons) {
      useAddon(addon);
    }
  }

  const getStats = (): EngineStats => {
    let attachmentCount = 0;
    for (const item of mounted) attachmentCount += item.attachmentsById.size;
    return {
      backend,
      mountedCount: mounted.length,
      attachmentCount,
      drawCalls: countSceneMeshes(worldGroup),
      elapsedSeconds,
      structuralBuilds,
      staticBakes,
      attachmentReconciles,
      uniformUpdates,
      assets: assetResolver.getStats(),
    };
  };

  const captureViewState = (): EngineViewState => {
    const activeCam = cameraRig.getActiveCamera();
    const target = getActiveTarget();
    const { azimuthRad, elevationRad } = getCameraAnglesFromVectors(activeCam.position, target);
    return {
      width: viewportWidth,
      height: viewportHeight,
      pixelRatio: renderer?.getPixelRatio() ?? 1,
      mood: currentMood,
      weather: currentWeather,
      windSpeedKmh,
      backdropVisible,
      cameraAzimuthRad: azimuthRad,
      cameraElevationRad: elevationRad,
      cameraZoom: activeCam.zoom,
      frustumHalf,
      cameraTarget: [target.x, target.y, target.z],
      autoRotate: controlsBridge?.getAutoRotate() ?? false,
      renderPaused,
      projection: cameraRig.getProjection(),
      cameraDistance: cameraRig.getCameraDistance(target),
      cameraFovDeg: cameraRig.getFovDeg(),
    };
  };

  const restoreViewState = (state: EngineViewState): void => {
    presetAnim = null;
    frustumHalf = state.frustumHalf;
    const targetVec = new THREE.Vector3(
      state.cameraTarget[0],
      state.cameraTarget[1],
      state.cameraTarget[2],
    );
    controlsBridge?.setTarget(targetVec.x, targetVec.y, targetVec.z);
    if (!controlsBridge) {
      cameraTarget.copy(targetVec);
    }
    const nextProjection = state.projection ?? cameraRig.getProjection();
    const activeCam = cameraRig.setProjection(nextProjection, {
      fovDeg: state.cameraFovDeg,
      target: targetVec,
      frustumHalf: state.frustumHalf,
      width: state.width,
      height: state.height,
    });
    controlsBridge?.setCamera?.(activeCam);
    setViewportSize(state.width, state.height, state.pixelRatio);
    activeCam.zoom = state.cameraZoom;
    setCameraAngles(state.cameraAzimuthRad, state.cameraElevationRad, state.cameraDistance);
    activeCam.updateProjectionMatrix();
    controlsBridge?.setAutoRotate(state.autoRotate);
    controlsBridge?.syncAfterTeleport();
    applyBackdropVisibility(state.backdropVisible);
    setMood(state.mood, true);
    setWeather(state.weather, true);
    setWindSpeed(state.windSpeedKmh, true);
    setRenderPaused(state.renderPaused);
  };

  const setCameraPose = (pose: {
    azimuthRad?: number;
    elevationRad?: number;
    zoom?: number;
  }): void => {
    presetAnim = null;
    const activeCam = cameraRig.getActiveCamera();
    const target = getActiveTarget();
    const current = getCameraAnglesFromVectors(activeCam.position, target);
    const az = pose.azimuthRad ?? current.azimuthRad;
    const el = pose.elevationRad ?? current.elevationRad;
    if (pose.zoom !== undefined) {
      activeCam.zoom = pose.zoom;
      activeCam.updateProjectionMatrix();
    }
    setCameraAngles(az, el);
    controlsBridge?.syncAfterTeleport();
  };

  const renderOnce = (): void => {
    if (!initialized || loadGate.isDisposed()) return;
    if (snapshotBracketDepth > 0) {
      renderer?.render(scene, cameraRig.getActiveCamera());
      return;
    }
    runBeforeSnapshotHooks();
    try {
      renderer?.render(scene, cameraRig.getActiveCamera());
    } finally {
      runAfterSnapshotHooks();
    }
  };

  const dispose = (): void => {
    if (loadGate.isDisposed()) return;
    loadGate.dispose();
    stop();
    canvas?.removeEventListener('webglcontextlost', handleWebGLContextLost);
    for (const entry of addons) {
      entry.addon.dispose?.(entry.state);
    }
    addons.length = 0;
    clearMounted();
    disposeActiveStyle();
    assetResolver.disposeAll();
    if (initialized && renderer) {
      renderer.dispose();
      renderer = null;
    }
    if (ownsCanvas && canvas && canvas.parentElement) {
      canvas.parentElement.removeChild(canvas);
    }
    listeners.clear();
  };

  return {
    init,
    loadSpec,
    updateSpec,
    setCameraPreset,
    getProjection: () => cameraRig.getProjection(),
    runBeforeSnapshotHooks,
    runAfterSnapshotHooks,
    setMood,
    getMood: () => currentMood,
    setWeather,
    getWeather: () => currentWeather,
    setWindSpeed,
    getWindSpeed: () => windSpeedKmh,
    updateSurfaceText,
    step,
    start,
    stop,
    setRenderPaused,
    resize,
    on,
    useAddon,
    getRegistries: () => registries,
    getAssetResolver: () => assetResolver,
    getStats,
    dispose,
    getCanvas: () => canvas,
    getBackend: () => backend,
    renderOnce,
    captureViewState,
    restoreViewState,
    setCameraPose,
    setViewportSize,
    setBackdropVisible: applyBackdropVisibility,
  };
}
