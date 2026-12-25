export {
  createAssetResolver,
  normalizeTextureImage,
  type AssetProtocolHandler,
  type AssetProtocolResult,
  type AssetResolver,
  type AssetResolverOptions,
  type AssetResolverStats,
  type CanvasContext2DLike,
  type CanvasFactory,
  type CanvasLike,
  type ImageLike,
} from './assets/resolver';

export {
  createButtercreamMaterial,
  createDripGanacheMaterial,
  createGoldMaterial,
  createInvertedHullOutlineMaterial,
  createManagedMaterial,
  createOakMaterial,
  createPearlMaterial,
  createPipingMaterial,
  createPorcelainMaterial,
  createSatinRibbonMaterial,
  createShadowCatcherMaterial,
  createSharedOutlineMaterial,
  createSharedSceneUniforms,
  createVertexColoredToonMaterial,
  type ButtercreamParams,
  type ManagedMaterialKind,
  type ManagedMaterialOptions,
  type OutlineMaterialMeta,
  type PaletteRole,
  type SharedSceneUniformsHandle,
  type StudioButtercreamHandle,
  type ToonMaterialMeta,
} from './materials/index';

export { computeSmoothNormals } from './geometry/smoothNormals';
export { attachOutline } from './geometry/outline';
export {
  buildContainer,
  type BuildContainerResult,
  type ContainerMetrics,
  type GeometryBuildContext,
  type ResolvedSurfaceMaps,
} from './geometry/containers';
export {
  TIER_CM_TO_WORLD,
  buildParametricTiers,
  computeTierLayout,
  createHeartShape,
  getTierByTopIndex,
  sampleTierPerimeter,
  type ParametricTiersBuildResult,
  type PerimeterSample,
  type TierLayout,
  type TierMetric,
} from './geometry/tiers';
export {
  createInscriptionHandle,
  wrapInscriptionLines,
  type InscriptionCanvasContext2DLike,
  type InscriptionCanvasLike,
  type InscriptionHandle,
  type InscriptionHandleOptions,
} from './geometry/inscription';
export { buildPlinth, type PlinthBuildOptions } from './geometry/plinth';
export { extractGlbSlots, type GlbSlotExtraction } from './geometry/glbSlots';
export {
  bakeStaticSubtree,
  captureLocalTargetBoxes,
  type StaticBatchOptions,
  type StaticBatchResult,
} from './geometry/staticBatcher';

export {
  BASE_FRUSTUM_HALF,
  DEFAULT_MAX_BUFFER_PIXELS,
  LoadGeneration,
  MAX_DT_SECONDS,
  MIN_HORIZONTAL_RATIO,
  clampDeltaTime,
  classifySpecDiff,
  computeEffectivePixelRatio,
  computeGridFrustumHalf,
  computeOrthoFrustum,
  computeSpringPop,
  deepEqual,
  diffAttachments,
  easeInOutCubic,
  toSchemaDirtyLevel,
  withSnapshotState,
  type AttachmentDiff,
  type ReconcileDirtyLevel,
  type SpecDiffCapabilities,
} from './reconciler';

export {
  createEngineRegistries,
  type AnyStylePlugin,
  type EngineBuildContext,
  type EngineCategoryKit,
  type EngineContainerFactory,
  type EngineLayoutFactory,
  type EnginePartFactory,
  type EngineRegistries,
  type EngineTopperFactory,
} from './registries';

export {
  DEFAULT_CAMERA_DISTANCE,
  DEFAULT_PERSPECTIVE_FOV_DEG,
  createCameraRig,
  type CameraPresetPose,
  type CameraProjection,
  type CameraRig,
  type CameraRigOptions,
  type SetProjectionOptions,
} from './cameraRig';

export {
  createSignboardCanvasSurface,
  createTinyVerseEngine,
  disposeObjectTree,
  orientBillboardsToward,
  type AddonLifecycleHooks,
  type CameraControlsBridge,
  type EngineAddonHost,
  type EngineEventMap,
  type EngineStats,
  type EngineViewState,
  type MountSpecOptions,
  type MountedAttachmentRecord,
  type MountedSceneRecord,
  type RendererLike,
  type SignboardCanvasOptions,
  type TinyVerseEngine,
  type TinyVerseEngineOptions,
} from './TinyVerseEngine';
