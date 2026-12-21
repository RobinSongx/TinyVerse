import * as THREE from 'three/webgpu';
import { isoTuple } from '@tinyverse/schema';
import { attachOutline } from '../../geometry/outline';
import {
  createBackdropMaterial,
  createCloudMaterials,
  createSunMaterials,
  type SharedSceneUniformsHandle,
} from '../../materials/index';
import type { SunState } from './weather';

const NOOP_RAYCAST = () => {};

/** Maps screen-relative (right, up, forward) coords into world space for azimuth = +45deg. */
export function isoPos(right: number, up: number, forward: number): THREE.Vector3 {
  const [x, y, z] = isoTuple(right, up, forward);
  return new THREE.Vector3(x, y, z);
}

export interface BackdropHandle {
  mesh: THREE.Mesh;
  setColors(topHex: string, bottomHex: string): void;
  dispose(): void;
}

/**
 * Full-viewport screen-space vertical pastel gradient backdrop.
 * Toggle `mesh.visible = false` during transparent snapshots.
 */
export function createBackdropMesh(): BackdropHandle {
  const geometry = new THREE.SphereGeometry(24, 16, 12);
  const matHandle = createBackdropMaterial('#B9F3D5', '#9EEAC3');

  const mesh = new THREE.Mesh(geometry, matHandle.material);
  mesh.name = 'backdrop';
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.raycast = NOOP_RAYCAST;

  return {
    mesh,
    setColors(topHex: string, bottomHex: string) {
      matHandle.setColors(topHex, bottomHex);
    },
    dispose() {
      geometry.dispose();
      matHandle.dispose();
    },
  };
}

export interface SunSystemHandle {
  group: THREE.Group;
  setState(state: SunState): void;
  setGridScale(scale: number): void;
  step(elapsed: number, cameraWorldPos: THREE.Vector3): void;
  dispose(): void;
}

/**
 * Stylized storybook 3D cartoon sun with 8 rounded rotating rays & warm-charcoal ink outline.
 */
export function createSunSystem(
  uniforms?: SharedSceneUniformsHandle,
  inkHex = '#1F1A17',
): SunSystemHandle {
  const group = new THREE.Group();
  group.name = 'weather_sun';

  const basePos = isoPos(0.42, 0.66, -0.36);
  const sunNode = new THREE.Group();
  sunNode.position.copy(basePos);
  group.add(sunNode);

  const materials = createSunMaterials(uniforms, inkHex, 0.62);

  const coreGeo = new THREE.SphereGeometry(0.066, 16, 14);
  const core = new THREE.Mesh(coreGeo, materials.sunMaterial);
  core.raycast = NOOP_RAYCAST;
  const coreOutline = attachOutline(core, materials.outlineMaterial);
  coreOutline.renderOrder = -1;
  sunNode.add(core);

  const rayHolder = new THREE.Group();
  const raySpinner = new THREE.Group();
  rayHolder.add(raySpinner);
  sunNode.add(rayHolder);

  const rayGeo = new THREE.SphereGeometry(0.014, 8, 6);
  rayGeo.scale(1.85, 0.82, 0.72);
  const rayCount = 8;
  const rayRadius = 0.104;
  for (let i = 0; i < rayCount; i++) {
    const a = (i / rayCount) * Math.PI * 2;
    const ray = new THREE.Mesh(rayGeo, materials.sunMaterial);
    ray.position.set(Math.cos(a) * rayRadius, Math.sin(a) * rayRadius, 0);
    ray.rotation.z = a;
    ray.raycast = NOOP_RAYCAST;
    const rayOutline = attachOutline(ray, materials.outlineMaterial);
    rayOutline.renderOrder = -1;
    raySpinner.add(ray);
  }

  let currentOpacity = 1.0;
  let currentYOffset = 0.0;

  return {
    group,
    setState(state: SunState) {
      currentOpacity = state.opacity;
      currentYOffset = state.yOffset;
      materials.setState(state.color, state.opacity);
      group.visible = state.opacity > 0.02;
    },
    setGridScale(scale: number) {
      group.scale.setScalar(Math.max(1, scale));
    },
    step(elapsed: number, cameraWorldPos: THREE.Vector3) {
      if (!group.visible) return;
      const pulse = 1 + Math.sin(elapsed * 2.2) * 0.04;
      const pop = 0.35 + 0.65 * currentOpacity;
      sunNode.scale.setScalar(pulse * pop);
      sunNode.position.set(
        basePos.x,
        basePos.y + currentYOffset + Math.sin(elapsed * 1.1) * 0.01,
        basePos.z,
      );
      raySpinner.rotation.z = elapsed * 0.42;
      rayHolder.lookAt(cameraWorldPos);
    },
    dispose() {
      coreGeo.dispose();
      rayGeo.dispose();
      materials.dispose();
    },
  };
}

