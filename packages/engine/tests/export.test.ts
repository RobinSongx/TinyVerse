import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineViewState, TinyVerseEngine } from '@tinyverse/engine';
import type { MoodId, WeatherId } from '@tinyverse/schema';
import {
  VIDEO_ASPECT_ORDER,
  VIDEO_DURATION_OPTIONS,
  VIDEO_PRESETS,
  computeShowcaseFrameState,
  exportShowcaseVideo,
  renderMoodPack,
  renderSnapshot,
  withSnapshotState,
} from '@tinyverse/engine/export';

const mediabunnyMocks = vi.hoisted(() => {
  const start = vi.fn(async () => {});
  const finalize = vi.fn(async () => {});
  const cancel = vi.fn(async () => {});
  const addVideoTrack = vi.fn();
  const add = vi.fn(async (_timestamp: number, _duration: number) => {});
  const close = vi.fn();
  let lastBuffer: ArrayBuffer | null = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]).buffer;

  return {
    start,
    finalize,
    cancel,
    addVideoTrack,
    add,
    close,
    setBuffer(buf: ArrayBuffer | null) {
      lastBuffer = buf;
    },
    getBuffer() {
      return lastBuffer;
    },
    reset() {
      start.mockReset().mockResolvedValue(undefined);
      finalize.mockReset().mockResolvedValue(undefined);
      cancel.mockReset().mockResolvedValue(undefined);
      addVideoTrack.mockReset();
      add.mockReset().mockResolvedValue(undefined);
      close.mockReset();
      lastBuffer = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]).buffer;
    },
  };
});

vi.mock('mediabunny', () => ({
  QUALITY_HIGH: 'high',
  Mp4OutputFormat: class Mp4OutputFormat {},
  BufferTarget: class BufferTarget {
    get buffer() {
      return mediabunnyMocks.getBuffer();
    }
  },
  Output: class Output {
    addVideoTrack = mediabunnyMocks.addVideoTrack;
    start = mediabunnyMocks.start;
    finalize = mediabunnyMocks.finalize;
    cancel = mediabunnyMocks.cancel;
  },
  CanvasSource: class CanvasSource {
    add = mediabunnyMocks.add;
    close = mediabunnyMocks.close;
  },
}));

const ENGINE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeViewState(overrides: Partial<EngineViewState> = {}): EngineViewState {
  return {
    width: 800,
    height: 600,
    pixelRatio: 2,
    mood: 'sunset',
    weather: 'cloudy',
    windSpeedKmh: 12,
    backdropVisible: true,
    cameraAzimuthRad: Math.PI / 3,
    cameraElevationRad: 0.5,
    cameraZoom: 1.4,
    frustumHalf: 0.64,
    cameraTarget: [0.1, 0.27, -0.05],
    autoRotate: true,
    renderPaused: false,
    ...overrides,
  };
}

function createFakeEngine(options: {
  backend?: 'webgpu' | 'webgl2' | null;
  canvas?: HTMLCanvasElement | null;
  initialState?: EngineViewState;
  toBlobImpl?: (cb: BlobCallback, type?: string, quality?: number) => void;
} = {}) {
  let state = makeViewState(options.initialState);

  const canvas =
    options.canvas !== undefined
      ? options.canvas
      : ({
          toBlob: vi.fn((cb: BlobCallback, type?: string, quality?: number) => {
            if (options.toBlobImpl) {
              options.toBlobImpl(cb, type, quality);
              return;
            }
            cb(new Blob([`frame-${state.mood}-${state.width}x${state.height}`], { type: type ?? 'image/png' }));
          }),
        } as unknown as HTMLCanvasElement);

  const calls = {
    captureViewState: vi.fn(() => structuredClone(state)),
    restoreViewState: vi.fn((next: EngineViewState) => {
      state = structuredClone(next);
    }),
    setMood: vi.fn((mood: MoodId) => {
      state.mood = mood;
    }),
    setWeather: vi.fn((weather: WeatherId) => {
      state.weather = weather;
    }),
    setWindSpeed: vi.fn((kmh: number) => {
      state.windSpeedKmh = kmh;
    }),
    setBackdropVisible: vi.fn((visible: boolean) => {
      state.backdropVisible = visible;
    }),
    setViewportSize: vi.fn((width: number, height: number, pixelRatio?: number) => {
      state.width = width;
      state.height = height;
      if (pixelRatio !== undefined) state.pixelRatio = pixelRatio;
    }),
    setCameraPose: vi.fn((pose: { azimuthRad?: number; elevationRad?: number; zoom?: number }) => {
      if (pose.azimuthRad !== undefined) state.cameraAzimuthRad = pose.azimuthRad;
      if (pose.elevationRad !== undefined) state.cameraElevationRad = pose.elevationRad;
      if (pose.zoom !== undefined) state.cameraZoom = pose.zoom;
    }),
    setRenderPaused: vi.fn((next: boolean) => {
      state.renderPaused = next;
    }),
    step: vi.fn(),
    renderOnce: vi.fn(),
  };

  const engine = {
    getCanvas: () => canvas,
    getBackend: () => (options.backend === undefined ? 'webgpu' : options.backend),
    getMood: () => state.mood,
    getWeather: () => state.weather,
    getWindSpeed: () => state.windSpeedKmh,
    ...calls,
  } as unknown as TinyVerseEngine;

  return {
    engine,
    canvas,
    calls,
    getState: () => structuredClone(state),
    isPaused: () => state.renderPaused,
  };
}

