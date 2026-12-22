import type { MoodId, WeatherId } from '@tinyverse/schema';
import type { TinyVerseEngine } from '../TinyVerseEngine';
import { withSnapshotState } from '../reconciler';

export { withSnapshotState };

export interface SnapshotOptions {
  mood?: MoodId;
  weather?: WeatherId;
  transparent?: boolean;
  width?: number;
  height?: number;
  azimuthDeg?: number;
  elevationDeg?: number;
  zoom?: number;
  pixelRatio?: number;
  mimeType?: 'image/png' | 'image/webp' | 'image/jpeg';
  quality?: number;
}

export interface MoodPackOptions extends Omit<SnapshotOptions, 'mood'> {
  moods?: readonly MoodId[];
}

const DEFAULT_MOOD_PACK: readonly MoodId[] = ['day', 'sunset', 'night'];

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function assertExportableEngine(engine: TinyVerseEngine, methodName: string): HTMLCanvasElement {
  if (!engine.getBackend()) {
    throw new Error(`TinyVerseEngine must be initialized before calling ${methodName}()`);
  }
  const canvas = engine.getCanvas();
  if (!canvas) {
    throw new Error(`TinyVerseEngine has no canvas available for ${methodName}()`);
  }
  return canvas;
}

function captureCanvasBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to export snapshot: canvas.toBlob returned null'));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality,
    );
  });
}

function applySnapshotSetup(
  engine: TinyVerseEngine,
  options: Omit<SnapshotOptions, 'mimeType' | 'quality'>,
): void {
  const {
    mood,
    weather,
    transparent = false,
    width = 1024,
    height = 1024,
    azimuthDeg = 45,
    elevationDeg = 26,
    zoom = 1,
    pixelRatio = 1,
  } = options;

  if (mood !== undefined) {
    engine.setMood(mood, true);
  }
  if (weather !== undefined) {
    engine.setWeather(weather, true);
  }
  engine.setBackdropVisible(!transparent);
  engine.setViewportSize(width, height, pixelRatio);
  engine.setCameraPose({
    azimuthRad: degToRad(azimuthDeg),
    elevationRad: degToRad(elevationDeg),
    zoom,
  });
}

function restoreEngineAfterSnapshot(
  engine: TinyVerseEngine,
  saved: ReturnType<TinyVerseEngine['captureViewState']>,
): void {
  engine.restoreViewState(saved);
  try {
    engine.renderOnce();
  } catch {
    // Do not mask the primary snapshot error (e.g., lost GPU context).
  }
}

/**
 * Deterministically renders a single snapshot image Blob without mutating live viewport state.
 * Restores the captured EngineViewState unconditionally in `finally`.
 */
export async function renderSnapshot(
  engine: TinyVerseEngine,
  options: SnapshotOptions = {},
): Promise<Blob> {
  const canvas = assertExportableEngine(engine, 'renderSnapshot');
  const mimeType = options.mimeType ?? 'image/png';

  return withSnapshotState(
    () => engine.captureViewState(),
    (saved) => restoreEngineAfterSnapshot(engine, saved),
    async () => {
      engine.setRenderPaused(true);
      applySnapshotSetup(engine, options);
      engine.runBeforeSnapshotHooks?.();
      try {
        engine.renderOnce();
        return await captureCanvasBlob(canvas, mimeType, options.quality);
      } finally {
        engine.runAfterSnapshotHooks?.();
      }
    },
  );
}

/**
 * Renders a deterministic mood pack (defaults to `day`, `sunset`, `night`) in a single
 * capture/restore cycle so the viewport is restored exactly once even on failure.
 */
export async function renderMoodPack(
  engine: TinyVerseEngine,
  options?: Omit<MoodPackOptions, 'moods'>,
): Promise<Record<MoodId, Blob>>;
export async function renderMoodPack<M extends MoodId>(
  engine: TinyVerseEngine,
  options: Omit<MoodPackOptions, 'moods'> & { moods: readonly M[] },
): Promise<Record<M, Blob>>;
export async function renderMoodPack(
  engine: TinyVerseEngine,
  options: MoodPackOptions = {},
): Promise<Partial<Record<MoodId, Blob>>> {
  const canvas = assertExportableEngine(engine, 'renderMoodPack');
  const moods = options.moods ?? DEFAULT_MOOD_PACK;
  const mimeType = options.mimeType ?? 'image/png';

  return withSnapshotState(
    () => engine.captureViewState(),
    (saved) => restoreEngineAfterSnapshot(engine, saved),
    async () => {
      engine.setRenderPaused(true);
      applySnapshotSetup(engine, options);
      engine.runBeforeSnapshotHooks?.();
      try {
        const pack: Partial<Record<MoodId, Blob>> = {};
        for (const mood of moods) {
          engine.setMood(mood, true);
          engine.renderOnce();
          pack[mood] = await captureCanvasBlob(canvas, mimeType, options.quality);
        }
        return pack;
      } finally {
        engine.runAfterSnapshotHooks?.();
      }
    },
  );
}
