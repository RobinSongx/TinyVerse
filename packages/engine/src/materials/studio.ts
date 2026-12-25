import { clamp, float, mix, positionWorld, sin, smoothstep, uniform, vec3 } from 'three/tsl';
import * as THREE from 'three/webgpu';

const HEX_COLOR_RE = /^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/;
const MIN_GRADIENT_SPAN = 1e-4;

const DEFAULT_BUTTERCREAM_PRIMARY = '#FFF8EE';
const DEFAULT_BUTTERCREAM_SECONDARY = '#F6C6D0';
const DEFAULT_BUTTERCREAM_MIN_Y = 0;
const DEFAULT_BUTTERCREAM_MAX_Y = 0.85;
const DEFAULT_BUTTERCREAM_ROUGHNESS = 0.76;
const DEFAULT_BUTTERCREAM_SHEEN = 0.26;
const DEFAULT_BUTTERCREAM_SHEEN_COLOR = '#F5EDE4';

const DEFAULT_PIPING_HEX = '#FFF8EE';
const DEFAULT_PIPING_ROUGHNESS = 0.74;
const DEFAULT_GANACHE_HEX = '#4A2E23';
const DEFAULT_SATIN_HEX = '#F6C6D0';
const DEFAULT_SATIN_SHEEN_COLOR = '#FAF4EE';
const DEFAULT_GOLD_HEX = '#DFBC70';
const DEFAULT_GOLD_ROUGHNESS = 0.24;
const DEFAULT_PEARL_HEX = '#FAF4EA';
const DEFAULT_PEARL_SHEEN_COLOR = '#FFF0EA';
const DEFAULT_PORCELAIN_HEX = '#FAF5EE';
const DEFAULT_OAK_HEX = '#B9916B';
const DEFAULT_SHADOW_HEX = '#5A4636';
const DEFAULT_SHADOW_OPACITY = 0.18;

/**
 * Plain-JS parameters for updating the shared TSL buttercream material.
 * Exposes zero `three/tsl` or `UniformNode` types.
 */
export interface ButtercreamParams {
  primaryColor?: string;
  secondaryColor?: string;
  gradientEnabled?: boolean;
  roughness?: number;
  sheen?: number;
  minY?: number;
  maxY?: number;
}

/**
 * Encapsulated handle over the shared TSL buttercream material.
 * Underlying `UniformNode`s are kept strictly inside a private `WeakMap`.
 */
export interface StudioButtercreamHandle {
  material: THREE.Material;
  update(params: ButtercreamParams): void;
  dispose(): void;
}

type ColorUniform = ReturnType<typeof uniform<'color'>>;
type ScalarUniform = ReturnType<typeof uniform<'float'>>;

interface InternalButtercreamState {
  material: THREE.MeshPhysicalNodeMaterial;
  uPrimaryColor: ColorUniform;
  uSecondaryColor: ColorUniform;
  uGradientMix: ScalarUniform;
  uMinY: ScalarUniform;
  uMaxY: ScalarUniform;
  uBaseRoughness: ScalarUniform;
}

const buttercreamStateMap = new WeakMap<StudioButtercreamHandle, InternalButtercreamState>();

function resolveHexColor(candidate: unknown, fallback: string): string {
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (HEX_COLOR_RE.test(trimmed)) {
      return trimmed;
    }
  }
  return fallback;
}

function safeColor(candidate: unknown, fallback: string): THREE.Color {
  return new THREE.Color(resolveHexColor(candidate, fallback));
}

