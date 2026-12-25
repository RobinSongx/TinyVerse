import {
  abs,
  attribute,
  color,
  dot,
  float,
  mix,
  normalView,
  normalWorld,
  positionLocal,
  positionViewDirection,
  smoothstep,
  texture,
  uniform,
} from 'three/tsl';
import * as THREE from 'three/webgpu';

import {
  createSharedSceneUniforms,
  resolveInternalUniforms,
  type SharedSceneUniformsHandle,
} from './uniforms';

export { createSharedSceneUniforms, type SharedSceneUniformsHandle };
export { createInteriorWindowMaterial } from './interiorWindow';
export {
  createBackdropMaterial,
  createCloudMaterials,
  createSunMaterials,
  type BackdropMaterialHandle,
  type CloudMaterialsHandle,
  type SunMaterialsHandle,
} from './atmosphere';
export {
  createParticleKindMaterial,
  createParticleUniforms,
  createRainParticleMaterial,
  createSnowParticleMaterial,
  type ParticleUniformsHandle,
} from './particles';
export {
  createButtercreamMaterial,
  createDripGanacheMaterial,
  createGoldMaterial,
  createOakMaterial,
  createPearlMaterial,
  createPipingMaterial,
  createPorcelainMaterial,
  createSatinRibbonMaterial,
  createShadowCatcherMaterial,
  type ButtercreamParams,
  type StudioButtercreamHandle,
} from './studio';

export type ManagedMaterialKind = 'toon' | 'standard' | 'unlit' | 'glass';

export type PaletteRole = 'primary' | 'secondary' | 'accent' | 'awning0' | 'awning1' | 'ink';

export interface ManagedMaterialOptions {
  kind?: ManagedMaterialKind;
  color: string;
  map?: THREE.Texture | null;
  uniforms?: SharedSceneUniformsHandle;
  /** Keep hand-drawn artwork bright & faithful (0 = full shading, 1 = unlit). Default 0.18. */
  preserveMapBrightness?: number;
  /** Blend upward-facing surfaces toward creamy snow when snowAmount > 0. Default true. */
  receiveSnow?: boolean;
  transparent?: boolean;
  opacity?: number;
  alphaTest?: number;
  side?: THREE.Side;
  depthWrite?: boolean;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  /** Optional tag allowing staticBatcher to merge unrelated meshes sharing this batch group. */
  batchGroup?: string;
  /** Optional semantic palette slot for exact, collision-free L1 palette updates (including baked meshes). */
  paletteRole?: PaletteRole;
}

export interface ToonMaterialMeta {
  color: string;
  preserveMapBrightness: number;
  receiveSnow: boolean;
  hasMap: boolean;
  map: THREE.Texture | null;
  transparent: boolean;
  opacity: number;
  alphaTest: number;
  side: THREE.Side;
  depthWrite: boolean;
  paletteRole?: PaletteRole;
}

export interface OutlineMaterialMeta {
  inkHex: string;
  widthMultiplier: number;
  /** Literal world-space width when created without shared scene uniforms. */
  fixedWidth?: number;
  usesSharedUniforms: boolean;
}

