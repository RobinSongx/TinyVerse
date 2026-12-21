import {
  abs,
  cameraPosition,
  color,
  dot,
  float,
  mix,
  normalWorld,
  positionWorld,
  smoothstep,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { resolveInternalUniforms, type SharedSceneUniformsHandle } from './uniforms';

/**
 * Single-quad parallax interior mapping window in pure TSL.
 * Casts an approximate view ray into a cozy unit room box [-1, 1]^3 so orbiting 360deg
 * shows warm interior depth without cutting holes into the container geometry.
 */
export function createInteriorWindowMaterial(
  uniforms?: SharedSceneUniformsHandle,
  tintHex = '#FFCF70',
): THREE.Material {
  const internal = resolveInternalUniforms(uniforms);
  const mat = new THREE.MeshBasicNodeMaterial();

  const p = uv().mul(2.0).sub(1.0);
  const n = normalWorld.normalize();
  const up = vec3(0.0, 1.0, 0.0);
  const t = up.cross(n).normalize();
  const b = n.cross(t).normalize();

  const viewWorld = positionWorld.sub(cameraPosition).normalize();
  const rayX = dot(viewWorld, t);
  const rayY = dot(viewWorld, b);
  const rayZ = dot(viewWorld, n).min(float(-0.15));

  const depth = float(1.45);
  const tBack = depth.div(abs(rayZ));
  const hitX = p.x.add(rayX.mul(tBack)).clamp(float(-1.2), float(1.2));
  const hitY = p.y.add(rayY.mul(tBack)).clamp(float(-1.2), float(1.2));

  const wallCol = color('#F2B872');
  const sideCol = color('#D99652');
  const floorCol = color('#9E6236');
  const ceilCol = color('#FFE8B6');
  const glowCol = uniform(new THREE.Color(tintHex));

  const isSide = smoothstep(float(0.68), float(0.88), abs(hitX));
  const isFloor = smoothstep(float(-0.3), float(-0.5), hitY);
  const isCeil = smoothstep(float(0.5), float(0.7), hitY);
  let room = mix(wallCol, sideCol, isSide.mul(0.65));
  room = mix(room, floorCol, isFloor);
  room = mix(room, ceilCol, isCeil);

  const counterMask = smoothstep(float(-0.08), float(-0.16), hitY).mul(
    float(1.0).sub(smoothstep(float(-0.52), float(-0.6), hitY)),
  );
  room = mix(room, color('#6F4226'), counterMask.mul(0.72));

  const shelfMask = smoothstep(float(0.22), float(0.18), abs(hitY.sub(0.08))).mul(
    smoothstep(float(0.12), float(0.04), abs(hitY.sub(0.08))),
  );
  room = mix(room, color('#8C5230'), shelfMask.mul(0.55));

  const lampDist = hitX.mul(hitX).add(hitY.sub(0.42).mul(hitY.sub(0.42))).sqrt();
  const lampCore = float(1.0).sub(smoothstep(float(0.06), float(0.16), lampDist));
  const lampGlow = float(1.0).sub(smoothstep(float(0.08), float(0.62), lampDist));

  const edge = p.x.mul(p.x).add(p.y.mul(p.y)).sqrt();
  const vignette = float(1.0).sub(smoothstep(float(0.65), float(1.25), edge)).mul(0.42).add(0.58);

  const baseLit = room
    .mul(vignette)
    .add(glowCol.mul(lampGlow.mul(0.65)))
    .add(color('#FFF8DC').mul(lampCore.mul(0.85)));
  mat.colorNode = mix(
    baseLit.mul(0.92),
    baseLit.mul(1.28).add(glowCol.mul(0.35)),
    internal.uWindowEmissive.clamp(0, 1.5),
  );

  mat.userData.batchGroup = `interior_window:${tintHex}`;
  if (uniforms) mat.userData.sceneUniforms = uniforms;
  return mat;
}