function inspectMediabunnyImports(filePath: string): {
  staticImports: string[];
  dynamicImports: string[];
} {
  const text = fs.readFileSync(filePath, 'utf8');
  const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const staticImports: string[] = [];
  const dynamicImports: string[] = [];

  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier) &&
      node.moduleSpecifier.text === 'mediabunny'
    ) {
      staticImports.push(node.getText(sf));
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression) &&
      node.moduleReference.expression.text === 'mediabunny'
    ) {
      staticImports.push(node.getText(sf));
    } else if (
      ts.isCallExpression(node) &&
      node.arguments.length >= 1 &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      node.arguments[0].text === 'mediabunny'
    ) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        dynamicImports.push(node.getText(sf));
      } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        staticImports.push(node.getText(sf));
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return { staticImports, dynamicImports };
}

afterEach(() => {
  mediabunnyMocks.reset();
  vi.unstubAllGlobals();
});

describe('withSnapshotState', () => {
  it('captures state, returns resolved value, and restores state on success', async () => {
    const saved = { width: 800, mood: 'day' as MoodId };
    const order: string[] = [];
    const capture = vi.fn(() => {
      order.push('capture');
      return saved;
    });
    const restore = vi.fn((s: typeof saved) => {
      order.push(`restore:${s.width}:${s.mood}`);
    });

    const result = await withSnapshotState(capture, restore, async () => {
      order.push('fn');
      return 'snapshot-ok';
    });

    expect(result).toBe('snapshot-ok');
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledWith(saved);
    expect(order).toEqual(['capture', 'fn', 'restore:800:day']);
  });

  it('unconditionally restores captured state when fn throws synchronously', async () => {
    const saved = makeViewState();
    const restore = vi.fn();
    const boom = new Error('sync boom');

    await expect(
      withSnapshotState(
        () => saved,
        restore,
        () => {
          throw boom;
        },
      ),
    ).rejects.toBe(boom);

    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledWith(saved);
  });

  it('unconditionally restores captured state when fn rejects asynchronously', async () => {
    const saved = makeViewState();
    const restore = vi.fn();
    const boom = new Error('async boom');

    await expect(
      withSnapshotState(
        () => saved,
        restore,
        async () => {
          await Promise.resolve();
          throw boom;
        },
      ),
    ).rejects.toBe(boom);

    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledWith(saved);
  });
});

