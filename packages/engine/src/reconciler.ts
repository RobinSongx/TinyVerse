import type {
  AttachmentSpec,
  ContainerSpec,
  DirtyLevel,
  SurfaceSpec,
  TinySceneSpec,
} from '@tinyverse/schema';

export type ReconcileDirtyLevel =
  | 'none'
  | 'L1_UNIFORM'
  | 'L2_ATTACHMENTS'
  | 'L3_STRUCTURAL';

export const MAX_DT_SECONDS = 0.05;
export const BASE_FRUSTUM_HALF = 0.64;
export const MIN_HORIZONTAL_RATIO = 1.12;
export const DEFAULT_MAX_BUFFER_PIXELS = 2_800_000;

export interface SpecDiffCapabilities {
  liveTierPbr?: boolean;
  liveInscription?: boolean;
}

export interface AttachmentDiff {
  added: AttachmentSpec[];
  removed: AttachmentSpec[];
  updated: Array<{ prev: AttachmentSpec; next: AttachmentSpec }>;
  unchanged: AttachmentSpec[];
}

export function toSchemaDirtyLevel(level: ReconcileDirtyLevel): DirtyLevel | null {
  switch (level) {
    case 'L1_UNIFORM':
      return 'L1';
    case 'L2_ATTACHMENTS':
      return 'L2';
    case 'L3_STRUCTURAL':
      return 'L3';
    default:
      return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;

  const keysA = Object.keys(a).filter((k) => a[k] !== undefined);
  const keysB = Object.keys(b).filter((k) => b[k] !== undefined);
  if (keysA.length !== keysB.length) return false;

  for (const key of keysA) {
    if (!(key in b) || b[key] === undefined) return false;
    if (!deepEqual(a[key], b[key])) return false;
  }
  return true;
}

function stripL1SurfaceFields(
  surface: SurfaceSpec | undefined,
  capabilities: SpecDiffCapabilities,
): Partial<SurfaceSpec> {
  if (!surface) return {};
  if (capabilities.liveInscription) {
    const { textCanvas: _ignoredText, inscription: _ignoredInscription, ...rest } = surface;
    return rest;
  }
  const { textCanvas: _ignoredText, ...rest } = surface;
  return rest;
}

function classifyContainerDiff(
  prev: ContainerSpec,
  next: ContainerSpec,
  capabilities: SpecDiffCapabilities,
): 'none' | 'L1_UNIFORM' | 'L3_STRUCTURAL' {
  if (deepEqual(prev, next)) return 'none';
  if (prev.shape !== 'parametric_tiers' || next.shape !== 'parametric_tiers') {
    return 'L3_STRUCTURAL';
  }
  if (prev.boardColor !== next.boardColor || prev.tiers.length !== next.tiers.length) {
    return 'L3_STRUCTURAL';
  }
  for (let i = 0; i < prev.tiers.length; i++) {
    const a = prev.tiers[i];
    const b = next.tiers[i];
    if (
      a.radius !== b.radius ||
      a.height !== b.height ||
      (a.shape ?? 'round') !== (b.shape ?? 'round')
    ) {
      return 'L3_STRUCTURAL';
    }
    if (
      !capabilities.liveTierPbr &&
      (a.gradient !== b.gradient ||
        a.secondaryColor !== b.secondaryColor ||
        a.roughness !== b.roughness ||
        a.sheen !== b.sheen)
    ) {
      return 'L3_STRUCTURAL';
    }
  }
  return 'L1_UNIFORM';
}

/**
 * Classifies the minimal GPU reconciliation channel required to transition from `prev` to `next`.
 * - `'none'`: no render-relevant differences
 * - `'L1_UNIFORM'`: palette, environment, `surfaces.*.textCanvas`, solid `parametric_tiers` color
 *   edits, plus `parametric_tiers` PBR/gradient and `surfaces.*.inscription` when enabled via
 *   `capabilities` (zero rebuild)
 * - `'L2_ATTACHMENTS'`: keyed attachment additions/removals/transforms only (zero static re-batch)
 * - `'L3_STRUCTURAL'`: kit, style, structural container, layout, topper, plinth, or surface map/color/tiling change
 */
export function classifySpecDiff(
  prev: TinySceneSpec | null,
  next: TinySceneSpec,
  capabilities: SpecDiffCapabilities = {},
): ReconcileDirtyLevel {
  if (!prev) return 'L3_STRUCTURAL';

  const containerDiff = classifyContainerDiff(prev.container, next.container, capabilities);
  if (
    prev.schemaVersion !== next.schemaVersion ||
    prev.id !== next.id ||
    prev.kit !== next.kit ||
    prev.style !== next.style ||
    containerDiff === 'L3_STRUCTURAL' ||
    !deepEqual(prev.layout, next.layout) ||
    !deepEqual(prev.topper, next.topper) ||
    !deepEqual(prev.plinth, next.plinth)
  ) {
    return 'L3_STRUCTURAL';
  }

  let hasL1SurfaceChange = false;
  const surfaceKeys = new Set([
    ...Object.keys(prev.surfaces ?? {}),
    ...Object.keys(next.surfaces ?? {}),
  ]);
  for (const key of surfaceKeys) {
    const prevSurf = prev.surfaces?.[key];
    const nextSurf = next.surfaces?.[key];
    if (
      !deepEqual(
        stripL1SurfaceFields(prevSurf, capabilities),
        stripL1SurfaceFields(nextSurf, capabilities),
      )
    ) {
      return 'L3_STRUCTURAL';
    }
    if (
      !deepEqual(prevSurf?.textCanvas, nextSurf?.textCanvas) ||
      (capabilities.liveInscription &&
        !deepEqual(prevSurf?.inscription, nextSurf?.inscription))
    ) {
      hasL1SurfaceChange = true;
    }
  }

  if (!deepEqual(prev.attachments, next.attachments)) {
    return 'L2_ATTACHMENTS';
  }

  if (
    containerDiff === 'L1_UNIFORM' ||
    hasL1SurfaceChange ||
    !deepEqual(prev.palette, next.palette) ||
    !deepEqual(prev.environment, next.environment)
  ) {
    return 'L1_UNIFORM';
  }

  return 'none';
}

export function diffAttachments(
  prev: AttachmentSpec[],
  next: AttachmentSpec[],
): AttachmentDiff {
  const prevById = new Map<string, AttachmentSpec>();
  for (const item of prev) prevById.set(item.id, item);

  const nextById = new Map<string, AttachmentSpec>();
  for (const item of next) nextById.set(item.id, item);

  const added: AttachmentSpec[] = [];
  const removed: AttachmentSpec[] = [];
  const updated: Array<{ prev: AttachmentSpec; next: AttachmentSpec }> = [];
  const unchanged: AttachmentSpec[] = [];

  for (const prevItem of prev) {
    if (!nextById.has(prevItem.id)) {
      removed.push(prevItem);
    }
  }

  for (const nextItem of next) {
    const prevItem = prevById.get(nextItem.id);
    if (!prevItem) {
      added.push(nextItem);
    } else if (deepEqual(prevItem, nextItem)) {
      unchanged.push(nextItem);
    } else {
      updated.push({ prev: prevItem, next: nextItem });
    }
  }

  return { added, removed, updated, unchanged };
}

export function clampDeltaTime(dtSeconds: number): number {
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return 0;
  return Math.min(MAX_DT_SECONDS, dtSeconds);
}

/** Monotonic cancellation token preventing stale async loads or post-dispose mounts. */
export class LoadGeneration {
  private version = 0;
  private disposed = false;

  next(): number {
    this.version += 1;
    return this.version;
  }

  isCurrent(token: number): boolean {
    return !this.disposed && token === this.version;
  }

  dispose(): void {
    this.disposed = true;
    this.version += 1;
  }

  isDisposed(): boolean {
    return this.disposed;
  }
}

export function computeOrthoFrustum(
  frustumHalf: number,
  width: number,
  height: number,
): { left: number; right: number; top: number; bottom: number } {
  const aspect = Math.max(0.25, height > 0 ? width / height : 1);
  // Smoothly blend portrait horizontal safety margin from closeup (1.12) to street grid (1.44)
  // so zooming in/out on portrait screens never experiences a mid-flight scale snap.
  const t = Math.max(0, Math.min(1, (frustumHalf - BASE_FRUSTUM_HALF) / (BASE_FRUSTUM_HALF * 1.4)));
  const smooth = t * t * (3 - 2 * t);
  const minHoriz = MIN_HORIZONTAL_RATIO + (1.44 - MIN_HORIZONTAL_RATIO) * smooth;
  const minHalfWidth = frustumHalf * minHoriz;
  const halfH = aspect < minHoriz ? minHalfWidth / aspect : frustumHalf;
  const halfW = halfH * aspect;
  return { left: -halfW, right: halfW, top: halfH, bottom: -halfH };
}

export function easeInOutCubic(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export function computeGridFrustumHalf(baseHalf: number, cols: number): number {
  return baseHalf * Math.max(1, cols * 0.94);
}

/**
 * Caps device pixel ratio to keep backing buffer pixel count bounded on large external Retina displays
 * while preserving full crispness on phones and compact windows.
 */
export function computeEffectivePixelRatio(
  width: number,
  height: number,
  devicePixelRatio: number,
  pixelRatioCap: number,
  maxBufferPixels = DEFAULT_MAX_BUFFER_PIXELS,
): number {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const raw = Math.max(
    1,
    Math.min(pixelRatioCap, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1),
  );
  const maxByArea = Math.sqrt(Math.max(1, maxBufferPixels) / (safeW * safeH));
  if (raw <= maxByArea) return raw;
  const capped = Math.max(0.1, maxByArea);
  return Math.floor(capped * 1e6) / 1e6;
}

/**
 * Deterministic spring pop-in curve for diorama unboxing / street entrance animations.
 */
export function computeSpringPop(progress01: number): { scale: number; offsetY: number } {
  if (progress01 <= 0) return { scale: 0.01, offsetY: 0.12 };
  if (progress01 >= 1) return { scale: 1, offsetY: 0 };
  const t = Math.max(0, Math.min(1, progress01));
  const damped = Math.exp(-t * 6.4) * Math.cos(t * Math.PI * 2.1);
  const scale = Math.max(0.01, 1 - damped * 0.88);
  const offsetY = Math.pow(1 - t, 3) * 0.12;
  return { scale, offsetY };
}

export async function withSnapshotState<TState, TResult>(
  capture: () => TState,
  restore: (state: TState) => void,
  fn: () => Promise<TResult>,
): Promise<TResult> {
  const saved = capture();
  try {
    return await fn();
  } finally {
    restore(saved);
  }
}