function safeUnitInterval(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

function safeFinite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Shared TSL buttercream material compatible with both WebGPU and WebGL2 backends.
 * Updates colors, vertical smoothstep gradient bounds, roughness, and sheen in-place
 * via encapsulated uniforms without rebuilding shaders or meshes.
 */
export function createButtercreamMaterial(
  initial: ButtercreamParams = {},
): StudioButtercreamHandle {
  const minY = safeFinite(initial.minY, DEFAULT_BUTTERCREAM_MIN_Y);
  const maxY = Math.max(
    minY + MIN_GRADIENT_SPAN,
    safeFinite(initial.maxY, DEFAULT_BUTTERCREAM_MAX_Y),
  );
  const baseRoughness = safeUnitInterval(initial.roughness, DEFAULT_BUTTERCREAM_ROUGHNESS);
  const baseSheen = safeUnitInterval(initial.sheen, DEFAULT_BUTTERCREAM_SHEEN);

  const uPrimaryColor = uniform(safeColor(initial.primaryColor, DEFAULT_BUTTERCREAM_PRIMARY));
  const uSecondaryColor = uniform(safeColor(initial.secondaryColor, DEFAULT_BUTTERCREAM_SECONDARY));
  const uGradientMix = uniform(initial.gradientEnabled ? 1 : 0);
  const uMinY = uniform(minY);
  const uMaxY = uniform(maxY);
  const uBaseRoughness = uniform(baseRoughness);

  const gradT = smoothstep(uMinY, uMaxY, positionWorld.y).mul(uGradientMix);
  const baseColor = mix(uPrimaryColor, uSecondaryColor, gradT);

  // Subtle horizontal spatula stroke bands (±1.4% warm multiplicative micro-tint, ±0.03 roughness).
  const spatulaWave = sin(positionWorld.y.mul(85.0));
  const spatulaFactor = vec3(1).add(spatulaWave.mul(vec3(0.014, 0.011, 0.008)));

  const material = new THREE.MeshPhysicalNodeMaterial({
    metalness: 0,
    roughness: baseRoughness,
    sheen: baseSheen,
    sheenRoughness: 0.78,
    sheenColor: new THREE.Color(DEFAULT_BUTTERCREAM_SHEEN_COLOR),
  });

  material.colorNode = clamp(baseColor.mul(spatulaFactor), float(0.0), float(1.0));
  material.roughnessNode = clamp(uBaseRoughness.add(spatulaWave.mul(0.03)), float(0.35), float(1.0));
  material.userData.sharedMaterial = true;

  const handle: StudioButtercreamHandle = {
    material,
    update(params: ButtercreamParams): void {
      const state = buttercreamStateMap.get(handle);
      if (!state) return;

      if (params.primaryColor !== undefined) {
        state.uPrimaryColor.value.set(
          resolveHexColor(params.primaryColor, DEFAULT_BUTTERCREAM_PRIMARY),
        );
      }
      if (params.secondaryColor !== undefined) {
        state.uSecondaryColor.value.set(
          resolveHexColor(params.secondaryColor, DEFAULT_BUTTERCREAM_SECONDARY),
        );
      }
      if (params.gradientEnabled !== undefined) {
        state.uGradientMix.value = params.gradientEnabled ? 1 : 0;
      }
      if (params.minY !== undefined || params.maxY !== undefined) {
        const nextMinY = safeFinite(params.minY, state.uMinY.value);
        const nextMaxY = safeFinite(params.maxY, state.uMaxY.value);
        state.uMinY.value = nextMinY;
        state.uMaxY.value = Math.max(nextMinY + MIN_GRADIENT_SPAN, nextMaxY);
      }
      if (params.roughness !== undefined) {
        const nextRoughness = safeUnitInterval(params.roughness, state.uBaseRoughness.value);
        state.uBaseRoughness.value = nextRoughness;
        state.material.roughness = nextRoughness;
      }
      if (params.sheen !== undefined) {
        state.material.sheen = safeUnitInterval(params.sheen, state.material.sheen);
      }
    },
    dispose(): void {
      const state = buttercreamStateMap.get(handle);
      if (!state) return;
      buttercreamStateMap.delete(handle);
      state.material.dispose();
    },
  };

  buttercreamStateMap.set(handle, {
    material,
    uPrimaryColor,
    uSecondaryColor,
    uGradientMix,
    uMinY,
    uMaxY,
    uBaseRoughness,
  });

  return handle;
}

export function createPipingMaterial(
  hex: string,
  roughness = DEFAULT_PIPING_ROUGHNESS,
): THREE.Material {
  return new THREE.MeshPhysicalNodeMaterial({
    color: safeColor(hex, DEFAULT_PIPING_HEX),
    metalness: 0,
    roughness: safeUnitInterval(roughness, DEFAULT_PIPING_ROUGHNESS),
    sheen: DEFAULT_BUTTERCREAM_SHEEN,
    sheenRoughness: 0.78,
    sheenColor: new THREE.Color(DEFAULT_BUTTERCREAM_SHEEN_COLOR),
  });
}

export function createDripGanacheMaterial(hex = DEFAULT_GANACHE_HEX): THREE.Material {
  return new THREE.MeshPhysicalNodeMaterial({
    color: safeColor(hex, DEFAULT_GANACHE_HEX),
    metalness: 0,
    roughness: 0.16,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
  });
}

export function createSatinRibbonMaterial(hex: string): THREE.Material {
  return new THREE.MeshPhysicalNodeMaterial({
    color: safeColor(hex, DEFAULT_SATIN_HEX),
    metalness: 0.05,
    roughness: 0.42,
    sheen: 0.72,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color(DEFAULT_SATIN_SHEEN_COLOR),
  });
}

export function createGoldMaterial(
  roughness = DEFAULT_GOLD_ROUGHNESS,
  hex = DEFAULT_GOLD_HEX,
): THREE.Material {
  return new THREE.MeshPhysicalNodeMaterial({
    color: safeColor(hex, DEFAULT_GOLD_HEX),
    metalness: 0.88,
    roughness: safeUnitInterval(roughness, DEFAULT_GOLD_ROUGHNESS),
    clearcoat: 0.35,
    clearcoatRoughness: 0.18,
  });
}

export function createPearlMaterial(hex = DEFAULT_PEARL_HEX): THREE.Material {
  return new THREE.MeshPhysicalNodeMaterial({
    color: safeColor(hex, DEFAULT_PEARL_HEX),
    metalness: 0.15,
    roughness: 0.22,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    sheen: 0.35,
    sheenRoughness: 0.35,
    sheenColor: new THREE.Color(DEFAULT_PEARL_SHEEN_COLOR),
  });
}

export function createPorcelainMaterial(hex = DEFAULT_PORCELAIN_HEX): THREE.Material {
  return new THREE.MeshPhysicalNodeMaterial({
    color: safeColor(hex, DEFAULT_PORCELAIN_HEX),
    metalness: 0,
    roughness: 0.32,
    clearcoat: 0.25,
    clearcoatRoughness: 0.28,
  });
}

export function createOakMaterial(hex = DEFAULT_OAK_HEX): THREE.Material {
  return new THREE.MeshStandardNodeMaterial({
    color: safeColor(hex, DEFAULT_OAK_HEX),
    metalness: 0,
    roughness: 0.68,
  });
}

export function createShadowCatcherMaterial(
  hex = DEFAULT_SHADOW_HEX,
  opacity = DEFAULT_SHADOW_OPACITY,
): THREE.Material {
  return new THREE.ShadowMaterial({
    color: safeColor(hex, DEFAULT_SHADOW_HEX),
    opacity: safeUnitInterval(opacity, DEFAULT_SHADOW_OPACITY),
    depthWrite: false,
  });
}
