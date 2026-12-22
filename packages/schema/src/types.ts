export const CURRENT_SCHEMA_VERSION = '0.2' as const;
export const PLINTH_SIZE = 1.0 as const;
export const PLINTH_HEIGHT = 0.072 as const;
export const PLINTH_SAFE_HALF = 0.48 as const;
export const DEFAULT_INK = '#1F1A17';

export type SchemaVersion = typeof CURRENT_SCHEMA_VERSION;
export type MoodId = 'day' | 'sunset' | 'night';
export type WeatherId = 'clear' | 'cloudy' | 'rain' | 'snow';
export type BackendKind = 'webgpu' | 'webgl2';
export type DirtyLevel = 'L1' | 'L2' | 'L3';
export type PlinthStyle = 'grass_curb' | 'stone_tile';
export type BoxLidStyle = 'flat' | 'tuck_flap' | 'ribbon';
export type TierShape = 'round' | 'square' | 'heart';
export type CameraPresetId = 'hero_45' | 'front' | 'top' | 'back' | 'iso';
export type StudioLightPresetId = 'patisserie_warm' | 'minimal_bright' | 'editorial_moody';
export type InscriptionFontStyle = 'handwritten' | 'serif' | 'cute';

export type TopperType =
  | 'flat_lid'
  | 'dome_lid'
  | 'foil_seal'
  | 'cream_mountain'
  | 'rooftop_patio'
  | (string & {});

export type TopperAccessory = 'stopper' | 'chimney' | 'straw' | 'flag' | 'sprinkles';
export type ParticleKind = 'steam' | 'sakura' | 'leaves' | 'fireflies';

export interface FrustumContainerSpec {
  shape: 'frustum';
  topRadius: number;
  bottomRadius: number;
  height: number;
  translucent: boolean;
  liquidColor?: string;
}

export interface RoundedBoxContainerSpec {
  shape: 'rounded_box';
  width: number;
  depth: number;
  height: number;
  bevelRadius: number;
  lidStyle?: BoxLidStyle;
  windowFront?: boolean;
}

export interface TierSpec {
  radius: number;
  height: number;
  shape?: TierShape;
  color?: string;
  gradient?: boolean;
  secondaryColor?: string;
  roughness?: number;
  sheen?: number;
}

export interface ParametricTiersContainerSpec {
  shape: 'parametric_tiers';
  tiers: TierSpec[];
  boardColor?: string;
}

export interface CustomGlbContainerSpec {
  shape: 'custom_glb';
  uri: string;
  scale?: number;
  targetHeight?: number;
}

export type ContainerSpec =
  | FrustumContainerSpec
  | RoundedBoxContainerSpec
  | ParametricTiersContainerSpec
  | CustomGlbContainerSpec;

export interface SignboardSpec {
  title: string;
  subtitle: string;
  date: string;
  note: string;
  rating: 1 | 2 | 3 | 4 | 5;
  badge?: string;
}

export interface InscriptionSpec {
  text: string;
  placement: 'top' | 'side';
  color: string;
  fontStyle: InscriptionFontStyle;
  offsetX?: number;
  offsetY?: number;
  scale?: number;
  rotationDeg?: number;
}

export interface SurfaceDescriptor {
  surfaceId: string;
  shape: TierShape;
  centerY: number;
  radiusX: number;
  radiusZ: number;
  innerExcludeRadius?: number;
  innerExcludeShape?: TierShape;
}

export interface SurfaceMapsSpec {
  albedo?: string | null;
  normal?: string | null;
  roughness?: string | null;
  metalness?: string | null;
  mask?: string | null;
}

export interface SurfaceSpec {
  maps?: SurfaceMapsSpec;
  color?: string;
  textCanvas?: SignboardSpec;
  inscription?: InscriptionSpec;
  tiling?: [number, number];
}

export type AttachmentKind = 'cutout_25d' | 'procedural_3d' | 'glb_mesh';

export type AttachmentAnchor =
  | { mode: 'slot'; slotId: string }
  | { mode: 'surface'; surfaceId: string; uv: [number, number]; offsetY?: number };

