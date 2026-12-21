import * as THREE from 'three/webgpu';
import type { MoodId, WeatherId } from '@tinyverse/schema';
import type { MoodValues } from './moods';

export interface WeatherValues {
  lightMultiplier: number;
  bgTint: string;
  bgBlend: number;
  windowEmissiveBoost: number;
  snowAmount: number;
  sunOpacity: number;
  cloudOpacity: number;
  cloudScale: number;
  cloudTint: string;
  rainOpacity: number;
  snowParticleOpacity: number;
  fireflyMultiplier: number;
}

export const WEATHER_ORDER: WeatherId[] = ['clear', 'cloudy', 'rain', 'snow'];

export const WEATHER_PRESETS: Record<WeatherId, WeatherValues> = {
  clear: {
    lightMultiplier: 1.0,
    bgTint: '#FFFFFF',
    bgBlend: 0.0,
    windowEmissiveBoost: 0.0,
    snowAmount: 0.0,
    sunOpacity: 1.0,
    cloudOpacity: 0.85,
    cloudScale: 0.72,
    cloudTint: '#FFFDF9',
    rainOpacity: 0.0,
    snowParticleOpacity: 0.0,
    fireflyMultiplier: 1.0,
  },
  cloudy: {
    lightMultiplier: 0.88,
    bgTint: '#B9CBD6',
    bgBlend: 0.36,
    windowEmissiveBoost: 0.24,
    snowAmount: 0.0,
    sunOpacity: 0.0,
    cloudOpacity: 0.96,
    cloudScale: 1.12,
    cloudTint: '#E6EEF2',
    rainOpacity: 0.0,
    snowParticleOpacity: 0.0,
    fireflyMultiplier: 0.8,
  },
  rain: {
    lightMultiplier: 0.74,
    bgTint: '#728B9F',
    bgBlend: 0.56,
    windowEmissiveBoost: 0.72,
    snowAmount: 0.0,
    sunOpacity: 0.0,
    cloudOpacity: 0.98,
    cloudScale: 1.24,
    cloudTint: '#94A6B5',
    rainOpacity: 0.84,
    snowParticleOpacity: 0.0,
    fireflyMultiplier: 0.12,
  },
  snow: {
    lightMultiplier: 0.94,
    bgTint: '#DCE9F2',
    bgBlend: 0.44,
    windowEmissiveBoost: 0.48,
    snowAmount: 0.92,
    sunOpacity: 0.0,
    cloudOpacity: 0.94,
    cloudScale: 1.08,
    cloudTint: '#F4F8FB',
    rainOpacity: 0.0,
    snowParticleOpacity: 0.96,
    fireflyMultiplier: 0.65,
  },
};

const _cA = new THREE.Color();
const _cB = new THREE.Color();

