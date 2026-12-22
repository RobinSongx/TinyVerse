import type { MoodId } from '@tinyverse/schema';
import type { TinyVerseEngine } from '../TinyVerseEngine';
import { withSnapshotState } from './snapshot';

export interface ShowcaseFrameState {
  tSec: number;
  durationSec: number;
  progress: number;
  azimuthDeg: number;
  elevationDeg: number;
  azimuthRad: number;
  elevationRad: number;
  mood: MoodId;
  moodFrom: MoodId;
  moodTo: MoodId;
  moodT: number;
  triggerAttachments: boolean;
}

export type VideoAspectId = '3:4' | '9:16' | '1:1' | '16:9';

export type VideoDurationSec = 5 | 10 | 15;

export interface VideoPresetSpec {
  id: VideoAspectId;
  label: string;
  shortLabel: string;
  platforms: string;
  width: number;
  height: number;
  durationSec: number;
}

export const VIDEO_ASPECT_ORDER: VideoAspectId[] = ['3:4', '9:16', '1:1', '16:9'];

export const VIDEO_DURATION_OPTIONS: ReadonlyArray<{
  sec: VideoDurationSec;
  label: string;
  hint: string;
}> = [
  { sec: 5, label: '5s', hint: 'Fast' },
  { sec: 10, label: '10s', hint: 'Recommended' },
  { sec: 15, label: '15s', hint: 'Slow' },
];

export const VIDEO_PRESETS: Record<VideoAspectId, VideoPresetSpec> = {
  '3:4': {
    id: '3:4',
    label: '3:4 Portrait (1080×1440)',
    shortLabel: '3:4',
    platforms: 'Xiaohongshu · Instagram',
    width: 1080,
    height: 1440,
    durationSec: 10,
  },
  '9:16': {
    id: '9:16',
    label: '9:16 Vertical (1080×1920)',
    shortLabel: '9:16',
    platforms: 'TikTok · Reels · Shorts',
    width: 1080,
    height: 1920,
    durationSec: 10,
  },
  '1:1': {
    id: '1:1',
    label: '1:1 Square (1080×1080)',
    shortLabel: '1:1',
    platforms: 'Moments · Social Feed',
    width: 1080,
    height: 1080,
    durationSec: 10,
  },
  '16:9': {
    id: '16:9',
    label: '16:9 Landscape (1920×1080)',
    shortLabel: '16:9',
    platforms: 'YouTube · Bilibili',
    width: 1920,
    height: 1080,
    durationSec: 10,
  },
};

export interface VideoExportOptions {
  aspect?: VideoAspectId;
  width?: number;
  height?: number;
  fps?: number;
  durationSec?: number;
  onProgress?: (ratio: number) => void;
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Pure deterministic showcase choreography for social-video export:
 * - 0.00-0.08: calm hero opening hold (cover/thumbnail frame).
 * - 0.08-0.78: gentle 360-deg turntable showing front, sides, and rear detail.
 * - min(1.2s, 25% of duration): signals attachment interaction trigger.
 * - 0.64-0.94: smooth day -> sunset -> night finale holding night hero for closing beat.
 */
export function computeShowcaseFrameState(tSec: number, durationSec: number): ShowcaseFrameState {
  const safeDuration = Math.max(1e-6, Number.isFinite(durationSec) ? durationSec : 10);
  const clampedT = Math.max(0, Math.min(safeDuration, Number.isFinite(tSec) ? tSec : 0));
  const progress = clampedT / safeDuration;
  const spin = smoothstep01(0.08, 0.78, progress);
  const azimuthDeg = 45 + 360 * spin;
  const elevationDeg = 26 + Math.sin(progress * Math.PI * 2) * 2.0;
  const triggerSec = Math.min(1.2, safeDuration * 0.25);
  const triggerAttachments = clampedT >= triggerSec;

  let mood: MoodId;
  let moodFrom: MoodId;
  let moodTo: MoodId;
  let moodT: number;

  if (progress < 0.64) {
    mood = 'day';
    moodFrom = 'day';
    moodTo = 'day';
    moodT = 1;
  } else if (progress < 0.8) {
    mood = 'sunset';
    moodFrom = 'day';
    moodTo = 'sunset';
    moodT = (progress - 0.64) / 0.16;
  } else if (progress < 0.94) {
    mood = 'night';
    moodFrom = 'sunset';
    moodTo = 'night';
    moodT = (progress - 0.8) / 0.14;
  } else {
    mood = 'night';
    moodFrom = 'night';
    moodTo = 'night';
    moodT = 1;
  }

  return {
    tSec: clampedT,
    durationSec: safeDuration,
    progress,
    azimuthDeg,
    elevationDeg,
    azimuthRad: degToRad(azimuthDeg),
    elevationRad: degToRad(elevationDeg),
    mood,
    moodFrom,
    moodTo,
    moodT,
    triggerAttachments,
  };
}

/**
 * Encodes a deterministic sequence of canvas frames into an H.264 MP4 Blob using mediabunny.
 * Dynamically imports `mediabunny` so the video muxer stays code-split out of the core bundle.
 */
export async function exportCanvasToMp4(params: {
  canvas: HTMLCanvasElement;
  fps: number;
  totalFrames: number;
  renderFrame: (frameIndex: number) => void;
  onProgress?: (ratio: number) => void;
}): Promise<Blob> {
  if (typeof VideoEncoder === 'undefined') {
    throw new Error(
      'WebCodecs VideoEncoder is not available in this environment. Use a recent Chrome, Edge, or Safari 16.4+.',
    );
  }

  const { BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH } = await import(
    'mediabunny'
  );

  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat(),
    target,
  });

  const videoSource = new CanvasSource(params.canvas, {
    codec: 'avc',
    quality: QUALITY_HIGH,
  });
  output.addVideoTrack(videoSource, { frameRate: params.fps });

  await output.start();
  const frameDuration = 1 / params.fps;

  try {
    for (let i = 0; i < params.totalFrames; i++) {
      params.renderFrame(i);
      await videoSource.add(i * frameDuration, frameDuration);
      params.onProgress?.((i + 1) / params.totalFrames);
    }
    videoSource.close();
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => {});
    throw err;
  }

  if (!target.buffer) {
    throw new Error('MP4 export buffer is empty; please retry.');
  }
  return new Blob([target.buffer], { type: 'video/mp4' });
}

