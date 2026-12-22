import * as THREE from 'three/webgpu';
import type { CameraPresetId } from '@tinyverse/schema';
import { BASE_FRUSTUM_HALF, computeOrthoFrustum } from './reconciler';

export type CameraProjection = 'orthographic' | 'perspective';

export const DEFAULT_PERSPECTIVE_FOV_DEG = 40;
export const DEFAULT_CAMERA_DISTANCE = 8.0;
const MIN_CAMERA_DISTANCE = 0.25;
const MAX_CAMERA_DISTANCE = 40;
const MIN_FOV_DEG = 10;
const MAX_FOV_DEG = 120;
const DEFAULT_TARGET = new THREE.Vector3(0, 0.27, 0);
const DEFAULT_SIZE = new THREE.Vector3(0.6, 0.54, 0.6);

export interface CameraRigOptions {
  projection?: CameraProjection;
  fovDeg?: number;
}

export interface SetProjectionOptions {
  fovDeg?: number;
  target?: THREE.Vector3;
  frustumHalf?: number;
  width?: number;
  height?: number;
}

export interface CameraPresetPose {
  preset: CameraPresetId;
  azimuthRad: number;
  elevationRad: number;
  zoom: number;
  distance: number;
  target: [number, number, number];
}

export interface CameraRig {
  getActiveCamera(): THREE.OrthographicCamera | THREE.PerspectiveCamera;
  getProjection(): CameraProjection;
  setProjection(
    projection: CameraProjection,
    options?: SetProjectionOptions,
  ): THREE.OrthographicCamera | THREE.PerspectiveCamera;
  getFovDeg(): number;
  updateViewport(width: number, height: number, frustumHalf: number): void;
  getCameraDistance(target?: THREE.Vector3): number;
  setCameraDistance(distance: number, target?: THREE.Vector3): void;
  computePresetPose(preset: CameraPresetId, bounds?: THREE.Box3): CameraPresetPose;
}

const PRESET_ANGLES_DEG: Record<CameraPresetId, { azimuth: number; elevation: number }> = {
  hero_45: { azimuth: 45, elevation: 26 },
  front: { azimuth: 0, elevation: 18 },
  top: { azimuth: 0, elevation: 84 },
  back: { azimuth: 180, elevation: 20 },
  iso: { azimuth: 45, elevation: Math.atan(Math.SQRT1_2) * (180 / Math.PI) },
};

function clampFov(fovDeg: number | undefined): number {
  if (typeof fovDeg !== 'number' || !Number.isFinite(fovDeg)) {
    return DEFAULT_PERSPECTIVE_FOV_DEG;
  }
  return Math.max(MIN_FOV_DEG, Math.min(MAX_FOV_DEG, fovDeg));
}

function clampDistance(distance: number): number {
  if (!Number.isFinite(distance)) return DEFAULT_CAMERA_DISTANCE;
  return Math.max(MIN_CAMERA_DISTANCE, Math.min(MAX_CAMERA_DISTANCE, distance));
}

function defaultDirection(): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(45);
  const el = THREE.MathUtils.degToRad(26);
  const horiz = Math.cos(el);
  return new THREE.Vector3(Math.sin(az) * horiz, Math.sin(el), Math.cos(az) * horiz).normalize();
}

function getSafeDirection(fromPos: THREE.Vector3, target: THREE.Vector3): THREE.Vector3 {
  const dir = fromPos.clone().sub(target);
  if (!Number.isFinite(dir.x) || !Number.isFinite(dir.y) || !Number.isFinite(dir.z) || dir.lengthSq() < 1e-8) {
    return defaultDirection();
  }
  return dir.normalize();
}

/**
 * Dual-projection camera rig seamlessly switching between orthographic (diorama default)
 * and perspective (studio/product default) while preserving world direction and vertical framing.
 */
