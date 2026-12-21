import {
  attribute,
  color,
  cos,
  float,
  fract,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { ParticleKind } from '@tinyverse/schema';
import type { ScalarUniform } from './uniforms';

interface InternalParticleUniforms {
  uTime: ScalarUniform;
  uFireflyOpacity: ScalarUniform;
  uWindStrength: ScalarUniform;
  uRainOpacity: ScalarUniform;
  uSnowOpacity: ScalarUniform;
}

/**
 * Plain-JS handle over shared particle animation TSL uniforms.
 * Keeps all TSL nodes encapsulated strictly inside `packages/engine/src/materials/`.
 */
export interface ParticleUniformsHandle {
  setTime(elapsed: number): void;
  setFireflyOpacity(opacity: number): void;
  setWindStrength(strength: number): void;
  setRainOpacity(opacity: number): void;
  setSnowOpacity(opacity: number): void;
  getTime(): number;
  getFireflyOpacity(): number;
  getWindStrength(): number;
  getRainOpacity(): number;
  getSnowOpacity(): number;
}

const internalParticleUniformsMap = new WeakMap<
  ParticleUniformsHandle,
  InternalParticleUniforms
>();
let defaultFallbackParticleUniforms: ParticleUniformsHandle | null = null;

function resolveParticleUniforms(handle?: ParticleUniformsHandle): InternalParticleUniforms {
  if (handle) {
    const found = internalParticleUniformsMap.get(handle);
    if (found) return found;
  }
  if (!defaultFallbackParticleUniforms) {
    defaultFallbackParticleUniforms = createParticleUniforms();
  }
  return internalParticleUniformsMap.get(defaultFallbackParticleUniforms)!;
}

export function createParticleUniforms(): ParticleUniformsHandle {
  const internal: InternalParticleUniforms = {
    uTime: uniform(0.0),
    uFireflyOpacity: uniform(0.0),
    uWindStrength: uniform(0.25),
    uRainOpacity: uniform(0.0),
    uSnowOpacity: uniform(0.0),
  };

  const handle: ParticleUniformsHandle = {
    setTime(elapsed: number) {
      internal.uTime.value = elapsed;
    },
    setFireflyOpacity(opacity: number) {
      internal.uFireflyOpacity.value = opacity;
    },
    setWindStrength(strength: number) {
      internal.uWindStrength.value = strength;
    },
    setRainOpacity(opacity: number) {
      internal.uRainOpacity.value = opacity;
    },
    setSnowOpacity(opacity: number) {
      internal.uSnowOpacity.value = opacity;
    },
    getTime() {
      return internal.uTime.value;
    },
    getFireflyOpacity() {
      return internal.uFireflyOpacity.value;
    },
    getWindStrength() {
      return internal.uWindStrength.value;
    },
    getRainOpacity() {
      return internal.uRainOpacity.value;
    },
    getSnowOpacity() {
      return internal.uSnowOpacity.value;
    },
  };

  internalParticleUniformsMap.set(handle, internal);
  return handle;
}

/**
 * Vertex-animated TSL material for scene ambient particles (`steam`, `sakura`, `leaves`, `fireflies`).
 * Expects instanced vertex attribute `aSeed` (vec4: phase, speed, radius, scale).
 */
export function createParticleKindMaterial(
  kind: ParticleKind,
  originY: number,
  handles?: ParticleUniformsHandle,
  steamOrigin?: [number, number, number],
): THREE.Material {
  const u = resolveParticleUniforms(handles);
  const aSeed = attribute('aSeed', 'vec4');

  const phase = aSeed.x;
  const speed = aSeed.y;
  const radius = aSeed.z;
  const pScale = aSeed.w;

  const life = fract(u.uTime.mul(speed).add(phase));
  const angle = life.mul(6.28318).add(phase.mul(18.0));

  let offset: THREE.Node<'vec3'> = vec3(0, 0, 0);
  let dynScale: THREE.Node<'float'> = pScale;
  let hex = '#EAE3D6';
  let opacityExpr: THREE.Node<'float'> = float(0.8);

  const uOriginY = uniform(originY);
  if (kind === 'steam') {
    hex = '#E8DFD1';
    const [ox, oy, oz] = steamOrigin ?? [-0.088, originY + 0.145, 0.058];
    const uSteamOrigin = uniform(new THREE.Vector3(ox, oy, oz));
    const sx = sin(angle)
      .mul(life.mul(0.048))
      .add(uSteamOrigin.x)
      .add(life.mul(u.uWindStrength.mul(0.18)));
    const sy = uSteamOrigin.y.add(life.mul(0.28));
    const sz = cos(angle)
      .mul(life.mul(0.048))
      .add(uSteamOrigin.z)
      .sub(life.mul(u.uWindStrength.mul(0.18)));
    offset = vec3(sx, sy, sz);
    dynScale = pScale.mul(float(0.6).add(life.mul(0.95)));
    const fadeIn = smoothstep(float(0), float(0.18), life);
    const fadeOut = float(1).sub(smoothstep(float(0.55), float(1.0), life));
    opacityExpr = fadeIn.mul(fadeOut).mul(0.72);
  } else if (kind === 'sakura' || kind === 'leaves') {
    hex = kind === 'sakura' ? '#F59BBF' : '#85C95B';
    const px = sin(angle.mul(0.75))
      .mul(radius)
      .add(life.mul(u.uWindStrength.mul(0.32)));
    const py = uOriginY.add(0.36).sub(life.mul(uOriginY.add(0.34)));
    const pz = cos(angle.mul(0.6))
      .mul(radius)
      .sub(life.mul(u.uWindStrength.mul(0.32)));
    offset = vec3(px, py, pz);
    const fadeIn = smoothstep(float(0), float(0.12), life);
    const fadeOut = float(1).sub(smoothstep(float(0.82), float(1.0), life));
    opacityExpr = fadeIn.mul(fadeOut).mul(0.9);
  } else {
    hex = '#FFE066';
    const fx = sin(u.uTime.mul(speed.mul(2.1)).add(phase.mul(12.0))).mul(radius.add(0.08));
    const fy = float(0.14)
      .add(phase.mul(uOriginY.add(0.12)))
      .add(sin(u.uTime.mul(1.8).add(phase.mul(9.0))).mul(0.05));
    const fz = cos(u.uTime.mul(speed.mul(1.7)).add(phase.mul(15.0))).mul(radius.add(0.08));
    offset = vec3(fx, fy, fz);
    const pulse = sin(u.uTime.mul(3.5).add(phase.mul(20.0))).mul(0.4).add(0.6);
    opacityExpr = pulse.mul(u.uFireflyOpacity);
  }

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.transparent = true;
  mat.depthWrite = false;
  mat.colorNode = uniform(new THREE.Color(hex));
  mat.opacityNode = opacityExpr;
  mat.positionNode = positionLocal.mul(dynScale).add(offset);
  return mat;
}

/**
 * Vertex-animated TSL material for slanted weather rain streaks (expects `aSeed` vec4).
 */
export function createRainParticleMaterial(handles?: ParticleUniformsHandle): THREE.Material {
  const u = resolveParticleUniforms(handles);
  const rSeed = attribute('aSeed', 'vec4');
  const rLife = fract(u.uTime.mul(rSeed.w).add(rSeed.x));

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.transparent = true;
  mat.depthWrite = false;
  mat.colorNode = color('#CBE3F6');
  mat.opacityNode = smoothstep(float(0), float(0.1), rLife)
    .mul(float(1).sub(smoothstep(float(0.85), float(1.0), rLife)))
    .mul(u.uRainOpacity);

  const rainSlope = float(0.02).add(u.uWindStrength.mul(0.48));
  const rainDrift = rLife.mul(rainSlope);
  const rainShear = positionLocal.y.mul(rainSlope).div(1.22).negate();
  mat.positionNode = positionLocal.add(
    vec3(
      rSeed.y.add(rainDrift).add(rainShear),
      float(1.15).sub(rLife.mul(1.22)),
      rSeed.z.sub(rainDrift).sub(rainShear),
    ),
  );
  return mat;
}

/**
 * Vertex-animated TSL material for drifting low-poly 3D snowballs (expects `aSeed` vec4).
 */
export function createSnowParticleMaterial(handles?: ParticleUniformsHandle): THREE.Material {
  const u = resolveParticleUniforms(handles);
  const sSeed = attribute('aSeed', 'vec4');
  const sLife = fract(u.uTime.mul(sSeed.w).add(sSeed.x));
  const sway = sin(u.uTime.mul(1.8).add(sSeed.x.mul(19.0))).mul(0.06);

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.transparent = true;
  mat.depthWrite = false;
  mat.colorNode = color('#FFFFFF');
  mat.opacityNode = smoothstep(float(0), float(0.12), sLife)
    .mul(float(1).sub(smoothstep(float(0.84), float(1.0), sLife)))
    .mul(u.uSnowOpacity);

  const snowDrift = sLife.mul(u.uWindStrength.mul(0.42));
  mat.positionNode = positionLocal
    .mul(float(0.75).add(sSeed.x.mul(0.6)))
    .add(
      vec3(
        sSeed.y.add(sway).add(snowDrift),
        float(1.12).sub(sLife.mul(1.16)),
        sSeed.z.sub(snowDrift),
      ),
    );
  return mat;
}
