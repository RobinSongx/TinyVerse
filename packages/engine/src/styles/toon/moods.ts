import * as THREE from 'three/webgpu';
import type { MoodId } from '@tinyverse/schema';

export interface MoodValues {
  lightColor: string;
  lightIntensity: number;
  shadowTint: string;
  windowEmissive: number;
  bgTop: string;
  bgBottom: string;
  fireflyOpacity: number;
  sunOpacity: number;
  sunYOffset: number;
  sunColor: string;
}

export const MOOD_PRESETS: Record<MoodId, MoodValues> = {
  day: {
    lightColor: '#FFF7E8',
    lightIntensity: 1.0,
    shadowTint: '#C8B9A6',
    windowEmissive: 0.25,
    bgTop: '#B9F3D5',
    bgBottom: '#9EEAC3',
    fireflyOpacity: 0.0,
    sunOpacity: 1.0,
    sunYOffset: 0.0,
    sunColor: '#FFE066',
  },
  sunset: {
    lightColor: '#FFBE7B',
    lightIntensity: 0.95,
    shadowTint: '#8F6A78',
    windowEmissive: 0.85,
    bgTop: '#FFD3A5',
    bgBottom: '#FD9E88',
    fireflyOpacity: 0.25,
    sunOpacity: 0.94,
    sunYOffset: -0.09,
    sunColor: '#FF9E5E',
  },
  night: {
    lightColor: '#9BB8FF',
    lightIntensity: 0.52,
    shadowTint: '#2B3054',
    windowEmissive: 1.45,
    bgTop: '#232946',
    bgBottom: '#161B33',
    fireflyOpacity: 0.95,
    sunOpacity: 0.0,
    sunYOffset: -0.22,
    sunColor: '#FF8552',
  },
};

export const MOOD_ORDER: MoodId[] = ['day', 'sunset', 'night'];

const _cA = new THREE.Color();
const _cB = new THREE.Color();

function lerpHex(a: string, b: string, t: number): string {
  _cA.set(a);
  _cB.set(b);
  _cA.lerp(_cB, t);
  return `#${_cA.getHexString().toUpperCase()}`;
}

export function lerpMoodValues(a: MoodValues, b: MoodValues, tRaw: number): MoodValues {
  const t = Math.min(1, Math.max(0, Number.isFinite(tRaw) ? tRaw : 0));
  if (t <= 0) return { ...a };
  if (t >= 1) return { ...b };
  return {
    lightColor: lerpHex(a.lightColor, b.lightColor, t),
    lightIntensity: a.lightIntensity + (b.lightIntensity - a.lightIntensity) * t,
    shadowTint: lerpHex(a.shadowTint, b.shadowTint, t),
    windowEmissive: a.windowEmissive + (b.windowEmissive - a.windowEmissive) * t,
    bgTop: lerpHex(a.bgTop, b.bgTop, t),
    bgBottom: lerpHex(a.bgBottom, b.bgBottom, t),
    fireflyOpacity: a.fireflyOpacity + (b.fireflyOpacity - a.fireflyOpacity) * t,
    sunOpacity: a.sunOpacity + (b.sunOpacity - a.sunOpacity) * t,
    sunYOffset: a.sunYOffset + (b.sunYOffset - a.sunYOffset) * t,
    sunColor: lerpHex(a.sunColor, b.sunColor, t),
  };
}