export interface AttachmentSource {
  assetUri?: string;
  grid?: [number, number];
  cell?: [number, number];
  chromaKey?: string;
  partId?: string;
  color?: string;
  text?: string;
}

export interface AttachmentTransform {
  scale?: number;
  yawDeg?: number;
  pitchDeg?: number;
}

export type AttachmentStyle = 'extruded' | 'billboard';
export type AttachmentAction = 'none' | 'bounce' | 'slide' | 'wave';

export interface AttachmentBehavior {
  style?: AttachmentStyle;
  action?: AttachmentAction;
}

export interface AttachmentSpec {
  id: string;
  kind: AttachmentKind;
  anchor: AttachmentAnchor;
  source: AttachmentSource;
  transform?: AttachmentTransform;
  behavior?: AttachmentBehavior;
}

export interface TopperSpec {
  type: TopperType;
  color: string;
  accessories: TopperAccessory[];
  accessoryColor?: string;
  heightScale?: number;
}

export interface PlinthSpec {
  style: PlinthStyle;
  size: typeof PLINTH_SIZE;
  color?: string;
  curbColor?: string;
}

export interface PaletteSpec {
  primary: string;
  secondary: string;
  accent: string;
  awning: [string, string];
  ink: string;
}

export interface EnvironmentSpec {
  mood: MoodId;
  weather?: WeatherId;
  windSpeedKmh?: number;
  windLevel?: number;
  tempC?: number;
  city?: string;
  capturedAt?: string;
  particles?: ParticleKind[];
  studioLightPreset?: string;
}

export interface TinySceneSpec {
  schemaVersion: SchemaVersion;
  id: string;
  kit: string;
  style: 'toon' | 'studio' | (string & {});
  container: ContainerSpec;
  surfaces: Record<string, SurfaceSpec>;
  attachments: AttachmentSpec[];
  layout?: string;
  topper?: TopperSpec;
  plinth?: PlinthSpec;
  palette: PaletteSpec;
  environment: EnvironmentSpec;
  metadata?: Record<string, unknown>;
}

export interface SlotTransform {
  /** Normalized world coords relative to plinth center (Y = 0 at plinth top). */
  position: [number, number, number];
  yawDeg: number;
  /** When true, runtime adds container.height + y offset (e.g. lid/balcony). */
  relativeToContainerTop?: boolean;
}

export interface LayoutSlotGroup {
  mascots: Record<string, SlotTransform>;
  props: Record<string, SlotTransform>;
}

export interface KitPromptPack {
  /** System/instruction prompt for VLM spec extraction from user photo or text. */
  vlmSystemPrompt: string;
  /** Prompt template for seamless surface wrap / albedo generation. */
  wrapPromptTemplate: string;
  /** Prompt template for 3x2 cutout sticker sheet generation. */
  stickerSheetPromptTemplate: string;
  /** Optional prompt template for Mode B (3D-to-Photo) studio photorealistic rendering. */
  photoRenderPromptTemplate?: string;
  /** Optional negative prompt terms applied across image generation providers. */
  negativePrompt?: string;
  /** Optional style keywords describing this kit's visual aesthetic. */
  styleKeywords?: string[];
}

export interface StylePlugin<TContext = unknown, TState = unknown> {
  id: string;
  description?: string;
  preferredProjection?: 'orthographic' | 'perspective';
  cameraFovDeg?: number;
  configureRenderer?(renderer: unknown): void;
  setup?(context: TContext, spec: TinySceneSpec): TState;
  applyEnvironment?(state: TState, env: EnvironmentSpec, palette: PaletteSpec): void;
  update?(state: TState, dtSeconds: number, elapsedSeconds: number): void;
  dispose?(state: TState): void;
}

export interface AddonPlugin<TContext = unknown, TState = unknown> {
  id: string;
  description?: string;
  attach?(context: TContext): TState;
  onSpecChange?(state: TState, spec: TinySceneSpec, dirty: DirtyLevel): void;
  update?(state: TState, dtSeconds: number, elapsedSeconds: number): void;
  dispose?(state: TState): void;
}

export type ContainerFactory<TNode = unknown, TContext = unknown> = (
  spec: ContainerSpec,
  context: TContext,
) => TNode;