describe('renderSnapshot & renderMoodPack', () => {
  it('rejects when engine is uninitialized or has no canvas', async () => {
    const uninit = createFakeEngine({ backend: null });
    await expect(renderSnapshot(uninit.engine)).rejects.toThrow(/initialized/i);

    const noCanvas = createFakeEngine({ canvas: null });
    await expect(renderSnapshot(noCanvas.engine)).rejects.toThrow(/canvas/i);
  });

  it('renders with requested options and restores full view state', async () => {
    const initial = makeViewState();
    const fake = createFakeEngine({ initialState: initial });

    const blob = await renderSnapshot(fake.engine, {
      mood: 'night',
      weather: 'rain',
      transparent: true,
      width: 1024,
      height: 1280,
      azimuthDeg: 90,
      elevationDeg: 30,
      zoom: 1.15,
    });

    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/png');
    expect(fake.calls.setMood).toHaveBeenCalledWith('night', true);
    expect(fake.calls.setWeather).toHaveBeenCalledWith('rain', true);
    expect(fake.calls.setBackdropVisible).toHaveBeenCalledWith(false);
    expect(fake.calls.setViewportSize).toHaveBeenCalledWith(1024, 1280, 1);
    expect(fake.calls.setCameraPose).toHaveBeenCalledWith({
      azimuthRad: Math.PI / 2,
      elevationRad: Math.PI / 6,
      zoom: 1.15,
    });
    expect(fake.calls.renderOnce).toHaveBeenCalledTimes(2);
    expect(fake.calls.restoreViewState).toHaveBeenCalledTimes(1);
    expect(fake.getState()).toEqual(initial);
  });

  it('restores view state even when canvas.toBlob returns null and does not mask error if restore render throws', async () => {
    const initial = makeViewState();
    const fake = createFakeEngine({
      initialState: initial,
      toBlobImpl: (cb) => cb(null),
    });
    fake.calls.renderOnce
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error('context lost on restore');
      });

    await expect(renderSnapshot(fake.engine, { mood: 'night', transparent: true })).rejects.toThrow(
      /toBlob returned null/i,
    );
    expect(fake.calls.restoreViewState).toHaveBeenCalledTimes(1);
    expect(fake.getState()).toEqual(initial);
  });

  it('renders a deterministic 3-mood pack (day, sunset, night) and restores once', async () => {
    const initial = makeViewState({ mood: 'sunset', weather: 'snow' });
    const fake = createFakeEngine({ initialState: initial });

    const pack = await renderMoodPack(fake.engine, { width: 512, height: 512, transparent: true });

    expect(Object.keys(pack)).toEqual(['day', 'sunset', 'night']);
    expect(pack.day).toBeInstanceOf(Blob);
    expect(pack.sunset).toBeInstanceOf(Blob);
    expect(pack.night).toBeInstanceOf(Blob);
    expect(fake.calls.setMood.mock.calls).toEqual([
      ['day', true],
      ['sunset', true],
      ['night', true],
    ]);
    expect(fake.calls.restoreViewState).toHaveBeenCalledTimes(1);
    expect(fake.getState()).toEqual(initial);
  });

  it('restores state if a mood fails mid-pack', async () => {
    const initial = makeViewState();
    let count = 0;
    const fake = createFakeEngine({
      initialState: initial,
      toBlobImpl: (cb, type) => {
        count += 1;
        if (count === 2) {
          cb(null);
          return;
        }
        cb(new Blob(['ok'], { type: type ?? 'image/png' }));
      },
    });

    await expect(renderMoodPack(fake.engine)).rejects.toThrow(/toBlob returned null/i);
    expect(fake.calls.restoreViewState).toHaveBeenCalledTimes(1);
    expect(fake.getState()).toEqual(initial);
  });

  it('pauses live RAF during renderSnapshot and restores prior renderPaused state (running and paused)', async () => {
    const runningPausedSamples: boolean[] = [];
    const runningFake = createFakeEngine({
      initialState: makeViewState({ renderPaused: false }),
      toBlobImpl: (cb, type) => {
        runningPausedSamples.push(runningFake.isPaused());
        cb(new Blob(['snap'], { type: type ?? 'image/png' }));
      },
    });
    await renderSnapshot(runningFake.engine, { mood: 'day' });
    expect(runningPausedSamples).toEqual([true]);
    expect(runningFake.isPaused()).toBe(false);

    const pausedSamples: boolean[] = [];
    const pausedFake = createFakeEngine({
      initialState: makeViewState({ renderPaused: true }),
      toBlobImpl: (cb, type) => {
        pausedSamples.push(pausedFake.isPaused());
        cb(new Blob(['snap'], { type: type ?? 'image/png' }));
      },
    });
    await renderSnapshot(pausedFake.engine, { mood: 'night' });
    expect(pausedSamples).toEqual([true]);
    expect(pausedFake.isPaused()).toBe(true);
  });

  it('pauses live RAF across all 3 moods in renderMoodPack and restores prior renderPaused even on failure', async () => {
    const samples: boolean[] = [];
    const runningFake = createFakeEngine({
      initialState: makeViewState({ renderPaused: false }),
      toBlobImpl: (cb, type) => {
        samples.push(runningFake.isPaused());
        cb(new Blob(['snap'], { type: type ?? 'image/png' }));
      },
    });
    await renderMoodPack(runningFake.engine);
    expect(samples).toEqual([true, true, true]);
    expect(runningFake.isPaused()).toBe(false);

    let count = 0;
    const pausedSamples: boolean[] = [];
    const pausedFake = createFakeEngine({
      initialState: makeViewState({ renderPaused: true }),
      toBlobImpl: (cb, type) => {
        count += 1;
        pausedSamples.push(pausedFake.isPaused());
        if (count === 2) {
          cb(null);
          return;
        }
        cb(new Blob(['snap'], { type: type ?? 'image/png' }));
      },
    });
    await expect(renderMoodPack(pausedFake.engine)).rejects.toThrow(/toBlob returned null/i);
    expect(pausedSamples).toEqual([true, true]);
    expect(pausedFake.isPaused()).toBe(true);
  });
});

