import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  PLINTH_SIZE,
  type AttachmentSpec,
  type StylePlugin,
  type TinySceneSpec,
} from '@tinyverse/schema';
import {
  createBillboardCutoutRig,
  createExtrudedCutoutMesh,
  extractCellRgba,
  extractOpaqueBounds,
  getCellUvRect,
  loadAtlasTexture,
  traceAlphaContour,
  type CutoutCanvasLike,
} from '@tinyverse/engine/cutout';
import { createAssetResolver } from '../src/assets/resolver';
import {
  MOOD_PRESETS,
  WEATHER_PRESETS,
  combineAtmosphere,
  computeSunState,
  createBackdropMesh,
  createCloudSystem,
  createInteriorWindowMaterial,
  createParticleSystem,
  createSunSystem,
  createToonStyle,
  createWeatherParticles,
  fetchWeatherForCoords,
  kmhToBeaufort,
  lerpMoodValues,
  lerpWeatherValues,
  mapWmoCodeToWeather,
} from '@tinyverse/engine/styles/toon';
import { createStudioStyle } from '@tinyverse/engine/styles/studio';
import {
  createSharedOutlineMaterial,
  createSharedSceneUniforms,
} from '../src/materials/index';

function makeCircleRgba(size = 64, radius = 20): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(size * size * 4);
  const cx = (size - 1) * 0.5;
  const cy = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (Math.hypot(x - cx, y - cy) <= radius) {
        const idx = (y * size + x) * 4;
        buf[idx] = 240;
        buf[idx + 1] = 160;
        buf[idx + 2] = 120;
        buf[idx + 3] = 255;
      }
    }
  }
  return buf;
}

function makeSceneSpec(): TinySceneSpec {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'style-test',
    kit: 'drink-kit',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.24,
      bottomRadius: 0.175,
      height: 0.43,
      translucent: false,
    },
    surfaces: {},
    attachments: [],
    layout: 'annex_slide',
    topper: { type: 'flat_lid', color: '#FAF5EC', accessories: [] },
    plinth: { style: 'grass_curb', size: PLINTH_SIZE },
    palette: {
      primary: '#EFE7DB',
      secondary: '#C6A27E',
      accent: '#4DA3D9',
      awning: ['#FFFFFF', '#4DA3D9'],
      ink: '#1F1A17',
    },
    environment: {
      mood: 'day',
      weather: 'clear',
      windSpeedKmh: 12,
      particles: ['steam', 'sakura'],
    },
  };
}

function makeCutoutCtx() {
  const uniforms = createSharedSceneUniforms();
  return {
    uniforms,
    outlineMat: createSharedOutlineMaterial('#1F1A17', uniforms),
  };
}

function makeMockCanvasFactory(pixelData?: Uint8ClampedArray, throwOnRead = false) {
  const calls: Array<{
    width: number;
    height: number;
    drawCalls: Array<unknown[]>;
  }> = [];

  const createCanvas = (width: number, height: number): CutoutCanvasLike => {
    const rec = { width, height, drawCalls: [] as Array<unknown[]> };
    calls.push(rec);
    return {
      width,
      height,
      getContext(type: '2d') {
        if (type !== '2d') return null;
        return {
          clearRect() {},
          drawImage(...args: unknown[]) {
            rec.drawCalls.push(args);
          },
          getImageData(_x: number, _y: number, w: number, h: number) {
            if (throwOnRead) {
              throw new Error('tainted canvas');
            }
            const data = pixelData ?? new Uint8ClampedArray(w * h * 4);
            return { data, width: w, height: h };
          },
        };
      },
    };
  };

  return { createCanvas, calls };
}

function computeBox(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(obj);
}

