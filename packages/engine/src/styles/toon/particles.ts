import * as THREE from 'three/webgpu';
import type { ParticleKind } from '@tinyverse/schema';
import {
  createParticleKindMaterial,
  createParticleUniforms,
  createRainParticleMaterial,
  createSnowParticleMaterial,
  type ParticleUniformsHandle,
} from '../../materials/index';

const NOOP_RAYCAST = () => {};

function makeSeedAttr(count: number, offsetSeed: number): THREE.InstancedBufferAttribute {
  const arr = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const k = i + 1 + offsetSeed * 31;
    arr[i * 4] = (k * 0.6180339) % 1;
    arr[i * 4 + 1] = 0.2 + ((k * 0.37) % 0.28);
    arr[i * 4 + 2] = 0.14 + ((k * 0.53) % 0.34);
    arr[i * 4 + 3] = 0.7 + ((k * 0.29) % 0.65);
  }
  return new THREE.InstancedBufferAttribute(arr, 4);
}

/**
 * Pure vertex-animated InstancedMesh 3D particle puffs (zero compute shaders, zero per-frame CPU loop).
 * Always includes `fireflies` so mood transitions smoothly illuminate night scenes.
 */
export function createParticleSystem(
  kinds: ParticleKind[],
  originY: number,
  handles?: ParticleUniformsHandle,
  steamOrigin?: [number, number, number],
): THREE.Group {
  const resolvedHandles = handles ?? createParticleUniforms();
  const group = new THREE.Group();
  group.name = 'particles';
  group.userData.particleUniforms = resolvedHandles;

  const activeKinds: ParticleKind[] = kinds.includes('fireflies')
    ? kinds
    : [...kinds, 'fireflies'];
  const identity = new THREE.Matrix4();

  activeKinds.forEach((kind, idx) => {
    const count = kind === 'steam' ? 18 : 28;
    let geo: THREE.BufferGeometry;
    if (kind === 'steam') {
      geo = new THREE.SphereGeometry(0.022, 8, 6);
    } else if (kind === 'sakura' || kind === 'leaves') {
      geo = new THREE.SphereGeometry(0.014, 6, 5);
      geo.scale(1.25, 0.45, 0.85);
    } else {
      geo = new THREE.OctahedronGeometry(0.011, 0);
    }

    geo.setAttribute('aSeed', makeSeedAttr(count, idx + 1));
    const mat = createParticleKindMaterial(kind, originY, resolvedHandles, steamOrigin);

    const mesh = new THREE.InstancedMesh(geo, mat, count);
    mesh.name = `particles_${kind}`;
    mesh.frustumCulled = false;
    mesh.raycast = NOOP_RAYCAST;
    for (let i = 0; i < count; i++) mesh.setMatrixAt(i, identity);
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  });

  return group;
}

/**
 * Engine-level weather precipitation (rain streaks + drifting low-poly snowballs),
 * vertex-animated via `packages/engine/src/materials/particles.ts`.
 */
export function createWeatherParticles(handles?: ParticleUniformsHandle): THREE.Group {
  const resolvedHandles = handles ?? createParticleUniforms();
  const group = new THREE.Group();
  group.name = 'weather_particles';
  group.userData.particleUniforms = resolvedHandles;

  const identity = new THREE.Matrix4();

  const rainCount = 48;
  const rainGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 0.075, 4);
  const rainSeeds = new Float32Array(rainCount * 4);
  for (let i = 0; i < rainCount; i++) {
    rainSeeds[i * 4] = ((i + 1) * 0.6180339) % 1;
    rainSeeds[i * 4 + 1] = (((i * 73) % 100) / 100 - 0.5) * 1.35;
    rainSeeds[i * 4 + 2] = (((i * 137) % 100) / 100 - 0.5) * 1.35;
    rainSeeds[i * 4 + 3] = 1.15 + ((i * 29) % 10) * 0.05;
  }
  rainGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(rainSeeds, 4));
  const rainMat = createRainParticleMaterial(resolvedHandles);
  const rainMesh = new THREE.InstancedMesh(rainGeo, rainMat, rainCount);
  rainMesh.name = 'weather_rain';
  rainMesh.frustumCulled = false;
  rainMesh.raycast = NOOP_RAYCAST;
  for (let i = 0; i < rainCount; i++) rainMesh.setMatrixAt(i, identity);
  rainMesh.instanceMatrix.needsUpdate = true;
  group.add(rainMesh);

  const snowCount = 44;
  const snowGeo = new THREE.SphereGeometry(0.013, 7, 6);
  const snowSeeds = new Float32Array(snowCount * 4);
  for (let i = 0; i < snowCount; i++) {
    snowSeeds[i * 4] = ((i + 7) * 0.754877) % 1;
    snowSeeds[i * 4 + 1] = (((i * 89) % 100) / 100 - 0.5) * 1.4;
    snowSeeds[i * 4 + 2] = (((i * 151) % 100) / 100 - 0.5) * 1.4;
    snowSeeds[i * 4 + 3] = 0.2 + ((i * 17) % 10) * 0.018;
  }
  snowGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(snowSeeds, 4));
  const snowMat = createSnowParticleMaterial(resolvedHandles);
  const snowMesh = new THREE.InstancedMesh(snowGeo, snowMat, snowCount);
  snowMesh.name = 'weather_snow';
  snowMesh.frustumCulled = false;
  snowMesh.raycast = NOOP_RAYCAST;
  for (let i = 0; i < snowCount; i++) snowMesh.setMatrixAt(i, identity);
  snowMesh.instanceMatrix.needsUpdate = true;
  group.add(snowMesh);

  return group;
}