export function createManagedMaterial(options: ManagedMaterialOptions): THREE.Material {
  const {
    kind = 'toon',
    color: hex,
    map = null,
    uniforms,
    preserveMapBrightness = 0.18,
    receiveSnow = true,
    transparent = false,
    opacity = 1,
    alphaTest = 0,
    side = THREE.FrontSide,
    depthWrite = true,
    roughness = 0.65,
    metalness = 0.0,
    emissive,
    emissiveIntensity = 0,
    batchGroup,
    paletteRole,
  } = options;

  if (kind === 'standard') {
    const mat = new THREE.MeshStandardNodeMaterial({
      color: new THREE.Color(hex),
      ...(map ? { map } : {}),
      roughness,
      metalness,
      transparent,
      opacity,
      alphaTest,
      side,
      depthWrite,
    });
    if (emissive) {
      mat.emissive = new THREE.Color(emissive);
      mat.emissiveIntensity = emissiveIntensity;
    }
    if (batchGroup) mat.userData.batchGroup = batchGroup;
    if (paletteRole) mat.userData.paletteRole = paletteRole;
    return mat;
  }

  if (kind === 'unlit') {
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.transparent = transparent;
    mat.alphaTest = alphaTest;
    mat.side = side;
    mat.depthWrite = depthWrite;

    const uBaseColor = uniform(new THREE.Color(hex));
    if (map) {
      const texSample = texture(map);
      mat.colorNode = texSample.rgb.mul(uBaseColor.rgb);
      mat.opacityNode = texSample.a.mul(uniform(opacity));
    } else {
      mat.colorNode = uBaseColor.rgb;
      if (transparent && opacity < 1) {
        mat.opacityNode = uniform(opacity);
      }
    }
    if (batchGroup) mat.userData.batchGroup = batchGroup;
    if (paletteRole) mat.userData.paletteRole = paletteRole;
    return mat;
  }

  const internal = resolveInternalUniforms(uniforms);

  if (kind === 'glass') {
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.transparent = true;
    mat.depthWrite = false;
    mat.side = side;

    const ndv = abs(dot(normalView.normalize(), positionViewDirection.normalize()));
    const rimInk = float(1.0).sub(smoothstep(float(0.24), float(0.36), ndv));
    const ndl = dot(normalWorld.normalize(), internal.uLightDir.normalize());
    const gloss = smoothstep(float(0.84), float(0.92), ndl);

    const uInk = uniform(new THREE.Color(hex));
    const glassRgb = mix(color('#F4FAFF').rgb, color('#FFFFFF').rgb, gloss);
    mat.colorNode = mix(glassRgb, uInk, rimInk);
    const glassAlpha = float(Math.min(0.9, Math.max(0.08, opacity * 0.24))).add(gloss.mul(0.5));
    mat.opacityNode = mix(glassAlpha, float(0.96), rimInk);
    if (batchGroup) mat.userData.batchGroup = batchGroup;
    if (paletteRole) mat.userData.paletteRole = paletteRole;
    return mat;
  }

  // Default: cel-shaded toon material backed by TSL nodes.
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.transparent = transparent;
  mat.alphaTest = alphaTest;
  mat.side = side;
  mat.depthWrite = depthWrite;

  const nWorld = normalWorld.normalize();
  const ndl = dot(nWorld, internal.uLightDir.normalize());
  const band1 = smoothstep(float(-0.12), float(0.04), ndl);
  const band2 = smoothstep(float(0.52), float(0.68), ndl);
  const shadeFactor = float(0.45).add(band1.mul(0.38)).add(band2.mul(0.17));

  const warmLight = mix(internal.uShadowTint, internal.uLightColor, shadeFactor);
  const uBaseColor = uniform(new THREE.Color(hex));
  const uSnowToggle = uniform(receiveSnow ? 1.0 : 0.0);

  let finalRgb: THREE.Node<'vec3'>;
  if (map) {
    const uPreserve = uniform(preserveMapBrightness);
    const uOpacity = uniform(opacity);
    const texSample = texture(map);
    const tinted = texSample.rgb.mul(uBaseColor.rgb);
    const shaded = tinted.mul(warmLight);
    finalRgb = mix(shaded, tinted, uPreserve);
    mat.opacityNode = texSample.a.mul(uOpacity);
  } else {
    const uPreserveHalf = uniform(preserveMapBrightness * 0.5);
    const baseRgb = uBaseColor.rgb;
    const shaded = baseRgb.mul(warmLight);
    finalRgb = mix(shaded, baseRgb, uPreserveHalf);
    if (transparent && opacity < 1) {
      mat.opacityNode = uniform(opacity);
    }
  }

  const snowMask = smoothstep(float(0.62), float(0.84), nWorld.y)
    .mul(internal.uSnowAmount)
    .mul(uSnowToggle);
  const snowTint = color('#FFFDF9').rgb.mul(
    mix(internal.uShadowTint, internal.uLightColor, float(0.82)),
  );
  finalRgb = mix(finalRgb, snowTint, snowMask);

  mat.colorNode = finalRgb;
  mat.userData.toonSpec = {
    color: hex,
    preserveMapBrightness,
    receiveSnow,
    hasMap: Boolean(map),
    map: map ?? null,
    transparent,
    opacity,
    alphaTest,
    side,
    depthWrite,
    ...(paletteRole ? { paletteRole } : {}),
  } satisfies ToonMaterialMeta;
  if (uniforms) mat.userData.sceneUniforms = uniforms;
  if (batchGroup) mat.userData.batchGroup = batchGroup;
  if (paletteRole) mat.userData.paletteRole = paletteRole;
  return mat;
}

