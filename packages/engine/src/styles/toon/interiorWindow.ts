import type * as THREE from 'three/webgpu';
import {
  createInteriorWindowMaterial as createInteriorWindowNodeMaterial,
  type SharedSceneUniformsHandle,
} from '../../materials/index';

/**
 * Creates a parallax interior mapping window material backed by shared scene uniforms.
 * All TSL node construction stays encapsulated inside `packages/engine/src/materials/`.
 */
export function createInteriorWindowMaterial(
  uniforms?: SharedSceneUniformsHandle,
  tintHex = '#FFCF70',
): THREE.Material {
  return createInteriorWindowNodeMaterial(uniforms, tintHex);
}