describe('computeShowcaseFrameState & video presets', () => {
  it('defines canonical 3:4, 9:16, 1:1, 16:9 presets and 5s/10s/15s durations', () => {
    expect(VIDEO_ASPECT_ORDER).toEqual(['3:4', '9:16', '1:1', '16:9']);
    expect(VIDEO_PRESETS['3:4']).toMatchObject({ width: 1080, height: 1440 });
    expect(VIDEO_PRESETS['9:16']).toMatchObject({ width: 1080, height: 1920 });
    expect(VIDEO_PRESETS['1:1']).toMatchObject({ width: 1080, height: 1080 });
    expect(VIDEO_PRESETS['16:9']).toMatchObject({ width: 1920, height: 1080 });
    expect(VIDEO_DURATION_OPTIONS.map((d) => d.sec)).toEqual([5, 10, 15]);
  });

  it('is deterministic across all aspect presets (3:4, 9:16, 1:1, 16:9) x durations (5s/10s/15s)', () => {
    for (const aspect of VIDEO_ASPECT_ORDER) {
      const preset = VIDEO_PRESETS[aspect];
      expect(preset.width).toBeGreaterThan(0);
      expect(preset.height).toBeGreaterThan(0);

      for (const { sec } of VIDEO_DURATION_OPTIONS) {
        const samples = [0, sec * 0.05, sec * 0.25, sec * 0.5, sec * 0.72, sec * 0.86, sec];
        const firstPass = samples.map((t) => computeShowcaseFrameState(t, sec));
        const secondPass = samples.map((t) => computeShowcaseFrameState(t, sec));
        expect(firstPass).toEqual(secondPass);

        expect(firstPass[0].progress).toBe(0);
        expect(firstPass[0].azimuthDeg).toBe(45);
        expect(firstPass[0].mood).toBe('day');
        expect(firstPass[0].moodFrom).toBe('day');
        expect(firstPass[0].triggerAttachments).toBe(false);

        const last = firstPass[firstPass.length - 1];
        expect(last.progress).toBe(1);
        expect(last.azimuthDeg).toBeCloseTo(405, 6);
        expect(last.mood).toBe('night');
        expect(last.moodFrom).toBe('night');
        expect(last.moodTo).toBe('night');
        expect(last.moodT).toBe(1);
        expect(last.triggerAttachments).toBe(true);

        // Verify monotonic progress and smooth sunset -> night transition
        for (let i = 1; i < firstPass.length; i++) {
          expect(firstPass[i].progress).toBeGreaterThanOrEqual(firstPass[i - 1].progress);
          expect(firstPass[i].azimuthDeg).toBeGreaterThanOrEqual(firstPass[i - 1].azimuthDeg);
        }
        expect(computeShowcaseFrameState(sec * 0.72, sec)).toMatchObject({
          mood: 'sunset',
          moodFrom: 'day',
          moodTo: 'sunset',
        });
        expect(computeShowcaseFrameState(sec * 0.86, sec)).toMatchObject({
          mood: 'night',
          moodFrom: 'sunset',
          moodTo: 'night',
        });
      }
    }
  });

  it('clamps out-of-range timestamps safely', () => {
    const under = computeShowcaseFrameState(-2, 10);
    const start = computeShowcaseFrameState(0, 10);
    const over = computeShowcaseFrameState(99, 10);
    const end = computeShowcaseFrameState(10, 10);
    expect(under).toEqual(start);
    expect(over).toEqual(end);
  });
});