/**
 * Single shared material for merged static opaque untextured toon meshes.
 * Reads linear RGB from vertex `color` and `(preserveMapBrightness * 0.5, receiveSnow)` from `aToonMeta`.
 */
export function createVertexColoredToonMaterial(
  uniforms?: SharedSceneUniformsHandle,
): THREE.Material {
  const internal = resolveInternalUniforms(uniforms);
  const mat = new THREE.MeshBasicNodeMaterial();
  const nWorld = normalWorld.normalize();
  const ndl = dot(nWorld, internal.uLightDir.normalize());
  const band1 = smoothstep(float(-0.12), float(0.04), ndl);
  const band2 = smoothstep(float(0.52), float(0.68), ndl);
  const shadeFactor = float(0.45).add(band1.mul(0.38)).add(band2.mul(0.17));

  const warmLight = mix(internal.uShadowTint, internal.uLightColor, shadeFactor);
  const base = attribute('color', 'vec3');
  const meta = attribute('aToonMeta', 'vec2');

  const shaded = base.mul(warmLight);
  let finalRgb: THREE.Node<'vec3'> = mix(shaded, base, meta.x);

  const snowMask = smoothstep(float(0.62), float(0.84), nWorld.y)
    .mul(internal.uSnowAmount)
    .mul(meta.y);
  const snowTint = color('#FFFDF9').rgb.mul(
    mix(internal.uShadowTint, internal.uLightColor, float(0.82)),
  );
  finalRgb = mix(finalRgb, snowTint, snowMask);

  mat.colorNode = finalRgb;
  if (uniforms) mat.userData.sceneUniforms = uniforms;
  return mat;
}

/**
 * Creates a standalone inverted-hull BackSide outline material expanded along `aSmoothNormal`
 * by a fixed world-space `width`.
 */
export function createInvertedHullOutlineMaterial(
  inkHex: string,
  width: number,
): THREE.Material {
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.BackSide;
  mat.colorNode = uniform(new THREE.Color(inkHex));
  const smoothNormal = attribute('aSmoothNormal', 'vec3');
  mat.positionNode = positionLocal.add(smoothNormal.mul(uniform(width)));
  mat.userData.outlineSpec = {
    inkHex,
    widthMultiplier: 1.0,
    fixedWidth: width,
    usesSharedUniforms: false,
  } satisfies OutlineMaterialMeta;
  return mat;
}

/**
 * Creates an inverted-hull BackSide outline material driven by shared scene uniforms so L1 mood/zoom
 * updates scale outline width globally without rebuilding geometry.
 */
export function createSharedOutlineMaterial(
  inkHex: string,
  uniforms: SharedSceneUniformsHandle,
  widthMultiplier = 1.0,
): THREE.Material {
  const internal = resolveInternalUniforms(uniforms);
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.side = THREE.BackSide;
  mat.colorNode = uniform(new THREE.Color(inkHex));
  const smoothNormal = attribute('aSmoothNormal', 'vec3');
  const uWidthMult = uniform(widthMultiplier);
  mat.positionNode = positionLocal.add(
    smoothNormal.mul(internal.uOutlineWidth).mul(uWidthMult),
  );
  mat.userData.outlineSpec = {
    inkHex,
    widthMultiplier,
    usesSharedUniforms: true,
  } satisfies OutlineMaterialMeta;
  mat.userData.sceneUniforms = uniforms;
  return mat;
}