/**
 * Deterministically renders and muxes a 1080p MP4 showcase video (360-deg turntable and
 * day -> sunset -> night transition) using a dynamically imported `mediabunny` muxer.
 * Unconditionally restores the engine viewport and unpauses rendering in `finally`.
 */
export async function exportShowcaseVideo(
  engine: TinyVerseEngine,
  options: VideoExportOptions = {},
): Promise<Blob> {
  if (!engine.getBackend()) {
    throw new Error('TinyVerseEngine must be initialized before calling exportShowcaseVideo()');
  }
  const canvas = engine.getCanvas();
  if (!canvas) {
    throw new Error('TinyVerseEngine has no canvas available for exportShowcaseVideo()');
  }

  const preset = VIDEO_PRESETS[options.aspect ?? '3:4'];
  const width = options.width ?? preset.width;
  const height = options.height ?? preset.height;
  const fps = options.fps ?? 30;
  const durationSec = options.durationSec ?? preset.durationSec;

  if (!Number.isFinite(fps) || fps <= 0) {
    throw new Error(`Invalid fps value: ${fps}`);
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`Invalid durationSec value: ${durationSec}`);
  }

  const totalFrames = Math.max(1, Math.round(fps * durationSec));
  const dt = 1 / fps;

  return withSnapshotState(
    () => engine.captureViewState(),
    (saved) => {
      engine.restoreViewState(saved);
      try {
        engine.renderOnce();
      } catch {
        // Preserve the primary export error if GPU context was lost.
      }
    },
    async () => {
      engine.setRenderPaused(true);
      engine.setBackdropVisible(true);
      engine.setViewportSize(width, height, 1);
      engine.setCameraPose({ zoom: 1 });
      engine.setMood('day', true);
      let lastMood: MoodId = 'day';

      engine.runBeforeSnapshotHooks?.();
      try {
        return await exportCanvasToMp4({
          canvas,
          fps,
          totalFrames,
          onProgress: options.onProgress,
          renderFrame: (frameIndex) => {
            const tSec = totalFrames === 1 ? 0 : (frameIndex / (totalFrames - 1)) * durationSec;
            const frame = computeShowcaseFrameState(tSec, durationSec);
            if (frame.mood !== lastMood) {
              engine.setMood(frame.mood, false);
              lastMood = frame.mood;
            }
            engine.setCameraPose({
              azimuthRad: frame.azimuthRad,
              elevationRad: frame.elevationRad,
              zoom: 1,
            });
            engine.step(dt);
            engine.renderOnce();
          },
        });
      } finally {
        engine.runAfterSnapshotHooks?.();
      }
    },
  );
}