export function createCameraRig(initial: CameraRigOptions = {}): CameraRig {
  let projection: CameraProjection = initial.projection ?? 'orthographic';
  let fovDeg = clampFov(initial.fovDeg);
  let lastWidth = 800;
  let lastHeight = 600;
  let lastFrustumHalf = BASE_FRUSTUM_HALF;
  let orthoDistance = DEFAULT_CAMERA_DISTANCE;
  let perspectiveDistance =
    BASE_FRUSTUM_HALF / Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));

  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const perspective = new THREE.PerspectiveCamera(fovDeg, lastWidth / lastHeight, 0.05, 100);

  const initialDir = defaultDirection();
  ortho.position.copy(DEFAULT_TARGET).addScaledVector(initialDir, orthoDistance);
  ortho.lookAt(DEFAULT_TARGET);
  perspective.position.copy(DEFAULT_TARGET).addScaledVector(initialDir, perspectiveDistance);
  perspective.lookAt(DEFAULT_TARGET);

  const updateViewport = (width: number, height: number, frustumHalf: number): void => {
    const safeW = Math.max(1, Number.isFinite(width) ? width : lastWidth);
    const safeH = Math.max(1, Number.isFinite(height) ? height : lastHeight);
    const safeHalf = Math.max(0.05, Number.isFinite(frustumHalf) ? frustumHalf : lastFrustumHalf);
    lastWidth = safeW;
    lastHeight = safeH;
    lastFrustumHalf = safeHalf;

    const f = computeOrthoFrustum(safeHalf, safeW, safeH);
    ortho.left = f.left;
    ortho.right = f.right;
    ortho.top = f.top;
    ortho.bottom = f.bottom;
    ortho.updateProjectionMatrix();

    perspective.aspect = Math.max(0.25, safeW / safeH);
    perspective.updateProjectionMatrix();
  };

  updateViewport(lastWidth, lastHeight, lastFrustumHalf);

  const getActiveCamera = (): THREE.OrthographicCamera | THREE.PerspectiveCamera => {
    return projection === 'perspective' ? perspective : ortho;
  };

  const getCameraDistance = (target?: THREE.Vector3): number => {
    if (projection === 'perspective' && target) {
      const liveDist = perspective.position.distanceTo(target);
      if (Number.isFinite(liveDist) && liveDist > 1e-4) {
        perspectiveDistance = liveDist;
        return liveDist;
      }
    }
    return projection === 'perspective' ? perspectiveDistance : orthoDistance;
  };

  const setCameraDistance = (distance: number, target: THREE.Vector3 = DEFAULT_TARGET): void => {
    const safeDist = clampDistance(distance);
    const active = getActiveCamera();
    const dir = getSafeDirection(active.position, target);
    active.position.copy(target).addScaledVector(dir, safeDist);
    active.lookAt(target);
    if (projection === 'perspective') {
      perspectiveDistance = safeDist;
    } else {
      orthoDistance = safeDist;
    }
  };

  const setProjection = (
    nextProjection: CameraProjection,
    options: SetProjectionOptions = {},
  ): THREE.OrthographicCamera | THREE.PerspectiveCamera => {
    const target = options.target ?? DEFAULT_TARGET;
    const width = options.width ?? lastWidth;
    const height = options.height ?? lastHeight;
    const frustumHalf = options.frustumHalf ?? lastFrustumHalf;
    updateViewport(width, height, frustumHalf);

    const prevProjection = projection;
    if (options.fovDeg !== undefined) {
      fovDeg = clampFov(options.fovDeg);
      perspective.fov = fovDeg;
      perspective.updateProjectionMatrix();
    }

    if (prevProjection === nextProjection) {
      return getActiveCamera();
    }

    const fromCam = prevProjection === 'perspective' ? perspective : ortho;
    const dir = getSafeDirection(fromCam.position, target);
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));

    if (nextProjection === 'perspective') {
      const orthoSpan = Math.max(0.1, ortho.top - ortho.bottom);
      const visibleHalfH = (orthoSpan * 0.5) / Math.max(0.1, ortho.zoom);
      const nextDist = clampDistance(visibleHalfH / Math.max(1e-4, tanHalfFov));
      perspective.fov = fovDeg;
      perspective.zoom = 1;
      perspective.position.copy(target).addScaledVector(dir, nextDist);
      perspective.lookAt(target);
      perspective.updateProjectionMatrix();
      perspectiveDistance = nextDist;
    } else {
      const curDist = fromCam.position.distanceTo(target);
      const effectiveDist =
        Number.isFinite(curDist) && curDist > 1e-4 ? curDist : perspectiveDistance;
      const visibleHalfH =
        (effectiveDist * tanHalfFov) / Math.max(0.1, perspective.zoom);
      const baseHalfH = Math.max(0.05, computeOrthoFrustum(lastFrustumHalf, lastWidth, lastHeight).top);
      ortho.zoom = Math.max(0.1, baseHalfH / Math.max(0.05, visibleHalfH));
      ortho.position.copy(target).addScaledVector(dir, orthoDistance);
      ortho.lookAt(target);
      ortho.updateProjectionMatrix();
    }

    projection = nextProjection;
    return getActiveCamera();
  };

  const computePresetPose = (preset: CameraPresetId, bounds?: THREE.Box3): CameraPresetPose => {
    const angles = PRESET_ANGLES_DEG[preset] ?? PRESET_ANGLES_DEG.hero_45;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();

    if (bounds && !bounds.isEmpty()) {
      bounds.getCenter(center);
      bounds.getSize(size);
      if (!Number.isFinite(center.x) || !Number.isFinite(center.y) || !Number.isFinite(center.z)) {
        center.copy(DEFAULT_TARGET);
      }
      if (!Number.isFinite(size.x) || !Number.isFinite(size.y) || !Number.isFinite(size.z)) {
        size.copy(DEFAULT_SIZE);
      }
    } else {
      center.copy(DEFAULT_TARGET);
      size.copy(DEFAULT_SIZE);
    }

    const radius = Math.max(0.3, Math.hypot(size.x, size.y, size.z) * 0.5);
    const fitHalf = Math.max(0.45, Math.min(1.2, radius * 0.92));
    const zoom = Math.max(0.75, Math.min(1.8, BASE_FRUSTUM_HALF / fitHalf));
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
    const distance = clampDistance(fitHalf / Math.max(1e-4, tanHalfFov));

    return {
      preset,
      azimuthRad: THREE.MathUtils.degToRad(angles.azimuth),
      elevationRad: THREE.MathUtils.degToRad(angles.elevation),
      zoom,
      distance,
      target: [center.x, center.y, center.z],
    };
  };

  return {
    getActiveCamera,
    getProjection: () => projection,
    setProjection,
    getFovDeg: () => fovDeg,
    updateViewport,
    getCameraDistance,
    setCameraDistance,
    computePresetPose,
  };
}