function lerpHex(a: string, b: string, t: number): string {
  _cA.set(a);
  _cB.set(b);
  _cA.lerp(_cB, t);
  return `#${_cA.getHexString().toUpperCase()}`;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpWeatherValues(a: WeatherValues, b: WeatherValues, tRaw: number): WeatherValues {
  const t = Math.min(1, Math.max(0, Number.isFinite(tRaw) ? tRaw : 0));
  if (t <= 0) return { ...a };
  if (t >= 1) return { ...b };
  return {
    lightMultiplier: lerp(a.lightMultiplier, b.lightMultiplier, t),
    bgTint: lerpHex(a.bgTint, b.bgTint, t),
    bgBlend: lerp(a.bgBlend, b.bgBlend, t),
    windowEmissiveBoost: lerp(a.windowEmissiveBoost, b.windowEmissiveBoost, t),
    snowAmount: lerp(a.snowAmount, b.snowAmount, t),
    sunOpacity: lerp(a.sunOpacity, b.sunOpacity, t),
    cloudOpacity: lerp(a.cloudOpacity, b.cloudOpacity, t),
    cloudScale: lerp(a.cloudScale, b.cloudScale, t),
    cloudTint: lerpHex(a.cloudTint, b.cloudTint, t),
    rainOpacity: lerp(a.rainOpacity, b.rainOpacity, t),
    snowParticleOpacity: lerp(a.snowParticleOpacity, b.snowParticleOpacity, t),
    fireflyMultiplier: lerp(a.fireflyMultiplier, b.fireflyMultiplier, t),
  };
}

/** Orthogonally combines time-of-day mood (3) with weather preset (4) into 12 atmospheres. */
export function combineAtmosphere(mood: MoodValues, weather: WeatherValues): MoodValues {
  return {
    lightColor: mood.lightColor,
    lightIntensity: mood.lightIntensity * weather.lightMultiplier,
    shadowTint: mood.shadowTint,
    windowEmissive: mood.windowEmissive + weather.windowEmissiveBoost,
    bgTop: weather.bgBlend > 0 ? lerpHex(mood.bgTop, weather.bgTint, weather.bgBlend) : mood.bgTop,
    bgBottom:
      weather.bgBlend > 0 ? lerpHex(mood.bgBottom, weather.bgTint, weather.bgBlend) : mood.bgBottom,
    fireflyOpacity: mood.fireflyOpacity * weather.fireflyMultiplier,
    sunOpacity: mood.sunOpacity * weather.sunOpacity,
    sunYOffset: mood.sunYOffset,
    sunColor: mood.sunColor,
  };
}

export interface SunState {
  opacity: number;
  yOffset: number;
  color: string;
}

/** Computes blended sun visibility, elevation drop, and warm tint from mood + weather. */
export function computeSunState(
  mood: MoodValues,
  weather: WeatherValues,
  _moodId?: MoodId,
): SunState {
  return {
    opacity: Math.max(0, Math.min(1, mood.sunOpacity * weather.sunOpacity)),
    yOffset: mood.sunYOffset,
    color: mood.sunColor,
  };
}

export interface BeaufortInfo {
  level: number;
  label: string;
  /** Normalized shader wind multiplier (0 = calm, 1.0 = level 6 strong breeze, 2.7 = hurricane). */
  strength: number;
}

const BEAUFORT_TABLE: Array<{ maxKmh: number; level: number; label: string; strength: number }> = [
  { maxKmh: 1, level: 0, label: 'Calm', strength: 0.0 },
  { maxKmh: 5.5, level: 1, label: 'Light air', strength: 0.12 },
  { maxKmh: 11.5, level: 2, label: 'Light breeze', strength: 0.25 },
  { maxKmh: 19.5, level: 3, label: 'Gentle breeze', strength: 0.42 },
  { maxKmh: 28.5, level: 4, label: 'Moderate breeze', strength: 0.6 },
  { maxKmh: 38.5, level: 5, label: 'Fresh breeze', strength: 0.8 },
  { maxKmh: 49.5, level: 6, label: 'Strong breeze', strength: 1.0 },
  { maxKmh: 61.5, level: 7, label: 'Near gale', strength: 1.25 },
  { maxKmh: 74.5, level: 8, label: 'Gale', strength: 1.5 },
  { maxKmh: 88.5, level: 9, label: 'Strong gale', strength: 1.8 },
  { maxKmh: 102.5, level: 10, label: 'Storm', strength: 2.1 },
  { maxKmh: 117.5, level: 11, label: 'Violent storm', strength: 2.4 },
];

/** Maps 10m wind speed (km/h) onto the full WMO Beaufort scale `0..12`. */
export function kmhToBeaufort(kmh: number): BeaufortInfo {
  const safe = Number.isFinite(kmh) ? Math.max(0, kmh) : 0;
  for (const row of BEAUFORT_TABLE) {
    if (safe < row.maxKmh) {
      return { level: row.level, label: row.label, strength: row.strength };
    }
  }
  return { level: 12, label: 'Hurricane', strength: 2.7 };
}

/** Maps a discrete Beaufort level (0..12) directly to its `BeaufortInfo`. */
export function beaufortLevelInfo(level: number): BeaufortInfo {
  const clamped = Math.max(0, Math.min(12, Math.round(Number.isFinite(level) ? level : 0)));
  if (clamped === 12) {
    return { level: 12, label: 'Hurricane', strength: 2.7 };
  }
  const row = BEAUFORT_TABLE[clamped];
  return { level: row.level, label: row.label, strength: row.strength };
}

/** Maps standard WMO weather interpretation codes (returned by Open-Meteo) to our 4 WeatherIds. */
export function mapWmoCodeToWeather(code: number): WeatherId {
  if (code === 0) return 'clear';
  if (code >= 1 && code <= 3) return 'cloudy';
  if (code === 45 || code === 48) return 'cloudy';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (
    (code >= 51 && code <= 67) ||
    (code >= 80 && code <= 82) ||
    (code >= 95 && code <= 99)
  ) {
    return 'rain';
  }
  return 'cloudy';
}

export interface DetectedWeather {
  weather: WeatherId;
  tempC: number;
  wmoCode: number;
  windSpeedKmh: number;
  windLevel: number;
  windLabel: string;
  roundedLat: number;
  roundedLon: number;
}

/**
 * Fetches current weather & 10m wind speed via Open-Meteo using 0.1-deg rounded coordinates (~11 km)
 * for privacy and cacheability. No API key required for non-commercial development.
 */
export async function fetchWeatherForCoords(
  lat: number,
  lon: number,
  fetchImpl: typeof fetch = fetch,
): Promise<DetectedWeather> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error('Invalid coordinates for weather lookup');
  }
  const roundedLat = Math.round(lat * 10) / 10;
  const roundedLon = Math.round(lon * 10) / 10;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${roundedLat}&longitude=${roundedLon}&current=temperature_2m,weather_code,wind_speed_10m`;
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`Weather service returned HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    current?: { temperature_2m?: unknown; weather_code?: unknown; wind_speed_10m?: unknown };
  };
  const tempC = json?.current?.temperature_2m;
  const wmoCode = json?.current?.weather_code;
  const rawWind = json?.current?.wind_speed_10m;
  if (typeof tempC !== 'number' || typeof wmoCode !== 'number') {
    throw new Error('Unexpected weather response payload');
  }
  const windSpeedKmh =
    typeof rawWind === 'number' && Number.isFinite(rawWind)
      ? Math.max(0, Math.round(rawWind * 10) / 10)
      : 0;
  const beaufort = kmhToBeaufort(windSpeedKmh);
  return {
    weather: mapWmoCodeToWeather(wmoCode),
    tempC: Math.round(tempC * 10) / 10,
    wmoCode,
    windSpeedKmh,
    windLevel: beaufort.level,
    windLabel: beaufort.label,
    roundedLat,
    roundedLon,
  };
}