describe('@tinyverse/engine/cutout', () => {
  it('maps grid cells to OpenGL UV rects', () => {
    const topLeft = getCellUvRect([0, 0], [3, 2]);
    expect(topLeft.u0).toBeCloseTo(0, 6);
    expect(topLeft.u1).toBeCloseTo(1 / 3, 6);
    expect(topLeft.v0).toBeCloseTo(0.5, 6);
    expect(topLeft.v1).toBeCloseTo(1, 6);

    const bottomRight = getCellUvRect([2, 1], [3, 2]);
    expect(bottomRight.u0).toBeCloseTo(2 / 3, 6);
    expect(bottomRight.u1).toBeCloseTo(1, 6);
    expect(bottomRight.v0).toBeCloseTo(0, 6);
    expect(bottomRight.v1).toBeCloseTo(0.5, 6);
  });

  it('loadAtlasTexture isolates per-caller wrapS/wrapT/anisotropy without mutating cached textures', async () => {
    const { createCanvas } = makeMockCanvasFactory();
    const resolver = createAssetResolver({
      createCanvas,
      loadImage: async () => ({ naturalWidth: 64, naturalHeight: 64 }),
    });

    const uri = 'kit://drink/sheet.png';
    const baseTex = await loadAtlasTexture(uri, resolver);
    expect(baseTex).not.toBeNull();
    const defaultWrapS = baseTex!.wrapS;
    const defaultWrapT = baseTex!.wrapT;
    const defaultAnisotropy = baseTex!.anisotropy;

    const repeatTex = await loadAtlasTexture(uri, resolver, {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.MirroredRepeatWrapping,
      anisotropy: 8,
    });
    expect(repeatTex).not.toBeNull();
    expect(repeatTex).not.toBe(baseTex);
    expect(repeatTex!.source).toBe(baseTex!.source);
    expect(repeatTex!.wrapS).toBe(THREE.RepeatWrapping);
    expect(repeatTex!.wrapT).toBe(THREE.MirroredRepeatWrapping);
    expect(repeatTex!.anisotropy).toBe(8);

    // Base cached texture remains completely untouched.
    expect(baseTex!.wrapS).toBe(defaultWrapS);
    expect(baseTex!.wrapT).toBe(defaultWrapT);
    expect(baseTex!.anisotropy).toBe(defaultAnisotropy);

    // A third caller with different options does not overwrite either earlier caller.
    const clampTex = await loadAtlasTexture(uri, resolver, {
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.RepeatWrapping,
      anisotropy: 2,
    });
    expect(clampTex).not.toBeNull();
    expect(clampTex).not.toBe(repeatTex);
    expect(clampTex!.source).toBe(baseTex!.source);
    expect(clampTex!.wrapS).toBe(THREE.ClampToEdgeWrapping);
    expect(clampTex!.wrapT).toBe(THREE.RepeatWrapping);
    expect(clampTex!.anisotropy).toBe(2);
    expect(repeatTex!.wrapS).toBe(THREE.RepeatWrapping);
    expect(repeatTex!.wrapT).toBe(THREE.MirroredRepeatWrapping);
    expect(repeatTex!.anisotropy).toBe(8);

    // Disposing a cloned view must not dispose the shared cached texture.
    let baseDisposed = false;
    let repeatDisposed = false;
    baseTex!.addEventListener('dispose', () => {
      baseDisposed = true;
    });
    repeatTex!.addEventListener('dispose', () => {
      repeatDisposed = true;
    });
    repeatTex!.dispose();
    clampTex!.dispose();
    expect(repeatDisposed).toBe(true);
    expect(baseDisposed).toBe(false);

    // Releasing via resolver maintains accurate ref counting.
    resolver.releaseTexture(uri);
    resolver.releaseTexture(uri);
    expect(resolver.getStats().activeRefs).toBe(1);
    resolver.releaseTexture(uri);
    expect(resolver.getStats().activeRefs).toBe(0);

    resolver.disposeAll();
    expect(baseDisposed).toBe(true);
  });

  it('extractCellRgba normalizes non-canvas images before cropping and warns on tainted canvas', () => {
    const sampleData = makeCircleRgba(32, 10);
    const { createCanvas, calls } = makeMockCanvasFactory(sampleData);
    const fakeImage = { naturalWidth: 192, naturalHeight: 128 };

    const cell = extractCellRgba(fakeImage, [1, 0], [3, 2], 32, undefined, createCanvas);
    expect(cell).not.toBeNull();
    expect(cell!.width).toBe(32);
    expect(cell!.height).toBe(32);
    // First canvas normalizes the full image (WebKit indexed-PNG safety); second crops cell [1,0].
    expect(calls.length).toBe(2);
    expect(calls[0].width).toBe(192);
    expect(calls[0].height).toBe(128);
    expect(calls[1].width).toBe(32);
    expect(calls[1].height).toBe(32);
    expect(calls[1].drawCalls[0]?.slice(1)).toEqual([64, 0, 64, 64, 0, 0, 32, 32]);

    const warn = vi.fn();
    const tainted = makeMockCanvasFactory(undefined, true);
    const failed = extractCellRgba(fakeImage, [0, 0], [3, 2], 32, warn, tainted.createCanvas);
    expect(failed).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/tainted|CORS/i);
  });

  it('traceAlphaContour extracts a simplified closed polygon from a 64x64 circle sprite', () => {
    const circle = makeCircleRgba(64, 20);
    const pts = traceAlphaContour(circle, 64, 64, { dilatePx: 1, tolerance: 1.5 });
    expect(pts.length).toBeGreaterThanOrEqual(6);
    expect(pts.length).toBeLessThanOrEqual(48);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(1);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(1);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
    expect(minX).toBeGreaterThan(0.1);
    expect(maxX).toBeLessThan(0.9);
    expect(minY).toBeGreaterThan(0.1);
    expect(maxY).toBeLessThan(0.9);
  });

  it('traceAlphaContour gracefully falls back to a unit quad on transparent or invalid cells', () => {
    const empty = new Uint8ClampedArray(64 * 64 * 4);
    const expectedQuad = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    expect(traceAlphaContour(empty, 64, 64)).toEqual(expectedQuad);
    expect(traceAlphaContour(new Uint8ClampedArray(0), 0, 0)).toEqual(expectedQuad);
    expect(traceAlphaContour(new Uint8ClampedArray(16), 8, 8)).toEqual(expectedQuad);
  });

  it('extractOpaqueBounds finds tight bottom/top Y bounds and rejects invalid dimensions', () => {
    const w = 10;
    const h = 20;
    const buf = new Uint8ClampedArray(w * h * 4);
    for (let y = 4; y <= 15; y++) {
      for (let x = 2; x <= 7; x++) {
        buf[(y * w + x) * 4 + 3] = 255;
      }
    }
    const b = extractOpaqueBounds(buf, w, h, 100);
    expect(b).not.toBeNull();
    expect(b!.minY).toBeCloseTo(0.2, 5);
    expect(b!.maxY).toBeCloseTo(0.8, 5);
    expect(extractOpaqueBounds(new Uint8ClampedArray(0), Number.NaN, 10)).toBeNull();
  });

  it('createExtrudedCutoutMesh produces valid extruded & fallback groups with non-zero bounding boxes', () => {
    const ctx = makeCutoutCtx();
    const tex = new THREE.DataTexture(new Uint8Array([255, 180, 120, 255]), 1, 1);
    const circle = { data: makeCircleRgba(64, 20), width: 64, height: 64 };
    const attachment: AttachmentSpec = {
      id: 'prop-1',
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: 'corner_left' },
      source: { grid: [3, 2], cell: [1, 0] },
      transform: { scale: 1.0, yawDeg: 45 },
      behavior: { style: 'extruded', action: 'none' },
    };

    const extruded = createExtrudedCutoutMesh({
      attachment,
      position: new THREE.Vector3(-0.25, 0, 0.1),
      texture: tex,
      cellRgba: circle,
      ctx,
    });
    const exBox = computeBox(extruded);
    const exSize = exBox.getSize(new THREE.Vector3());
    expect(exBox.isEmpty()).toBe(false);
    expect(exSize.x).toBeGreaterThan(0.01);
    expect(exSize.y).toBeGreaterThan(0.05);
    expect(exSize.z).toBeGreaterThan(0.01);

    let foundExtrude = false;
    extruded.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry instanceof THREE.ExtrudeGeometry) {
        foundExtrude = true;
      }
    });
    expect(foundExtrude).toBe(true);

    // Fallback with transparent cell -> billboard plane, still non-zero Box3
    const transparentCell = { data: new Uint8ClampedArray(32 * 32 * 4), width: 32, height: 32 };
    const billboardFallback = createExtrudedCutoutMesh({
      attachment,
      position: new THREE.Vector3(0, 0, 0),
      texture: tex,
      cellRgba: transparentCell,
      ctx,
    });
    const fbSize = computeBox(billboardFallback).getSize(new THREE.Vector3());
    expect(fbSize.x).toBeGreaterThan(0.01);
    expect(fbSize.y).toBeGreaterThan(0.05);

    // Fallback with null texture -> still returns valid group with non-zero Box3
    const noTexGroup = createExtrudedCutoutMesh({
      attachment,
      position: new THREE.Vector3(0.2, 0, 0),
      texture: null,
      cellRgba: null,
      ctx,
    });
    const ntSize = computeBox(noTexGroup).getSize(new THREE.Vector3());
    expect(ntSize.x).toBeGreaterThan(0.01);
    expect(ntSize.y).toBeGreaterThan(0.05);
    expect(ntSize.z).toBeGreaterThan(0.01);
  });

  it('createBillboardCutoutRig produces grounded sprite and fallback silhouette rigs with non-zero bounding boxes', () => {
    const ctx = makeCutoutCtx();
    const tex = new THREE.DataTexture(new Uint8Array([100, 180, 255, 255]), 1, 1);
    const circle = { data: makeCircleRgba(64, 20), width: 64, height: 64 };
    const attachment: AttachmentSpec = {
      id: 'mascot-1',
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: 'door_front' },
      source: { grid: [3, 2], cell: [0, 0] },
      transform: { scale: 1.1 },
      behavior: { style: 'billboard', action: 'bounce' },
    };

    const rig = createBillboardCutoutRig({
      attachment,
      position: new THREE.Vector3(0.1, 0, 0.2),
      texture: tex,
      cellRgba: circle,
      ctx,
    });
    expect(rig.id).toBe('mascot-1');
    expect(rig.action).toBe('bounce');
    expect(rig.root.position.toArray()).toEqual([0.1, 0, 0.2]);
    const rigSize = computeBox(rig.root).getSize(new THREE.Vector3());
    expect(rigSize.x).toBeGreaterThan(0.01);
    expect(rigSize.y).toBeGreaterThan(0.05);

    const fallbackRig = createBillboardCutoutRig({
      attachment,
      position: new THREE.Vector3(0, 0, 0),
      texture: null,
      ctx,
      accentHex: '#4DA3D9',
    });
    const fbSize = computeBox(fallbackRig.root).getSize(new THREE.Vector3());
    expect(fbSize.x).toBeGreaterThan(0.01);
    expect(fbSize.y).toBeGreaterThan(0.05);
    expect(fbSize.z).toBeGreaterThan(0.01);
  });
});