describe('exportShowcaseVideo', () => {
  it('throws and restores state when WebCodecs VideoEncoder is unavailable', async () => {
    vi.stubGlobal('VideoEncoder', undefined);
    const initial = makeViewState();
    const fake = createFakeEngine({ initialState: initial });

    await expect(
      exportShowcaseVideo(fake.engine, { aspect: '16:9', durationSec: 5, fps: 2 }),
    ).rejects.toThrow(/VideoEncoder/i);

    expect(fake.calls.restoreViewState).toHaveBeenCalledTimes(1);
    expect(fake.calls.setRenderPaused).toHaveBeenCalledWith(true);
    expect(fake.isPaused()).toBe(false);
    expect(fake.getState()).toEqual(initial);
  });

  it('renders deterministic frames via dynamic mediabunny import and restores state', async () => {
    vi.stubGlobal('VideoEncoder', class FakeVideoEncoder {});
    const initial = makeViewState({ mood: 'sunset', backdropVisible: false });
    const fake = createFakeEngine({ initialState: initial });
    const progress: number[] = [];

    const blob = await exportShowcaseVideo(fake.engine, {
      aspect: '9:16',
      durationSec: 1,
      fps: 5,
      onProgress: (r) => progress.push(r),
    });

    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('video/mp4');
    expect(fake.calls.setViewportSize).toHaveBeenCalledWith(1080, 1920, 1);
    expect(fake.calls.setBackdropVisible).toHaveBeenCalledWith(true);
    expect(fake.calls.setRenderPaused).toHaveBeenNthCalledWith(1, true);
    expect(fake.isPaused()).toBe(false);
    expect(fake.calls.step).toHaveBeenCalledTimes(5);
    expect(fake.calls.step).toHaveBeenCalledWith(0.2);
    expect(mediabunnyMocks.addVideoTrack).toHaveBeenCalledTimes(1);
    expect(mediabunnyMocks.start).toHaveBeenCalledTimes(1);
    expect(mediabunnyMocks.add).toHaveBeenCalledTimes(5);
    expect(mediabunnyMocks.close).toHaveBeenCalledTimes(1);
    expect(mediabunnyMocks.finalize).toHaveBeenCalledTimes(1);
    expect(progress).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
    expect(fake.calls.restoreViewState).toHaveBeenCalledTimes(1);
    expect(fake.getState()).toEqual(initial);
  });

  it('preserves renderPaused=true when engine was already paused before exportShowcaseVideo', async () => {
    vi.stubGlobal('VideoEncoder', class FakeVideoEncoder {});
    const initial = makeViewState({ renderPaused: true });
    const fake = createFakeEngine({ initialState: initial });

    await exportShowcaseVideo(fake.engine, { aspect: '3:4', durationSec: 1, fps: 2 });
    expect(fake.isPaused()).toBe(true);
    expect(fake.getState()).toEqual(initial);

    vi.stubGlobal('VideoEncoder', undefined);
    await expect(
      exportShowcaseVideo(fake.engine, { aspect: '3:4', durationSec: 1, fps: 2 }),
    ).rejects.toThrow(/VideoEncoder/i);
    expect(fake.isPaused()).toBe(true);
    expect(fake.getState()).toEqual(initial);
  });

  it('cancels output and restores state when encoding throws mid-export', async () => {
    vi.stubGlobal('VideoEncoder', class FakeVideoEncoder {});
    const initial = makeViewState();
    const fake = createFakeEngine({ initialState: initial });
    mediabunnyMocks.add
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('encoder failed'));

    await expect(
      exportShowcaseVideo(fake.engine, { aspect: '1:1', durationSec: 1, fps: 4 }),
    ).rejects.toThrow('encoder failed');

    expect(mediabunnyMocks.cancel).toHaveBeenCalledTimes(1);
    expect(fake.calls.restoreViewState).toHaveBeenCalledTimes(1);
    expect(fake.isPaused()).toBe(false);
    expect(fake.getState()).toEqual(initial);
  });
});

describe('mediabunny code-splitting guard', () => {
  it('ensures engine/src/index.ts has zero static mediabunny imports and video.ts uses dynamic import', () => {
    const indexCheck = inspectMediabunnyImports(path.join(ENGINE_ROOT, 'src/index.ts'));
    expect(indexCheck.staticImports).toEqual([]);
    expect(indexCheck.dynamicImports).toEqual([]);

    const exportIndexCheck = inspectMediabunnyImports(path.join(ENGINE_ROOT, 'src/export/index.ts'));
    expect(exportIndexCheck.staticImports).toEqual([]);

    const snapshotCheck = inspectMediabunnyImports(path.join(ENGINE_ROOT, 'src/export/snapshot.ts'));
    expect(snapshotCheck.staticImports).toEqual([]);

    const videoCheck = inspectMediabunnyImports(path.join(ENGINE_ROOT, 'src/export/video.ts'));
    expect(videoCheck.staticImports).toEqual([]);
    expect(videoCheck.dynamicImports.length).toBeGreaterThanOrEqual(1);
  });
});
