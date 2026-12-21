import type {
  AttachmentSpec,
  ContainerSpec,
  KitPromptPack,
  MoodId,
  PaletteSpec,
  ParticleKind,
  PlinthSpec,
  TinySceneSpec,
  TopperSpec,
  WeatherId,
} from '@tinyverse/schema';

export type ProviderName = 'mock' | 'dashscope' | 'gemini' | 'openai';

export interface AiHints {
  kit?: string;
  title?: string;
  subtitle?: string;
  badge?: string;
  note?: string;
  date?: string;
  layout?: string;
  topperType?: string;
  style?: string;
  mood?: MoodId;
  weather?: WeatherId;
  windSpeedKmh?: number;
  city?: string;
  chromaKey?: string;
  promptPack?: KitPromptPack;
  userPrompt?: string;
}

export interface AiScenePlan {
  kit: string;
  style: string;
  title: string;
  subtitle: string;
  badge: string;
  note: string;
  date: string;
  layout?: string;
  container: ContainerSpec;
  topper?: TopperSpec;
  plinth?: PlinthSpec;
  palette: PaletteSpec;
  particles: ParticleKind[];
  mood: MoodId;
  weather?: WeatherId;
  windSpeedKmh?: number;
  city?: string;
  chromaKey: string;
  promptPack?: KitPromptPack;
  metadata?: Record<string, unknown>;
  warnings?: string[];
}

export interface PhotoRenderRequest {
  imageBuffer: Buffer;
  mimeType?: string;
  spec: TinySceneSpec;
  promptPack?: KitPromptPack;
  prompt?: string;
  negativePrompt?: string;
  size?: string;
}

export interface PhotoRenderResult {
  imageBuffer: Buffer;
  mimeType: string;
}

export interface AiProvider {
  readonly name: ProviderName | (string & {});
  analyzePhoto(photoBuffer: Buffer, hints?: AiHints): Promise<AiScenePlan>;
  analyzeInput?(input: { photoBuffer?: Buffer; prompt?: string; hints?: AiHints }): Promise<AiScenePlan>;
  generateSurfaceWrap(plan: AiScenePlan, photoBuffer?: Buffer): Promise<Buffer>;
  generateStickerSheet(plan: AiScenePlan, photoBuffer?: Buffer): Promise<Buffer>;
  generateTopperTexture?(plan: AiScenePlan, photoBuffer?: Buffer): Promise<Buffer>;
  renderPhotoPreview?(request: PhotoRenderRequest): Promise<PhotoRenderResult>;
}

export interface AiProviderRouter extends AiProvider {
  readonly primary: AiProvider;
  readonly providers: readonly AiProvider[];
  getFallbackChain(): AiProvider[];
}

export interface RouterOptions {
  fetchImpl?: typeof fetch;
}

export interface StickerCellOptions {
  keyHex: string;
  tLow?: number;
  tHigh?: number;
  strokePx?: number;
  strokeHex?: string;
  removeInteriorHoles?: boolean;
}

export interface StickerCellResult {
  rgba: Uint8ClampedArray;
  opaqueRatio: number;
  edgeTouchRatio: number;
}

export interface StickerSheetOptions extends Omit<StickerCellOptions, 'keyHex'> {
  keyHex?: string;
  cols?: number;
  rows?: number;
}

export interface StickerCellReport {
  col: number;
  row: number;
  opaqueRatio: number;
  edgeTouchRatio: number;
}

export interface StickerSheetResult {
  rgba: Uint8ClampedArray;
  cells: StickerCellReport[];
}

export interface StickerSheetBuildOptions extends StickerSheetOptions {
  size?: number;
  padRatio?: number;
}

export interface StickerSheetPngResult {
  png: Buffer;
  cells: StickerCellReport[];
  repacked: boolean;
}

export interface WrapBuildOptions {
  width?: number;
  height?: number;
  featherPx?: number;
  safeZone?: boolean;
  widthRatio?: number;
  heightRatio?: number;
  topRatio?: number;
}

export interface S3StorageConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
  region?: string;
  prefix?: string;
}

export interface StorageConfig {
  driver?: 'local' | 's3' | 'memory';
  localDir?: string;
  publicBaseUrl?: string;
  s3?: S3StorageConfig;
  fetchImpl?: typeof fetch;
}

export interface StorageAdapter {
  readonly mode: 'local' | 's3' | 'memory';
  putObject(keyPrefix: string, filename: string, buffer: Buffer, contentType: string): Promise<string>;
}

export interface RateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
  resetAtMs: number;
}

export interface SlidingWindowRateLimiter {
  check(key: string, nowMs?: number): RateLimitDecision;
  reset(key?: string): void;
}

export interface ModeAInput {
  id?: string;
  photoBuffer?: Buffer;
  mimeType?: string;
  prompt?: string;
  hints?: AiHints;
  provider?: AiProvider;
  env?: Record<string, string | undefined>;
  storage?: StorageAdapter;
  outputDir?: string;
  publicBaseUrl?: string;
  onPreviewSpec?: (spec: TinySceneSpec) => void;
  wrapSurfaceId?: string;
  topperSurfaceId?: string;
  generateTopperTexture?: boolean;
  defaultStickers?: string | null;
  defaultAttachments?: AttachmentSpec[];
  wrapOptions?: WrapBuildOptions;
  stickerOptions?: Partial<StickerSheetBuildOptions>;
}

export interface ModeAAssets {
  wrapUrl: string | null;
  stickerSheetUrl: string | null;
  topperUrl: string | null;
  specUrl: string | null;
}

export interface ModeAResult {
  id: string;
  providerUsed: string;
  previewSpec: TinySceneSpec;
  finalSpec: TinySceneSpec;
  assets: ModeAAssets;
  warnings: string[];
}

export interface ModeBInput {
  imageBuffer: Buffer;
  mimeType?: string;
  spec: TinySceneSpec;
  promptPack?: KitPromptPack;
  prompt?: string;
  negativePrompt?: string;
  size?: string;
  provider?: AiProvider;
  fallbackProviders?: AiProvider[];
  providers?: AiProvider[];
  includeMockFallback?: boolean;
  env?: Record<string, string | undefined>;
}

export interface ModeBResult {
  imageBuffer: Buffer;
  mimeType: string;
  providerUsed: string;
  warnings: string[];
}
