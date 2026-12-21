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
  createInvertedHullOutlineMaterial,
  createManagedMaterial,
  createSharedOutlineMaterial,
  createSharedSceneUniforms,
  createVertexColoredToonMaterial,
  type ManagedMaterialKind,
  type ManagedMaterialOptions,
  type OutlineMaterialMeta,
  type SharedSceneUniformsHandle,
  type ToonMaterialMeta,
} from './materials/index';

export { computeSmoothNormals } from './geometry/smoothNormals';
export { attachOutline } from './geometry/outline';
export {
  buildContainer,
  type ContainerMetrics,
  type GeometryBuildContext,
  type ResolvedSurfaceMaps,
} from './geometry/containers';
export { extractGlbSlots, type GlbSlotExtraction } from './geometry/glbSlots';
export {
  bakeStaticSubtree,
  captureLocalTargetBoxes,
  type StaticBatchOptions,
  type StaticBatchResult,
} from './geometry/staticBatcher';
