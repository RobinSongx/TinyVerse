import { attribute, mix, positionLocal, screenUV, uniform } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { resolveInternalUniforms, type SharedSceneUniformsHandle } from './uniforms';

export interface BackdropMaterialHandle {
  material: THREE.Material;
  setColors(topHex: string, bottomHex: string): void;
  getColors(): { top: string; bottom: string };
  dispose(): void;
}

export interface SunMaterialsHandle {
  sunMaterial: THREE.Material;
  outlineMaterial: THREE.Material;
  setState(colorHex: string, opacity: number): void;
  getState(): { color: string; opacity: number };
  dispose(): void;
}

export interface CloudMaterialsHandle {
  cloudMaterial: THREE.Material;
  outlineMaterial: THREE.Material;
  setAppearance(opacity: number, tintHex: string): void;
  getAppearance(): { opacity: number; tint: string };
  dispose(): void;
}

/**
 * Full-viewport screen-space vertical pastel gradient backdrop material (pure TSL).
 */
export function createBackdropMaterial(
  topHex = '#B9F3D5',
  bottomHex = '#9EEAC3',
): BackdropMaterialHandle {
  let currentTop = topHex;
  let currentBottom = bottomHex;

  const uTop = uniform(new THREE.Color(topHex));
  const uBottom = uniform(new THREE.Color(bottomHex));

  const material = new THREE.MeshBasicNodeMaterial();
  material.side = THREE.BackSide;
  material.depthWrite = false;
  material.depthTest = false;
  // screenUV.y is 0 at top, 1 at bottom in WebGPU/Three TSL screen coords
  material.colorNode = mix(uTop, uBottom, screenUV.y);

  return {
    material,
    setColors(nextTop: string, nextBottom: string) {
      currentTop = nextTop;
      currentBottom = nextBottom;
      uTop.value.set(nextTop);
      uBottom.value.set(nextBottom);
    },
    getColors() {
      return { top: currentTop, bottom: currentBottom };
    },
    dispose() {
      material.dispose();
    },
  };
}

/**
 * Creates paired fill & inverted-hull outline materials for the storybook 3D sun.
 * Both share the same opacity uniform so the ink outline fades seamlessly at dusk/night.
 */
export function createSunMaterials(
  uniforms?: SharedSceneUniformsHandle,
  inkHex = '#1F1A17',
  widthMultiplier = 0.62,
): SunMaterialsHandle {
  const internal = resolveInternalUniforms(uniforms);
  let currentColor = '#FFE066';
  let currentOpacity = 1.0;

  const uColor = uniform(new THREE.Color(currentColor));
  const uOpacity = uniform(currentOpacity);

  const sunMaterial = new THREE.MeshBasicNodeMaterial();
  sunMaterial.colorNode = uColor;
  sunMaterial.opacityNode = uOpacity;
  sunMaterial.transparent = true;
  sunMaterial.depthWrite = false;

  const outlineMaterial = new THREE.MeshBasicNodeMaterial();
  outlineMaterial.side = THREE.BackSide;
  outlineMaterial.colorNode = uniform(new THREE.Color(inkHex));
  outlineMaterial.positionNode = positionLocal.add(
    attribute('aSmoothNormal', 'vec3').mul(internal.uOutlineWidth).mul(uniform(widthMultiplier)),
  );
  outlineMaterial.opacityNode = uOpacity;
  outlineMaterial.transparent = true;
  outlineMaterial.depthWrite = false;

  return {
    sunMaterial,
    outlineMaterial,
    setState(colorHex: string, opacity: number) {
      currentColor = colorHex;
      currentOpacity = opacity;
      uColor.value.set(colorHex);
      uOpacity.value = opacity;
    },
    getState() {
      return { color: currentColor, opacity: currentOpacity };
    },
    dispose() {
      sunMaterial.dispose();
      outlineMaterial.dispose();
    },
  };
}

/**
 * Creates paired fill & inverted-hull outline materials for low-poly 3D storybook clouds.
 */
export function createCloudMaterials(
  uniforms?: SharedSceneUniformsHandle,
  inkHex = '#1F1A17',
  widthMultiplier = 0.55,
): CloudMaterialsHandle {
  const internal = resolveInternalUniforms(uniforms);
  let currentOpacity = 0.85;
  let currentTint = '#FFFDF9';

  const uTint = uniform(new THREE.Color(currentTint));
  const uOpacity = uniform(currentOpacity);

  const cloudMaterial = new THREE.MeshBasicNodeMaterial();
  cloudMaterial.colorNode = uTint;
  cloudMaterial.opacityNode = uOpacity;
  cloudMaterial.transparent = true;
  cloudMaterial.depthWrite = false;

  const outlineMaterial = new THREE.MeshBasicNodeMaterial();
  outlineMaterial.side = THREE.BackSide;
  outlineMaterial.colorNode = uniform(new THREE.Color(inkHex));
  outlineMaterial.positionNode = positionLocal.add(
    attribute('aSmoothNormal', 'vec3').mul(internal.uOutlineWidth).mul(uniform(widthMultiplier)),
  );
  outlineMaterial.opacityNode = uOpacity;
  outlineMaterial.transparent = true;
  outlineMaterial.depthWrite = false;

  return {
    cloudMaterial,
    outlineMaterial,
    setAppearance(opacity: number, tintHex: string) {
      currentOpacity = opacity;
      currentTint = tintHex;
      uOpacity.value = opacity;
      uTint.value.set(tintHex);
    },
    getAppearance() {
      return { opacity: currentOpacity, tint: currentTint };
    },
    dispose() {
      cloudMaterial.dispose();
      outlineMaterial.dispose();
    },
  };
}