describe('@tinyverse/engine/styles/toon & @tinyverse/engine/styles/studio', () => {
  it('interpolates day -> sunset -> night and clear -> rain -> snow smoothly with clamping', () => {
    expect(lerpMoodValues(MOOD_PRESETS.day, MOOD_PRESETS.night, -2)).toEqual(MOOD_PRESETS.day);
    expect(lerpMoodValues(MOOD_PRESETS.day, MOOD_PRESETS.night, Number.NaN)).toEqual(MOOD_PRESETS.day);
    expect(lerpMoodValues(MOOD_PRESETS.day, MOOD_PRESETS.night, 2)).toEqual(MOOD_PRESETS.night);

    const dayToSunset = lerpMoodValues(MOOD_PRESETS.day, MOOD_PRESETS.sunset, 0.5);
    const sunsetToNight = lerpMoodValues(MOOD_PRESETS.sunset, MOOD_PRESETS.night, 0.5);
    expect(dayToSunset.windowEmissive).toBeGreaterThan(MOOD_PRESETS.day.windowEmissive);
    expect(dayToSunset.windowEmissive).toBeLessThan(MOOD_PRESETS.sunset.windowEmissive);
    expect(sunsetToNight.windowEmissive).toBeGreaterThan(MOOD_PRESETS.sunset.windowEmissive);
    expect(sunsetToNight.windowEmissive).toBeLessThan(MOOD_PRESETS.night.windowEmissive);
    expect(sunsetToNight.fireflyOpacity).toBeGreaterThan(MOOD_PRESETS.sunset.fireflyOpacity);
    expect(sunsetToNight.fireflyOpacity).toBeLessThan(MOOD_PRESETS.night.fireflyOpacity);

    expect(lerpWeatherValues(WEATHER_PRESETS.clear, WEATHER_PRESETS.snow, -1)).toEqual(WEATHER_PRESETS.clear);
    expect(lerpWeatherValues(WEATHER_PRESETS.clear, WEATHER_PRESETS.snow, 4)).toEqual(WEATHER_PRESETS.snow);

    const clearToRain = lerpWeatherValues(WEATHER_PRESETS.clear, WEATHER_PRESETS.rain, 0.5);
    const rainToSnow = lerpWeatherValues(WEATHER_PRESETS.rain, WEATHER_PRESETS.snow, 0.5);
    expect(clearToRain.rainOpacity).toBeGreaterThan(0);
    expect(clearToRain.rainOpacity).toBeLessThan(WEATHER_PRESETS.rain.rainOpacity);
    expect(rainToSnow.snowAmount).toBeGreaterThan(0);
    expect(rainToSnow.snowAmount).toBeLessThan(WEATHER_PRESETS.snow.snowAmount);

    const rainyNight = combineAtmosphere(MOOD_PRESETS.night, WEATHER_PRESETS.rain);
    expect(rainyNight.windowEmissive).toBeGreaterThan(MOOD_PRESETS.night.windowEmissive);
    expect(rainyNight.fireflyOpacity).toBeLessThan(MOOD_PRESETS.night.fireflyOpacity);

    const clearDaySun = computeSunState(MOOD_PRESETS.day, WEATHER_PRESETS.clear, 'day');
    const clearNightSun = computeSunState(MOOD_PRESETS.night, WEATHER_PRESETS.clear, 'night');
    const rainyDaySun = computeSunState(MOOD_PRESETS.day, WEATHER_PRESETS.rain, 'day');
    expect(clearDaySun.opacity).toBeGreaterThan(0.9);
    expect(clearNightSun.opacity).toBe(0);
    expect(rainyDaySun.opacity).toBe(0);
  });

  it('maps wind km/h to the full Beaufort scale 0..12 with monotonic strength', () => {
    expect(kmhToBeaufort(-5).level).toBe(0);
    expect(kmhToBeaufort(Number.NaN).level).toBe(0);
    const samples = [0, 3, 8, 16.4, 24, 34, 42, 55, 68, 82, 95, 110, 130];
    let prevStrength = -1;
    samples.forEach((kmh, expectedLevel) => {
      const b = kmhToBeaufort(kmh);
      expect(b.level).toBe(expectedLevel);
      expect(b.label.length).toBeGreaterThan(0);
      expect(b.strength).toBeGreaterThan(prevStrength);
      prevStrength = b.strength;
    });
    expect(kmhToBeaufort(250).level).toBe(12);
  });

  it('maps WMO weather codes and fetches weather using 0.1-deg rounded coordinates', async () => {
    expect(mapWmoCodeToWeather(0)).toBe('clear');
    expect(mapWmoCodeToWeather(3)).toBe('cloudy');
    expect(mapWmoCodeToWeather(61)).toBe('rain');
    expect(mapWmoCodeToWeather(75)).toBe('snow');
    expect(mapWmoCodeToWeather(999)).toBe('cloudy');

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      expect(s).toContain('latitude=31.2');
      expect(s).toContain('longitude=121.5');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          current: { temperature_2m: 9.4, weather_code: 61, wind_speed_10m: 16.4 },
        }),
      } as Response;
    });

    const detected = await fetchWeatherForCoords(
      31.2304,
      121.4737,
      mockFetch as unknown as typeof fetch,
    );
    expect(detected.weather).toBe('rain');
    expect(detected.windLevel).toBe(3);
    expect(detected.roundedLat).toBe(31.2);
    expect(detected.roundedLon).toBe(121.5);

    const failFetch = vi.fn(async () => ({ ok: false, status: 503 }) as Response);
    await expect(
      fetchWeatherForCoords(31.2, 121.5, failFetch as unknown as typeof fetch),
    ).rejects.toThrow(/503/);
  });

  it('creates sun, clouds, backdrop, interiorWindow, and particle groups without exposing TSL types', () => {
    const uniforms = createSharedSceneUniforms();
    const sun = createSunSystem(uniforms);
    const outlines: THREE.Object3D[] = [];
    sun.group.traverse((obj) => {
      if (obj.userData.isOutline && obj.parent) {
        outlines.push(obj);
        expect(obj.renderOrder).toBeLessThan(obj.parent.renderOrder);
      }
    });
    expect(outlines.length).toBe(9);
    sun.step(1.2, new THREE.Vector3(3, 3, 3));
    sun.dispose();

    const clouds = createCloudSystem(uniforms);
    clouds.setAppearance(0.95, 1.1, '#E6EEF2');
    clouds.step(0.5, 0.8);
    clouds.dispose();

    const backdrop = createBackdropMesh();
    backdrop.setColors('#232946', '#161B33');
    backdrop.dispose();

    const winMat = createInteriorWindowMaterial(uniforms, '#FFCF70');
    expect(winMat).toBeInstanceOf(THREE.Material);
    winMat.dispose();

    const pGroup = createParticleSystem(['steam', 'sakura'], 0.43);
    expect(pGroup.name).toBe('particles');
    expect(pGroup.children.length).toBe(3); // steam + sakura + fireflies
    for (const child of pGroup.children) {
      expect(child).toBeInstanceOf(THREE.InstancedMesh);
      expect(child.frustumCulled).toBe(false);
    }

    const wGroup = createWeatherParticles();
    expect(wGroup.name).toBe('weather_particles');
    expect(wGroup.children.length).toBe(2);
  });

  it('createToonStyle satisfies StylePlugin lifecycle and updates uniforms deterministically', () => {
    const plugin: StylePlugin<any, any> = createToonStyle();
    expect(plugin.id).toBe('toon');

    const scene = new THREE.Scene();
    const spec = makeSceneSpec();
    const toon = createToonStyle();
    const state = toon.setup!({ scene, originY: 0.43 }, spec);
    expect(state.root.parent).toBe(scene);
    expect(state.uniforms.getSnowAmount()).toBe(0);

    toon.applyEnvironment!(
      state,
      { mood: 'night', weather: 'snow', windSpeedKmh: 45 },
      spec.palette,
    );
    expect(state.uniforms.getSnowAmount()).toBeCloseTo(WEATHER_PRESETS.snow.snowAmount, 5);
    expect(state.uniforms.getWindowEmissive()).toBeGreaterThan(MOOD_PRESETS.day.windowEmissive);
    expect(state.windStrength).toBeCloseTo(kmhToBeaufort(45).strength, 5);
    expect(state.sun?.group.visible).toBe(false);

    toon.update!(state, 0.016, 2.5);
    expect(state.particleUniforms.getTime()).toBeCloseTo(2.5, 5);

    toon.dispose!(state);
    expect(state.root.parent).toBeNull();
  });

  it('createStudioStyle satisfies StylePlugin contract without exposing three/tsl', () => {
    const plugin: StylePlugin<any, any> = createStudioStyle();
    expect(plugin.id).toBe('studio');

    const studio = createStudioStyle();
    const spec = { ...makeSceneSpec(), style: 'studio' as const };
    const state = studio.setup!({}, spec);
    expect(state.disposed).toBe(false);
    expect(state.mood).toBe('day');

    studio.applyEnvironment!(
      state,
      { mood: 'sunset', weather: 'cloudy', studioLightPreset: 'softbox_warm' },
      spec.palette,
    );
    expect(state.mood).toBe('sunset');
    expect(state.weather).toBe('cloudy');
    expect(state.preset).toBe('softbox_warm');

    studio.update!(state, 0.016, 1.25);
    expect(state.elapsedSeconds).toBeCloseTo(1.25, 5);

    studio.dispose!(state);
    expect(state.disposed).toBe(true);
  });
});