export interface CloudSystemHandle {
  group: THREE.Group;
  setAppearance(opacity: number, scale: number, tintHex: string): void;
  step(dtSeconds: number, windStrength: number): void;
  dispose(): void;
}

/**
 * Stylized floating low-poly 3D storybook clouds that drift gently behind/above the scene.
 */
export function createCloudSystem(
  uniforms?: SharedSceneUniformsHandle,
  inkHex = '#1F1A17',
): CloudSystemHandle {
  const group = new THREE.Group();
  group.name = 'weather_clouds';

  const materials = createCloudMaterials(uniforms, inkHex, 0.55);

  const specs: Array<{ r: number; y: number; f: number; baseScale: number; phase: number }> = [
    { r: -0.44, y: 0.72, f: -0.34, baseScale: 0.95, phase: 0.0 },
    { r: 0.52, y: 0.5, f: -0.36, baseScale: 0.78, phase: 2.1 },
    { r: -0.06, y: 0.8, f: -0.42, baseScale: 0.76, phase: 4.0 },
    { r: -0.52, y: 0.5, f: -0.24, baseScale: 0.55, phase: 1.3 },
  ];

  const puffs: Array<[number, number, number, number]> = [
    [0, 0.012, 0, 0.056],
    [-0.048, -0.004, 0, 0.04],
    [0.05, -0.004, 0, 0.042],
    [0.01, -0.006, 0.022, 0.036],
  ];

  const sharedGeos = puffs.map(([, , , rad]) => new THREE.SphereGeometry(rad, 10, 8));
  const clouds: Array<{ node: THREE.Group; base: THREE.Vector3; baseScale: number; phase: number }> =
    [];

  for (const s of specs) {
    const node = new THREE.Group();
    const base = isoPos(s.r, s.y, s.f);
    node.position.copy(base);
    node.rotation.y = Math.PI / 4;
    puffs.forEach(([x, y, z], i) => {
      const m = new THREE.Mesh(sharedGeos[i], materials.cloudMaterial);
      m.position.set(x, y, z);
      m.scale.set(1.15, 0.78, 0.9);
      m.raycast = NOOP_RAYCAST;
      const outline = attachOutline(m, materials.outlineMaterial);
      outline.renderOrder = -1;
      node.add(m);
    });
    group.add(node);
    clouds.push({ node, base, baseScale: s.baseScale, phase: s.phase });
  }

  let currentScale = 0.72;
  let driftPhase = 0;
  const rightDir = isoPos(1, 0, 0).normalize();

  return {
    group,
    setAppearance(opacity: number, scale: number, tintHex: string) {
      materials.setAppearance(opacity, tintHex);
      currentScale = scale;
      for (const c of clouds) {
        c.node.scale.setScalar(c.baseScale * currentScale);
      }
      group.visible = opacity > 0.02;
    },
    step(dtSeconds: number, windStrength: number) {
      driftPhase += dtSeconds * (0.28 + Math.max(0, windStrength) * 0.65);
      const amp = 0.055 + Math.min(1.5, Math.max(0, windStrength)) * 0.04;
      for (const c of clouds) {
        const drift = Math.sin(driftPhase + c.phase) * amp;
        const bob = Math.cos(driftPhase * 1.4 + c.phase) * 0.01;
        c.node.position.copy(c.base).addScaledVector(rightDir, drift);
        c.node.position.y = c.base.y + bob;
      }
    },
    dispose() {
      for (const g of sharedGeos) g.dispose();
      materials.dispose();
    },
  };
}