export type TopperFactory<TNode = unknown, TContext = unknown> = (
  spec: TopperSpec,
  container: ContainerSpec,
  context: TContext,
) => TNode;

export type LayoutFactory<TNode = unknown, TContext = unknown> = (
  sceneSpec: TinySceneSpec,
  context: TContext,
) => TNode;

export type PartFactory<TNode = unknown, TContext = unknown> = (
  attachment: AttachmentSpec,
  context: TContext,
) => TNode;

export interface CategoryKit<TNode = unknown, TContext = unknown> {
  id: string;
  name: string;
  description?: string;
  defaultStyle?: string;
  containers?: Record<string, ContainerFactory<TNode, TContext>>;
  toppers?: Record<string, TopperFactory<TNode, TContext>>;
  layouts?: Record<string, LayoutFactory<TNode, TContext>>;
  parts?: Record<string, PartFactory<TNode, TContext>>;
  slots?: Record<string, Record<string, SlotTransform>>;
  presets: TinySceneSpec[];
  prompts?: KitPromptPack;
}

// ---------------------------------------------------------------------------
// Legacy DrinkDiora v0.1 contract (lossless input type for migrateV01ToV02)
// ---------------------------------------------------------------------------

export type LegacyCategoryIdV01 =
  | 'coffee'
  | 'tea'
  | 'drink'
  | 'dessert'
  | 'candle'
  | 'food'
  | 'collectible';

export type LegacyLayoutIdV01 = 'annex_slide' | 'curved_stair_cream' | 'curved_stair_flat';

export type LegacyTopperTypeV01 =
  | 'flat_lid'
  | 'dome_lid'
  | 'foil_seal'
  | 'cream_mountain'
  | 'rooftop_patio';

export type LegacyMascotSlotIdV01 =
  | 'lid_edge'
  | 'slide_top'
  | 'balcony_upper'
  | 'balcony_left'
  | 'balcony_right'
  | 'patio_front'
  | 'door_front'
  | 'rear_peek';

export type LegacyPropSlotIdV01 =
  | 'corner_left'
  | 'corner_right'
  | 'corner_front_left'
  | 'corner_front_right'
  | 'rear_left'
  | 'rear_right'
  | 'lid_prop';

export type LegacyContainerSpecV01 =
  | {
      shape: 'frustum';
      topRadius: number;
      bottomRadius: number;
      height: number;
      translucent: boolean;
      liquidColor?: string;
    }
  | {
      shape: 'rounded_box';
      width: number;
      depth: number;
      height: number;
      bevelRadius: number;
    };

export interface LegacyAtlasSpecV01 {
  cupWrap: string | null;
  lidTop: string | null;
  stickerSheet: string | null;
  grid: [number, number];
  chromaKey?: string;
}

export interface LegacyMascotPlacementV01 {
  id: string;
  cell: [number, number];
  slot: LegacyMascotSlotIdV01;
  action: 'bounce' | 'slide' | 'wave';
  scale?: number;
}

export interface LegacyPropPlacementV01 {
  id: string;
  cell: [number, number];
  slot: LegacyPropSlotIdV01;
  style: 'extruded' | 'billboard';
  scale?: number;
  yawDeg?: number;
}

export interface LegacyLocationSpecV01 {
  city?: string;
  tempC?: number;
  windSpeedKmh?: number;
  windLevel?: number;
  capturedAt?: string;
}

export interface LegacyDioramaSpecV01 {
  schemaVersion: '0.1';
  id: string;
  category: LegacyCategoryIdV01;
  container: LegacyContainerSpecV01;
  topper: TopperSpec;
  layout: LegacyLayoutIdV01;
  plinth: PlinthSpec;
  palette: PaletteSpec;
  atlas: LegacyAtlasSpecV01;
  mascots: LegacyMascotPlacementV01[];
  props: LegacyPropPlacementV01[];
  signboard: SignboardSpec;
  particles: ParticleKind[];
  defaultMood: MoodId;
  weather?: WeatherId;
  location?: LegacyLocationSpecV01;
  rearEasterEgg: { type: 'takeout_window' | 'note_wall' | 'sticker'; text?: string };
}
