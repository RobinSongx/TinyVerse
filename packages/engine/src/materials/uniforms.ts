import { uniform } from 'three/tsl';
import * as THREE from 'three/webgpu';

export type ScalarUniform = ReturnType<typeof uniform<'float'>>;
export type ColorUniform = ReturnType<typeof uniform<'color'>>;
export type Vec3Uniform = ReturnType<typeof uniform<'vec3'>>;

export interface InternalSceneUniforms {
  uLightDir: Vec3Uniform;
  uLightColor: ColorUniform;
  uShadowTint: ColorUniform;
  uOutlineWidth: ScalarUniform;
  uSnowAmount: ScalarUniform;
  uWindowEmissive: ScalarUniform;
}

/**
 * Plain-JS handle over shared scene TSL uniforms.
 * Keeps `three/tsl` node types strictly encapsulated inside `packages/engine/src/materials/`.
 */
export interface SharedSceneUniformsHandle {
  setLightDirection(x: number, y: number, z: number): void;
  setLightColor(hex: string): void;
  setShadowTint(hex: string): void;
  setOutlineWidth(width: number): void;
  setSnowAmount(amount: number): void;
  setWindowEmissive(intensity: number): void;
  getLightDirection(): [number, number, number];
  getLightColor(): string;
  getShadowTint(): string;
  getOutlineWidth(): number;
  getSnowAmount(): number;
  getWindowEmissive(): number;
}

const internalUniformsMap = new WeakMap<SharedSceneUniformsHandle, InternalSceneUniforms>();
let defaultFallbackUniforms: SharedSceneUniformsHandle | null = null;

export function resolveInternalUniforms(
  handle?: SharedSceneUniformsHandle,
): InternalSceneUniforms {
  if (handle) {
    const found = internalUniformsMap.get(handle);
    if (found) return found;
  }
  if (!defaultFallbackUniforms) {
    defaultFallbackUniforms = createSharedSceneUniforms();
  }
  return internalUniformsMap.get(defaultFallbackUniforms)!;
}

export function createSharedSceneUniforms(): SharedSceneUniformsHandle {
  const internal: InternalSceneUniforms = {
    uLightDir: uniform(new THREE.Vector3(0.55, 0.78, 0.3).normalize()),
    uLightColor: uniform(new THREE.Color('#FFF7E8')),
    uShadowTint: uniform(new THREE.Color('#C8B9A6')),
    uOutlineWidth: uniform(0.01),
    uSnowAmount: uniform(0.0),
    uWindowEmissive: uniform(0.15),
  };

  let lightColorHex = '#FFF7E8';
  let shadowTintHex = '#C8B9A6';

  const handle: SharedSceneUniformsHandle = {
    setLightDirection(x: number, y: number, z: number) {
      const len = Math.hypot(x, y, z);
      if (len > 1e-8) {
        internal.uLightDir.value.set(x / len, y / len, z / len);
      }
    },
    setLightColor(hex: string) {
      lightColorHex = hex;
      internal.uLightColor.value.set(hex);
    },
    setShadowTint(hex: string) {
      shadowTintHex = hex;
      internal.uShadowTint.value.set(hex);
    },
    setOutlineWidth(width: number) {
      internal.uOutlineWidth.value = width;
    },
    setSnowAmount(amount: number) {
      internal.uSnowAmount.value = amount;
    },
    setWindowEmissive(intensity: number) {
      internal.uWindowEmissive.value = intensity;
    },
    getLightDirection() {
      const v = internal.uLightDir.value;
      return [v.x, v.y, v.z];
    },
    getLightColor() {
      return lightColorHex;
    },
    getShadowTint() {
      return shadowTintHex;
    },
    getOutlineWidth() {
      return internal.uOutlineWidth.value;
    },
    getSnowAmount() {
      return internal.uSnowAmount.value;
    },
    getWindowEmissive() {
      return internal.uWindowEmissive.value;
    },
  };

  internalUniformsMap.set(handle, internal);
  return handle;
}
