import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import * as THREE from 'three/webgpu';
import type { BillboardCutoutRig } from '../../cutout/index';

export const CLICK_DRAG_THRESHOLD_PX = 5;
export const MIN_CAMERA_ZOOM = 0.7;
export const MAX_CAMERA_ZOOM = 2.6;
const MAX_GYRO_DEG = 4;

/**
 * Computes clamped orthographic camera zoom from a two-finger pinch gesture.
 */
export function computePinchZoom(
  startZoom: number,
  startDistance: number,
  currentDistance: number,
  minZoom = MIN_CAMERA_ZOOM,
  maxZoom = MAX_CAMERA_ZOOM,
): number {
  const safeStart = Number.isFinite(startZoom) && startZoom > 0 ? startZoom : 1;
  if (
    !Number.isFinite(startDistance) ||
    startDistance < 4 ||
    !Number.isFinite(currentDistance) ||
    currentDistance <= 0
  ) {
    return Math.max(minZoom, Math.min(maxZoom, safeStart));
  }
  const raw = safeStart * (currentDistance / startDistance);
  return Math.max(minZoom, Math.min(maxZoom, raw));
}

/**
 * Bounded ±4 deg spherical parallax offset for mobile device orientation.
 * Subtracted before OrbitControls.update() and re-applied after so tilt never accumulates or drifts.
 */
export class GyroParallax {
  private targetAzDeg = 0;
  private targetElDeg = 0;
  private currentAzDeg = 0;
  private currentElDeg = 0;
  private appliedAzRad = 0;
  private appliedElRad = 0;
  private readonly spherical = new THREE.Spherical();
  private readonly offset = new THREE.Vector3();

  setTargetFromOrientation(gamma: number | null, beta: number | null): void {
    const g = Math.max(-25, Math.min(25, gamma ?? 0));
    const b = Math.max(-25, Math.min(25, (beta ?? 45) - 45));
    this.targetAzDeg = (g / 25) * MAX_GYRO_DEG;
    this.targetElDeg = (b / 25) * MAX_GYRO_DEG;
  }

  reset(): void {
    this.targetAzDeg = 0;
    this.targetElDeg = 0;
    this.currentAzDeg = 0;
    this.currentElDeg = 0;
    this.appliedAzRad = 0;
    this.appliedElRad = 0;
  }

  step(dt: number): void {
    const alpha = 1 - Math.exp(-Math.max(0, dt) * 8);
    this.currentAzDeg = Math.max(
      -MAX_GYRO_DEG,
      Math.min(MAX_GYRO_DEG, this.currentAzDeg + (this.targetAzDeg - this.currentAzDeg) * alpha),
    );
    this.currentElDeg = Math.max(
      -MAX_GYRO_DEG,
      Math.min(MAX_GYRO_DEG, this.currentElDeg + (this.targetElDeg - this.currentElDeg) * alpha),
    );
  }

  getCurrentDeg(): { azDeg: number; elDeg: number } {
    return { azDeg: this.currentAzDeg, elDeg: this.currentElDeg };
  }

  removeFromCamera(cameraPos: THREE.Vector3, target: THREE.Vector3): void {
    if (this.appliedAzRad === 0 && this.appliedElRad === 0) return;
    this.offset.copy(cameraPos).sub(target);
    this.spherical.setFromVector3(this.offset);
    this.spherical.theta -= this.appliedAzRad;
    this.spherical.phi -= this.appliedElRad;
    this.offset.setFromSpherical(this.spherical);
    cameraPos.copy(target).add(this.offset);
    this.appliedAzRad = 0;
    this.appliedElRad = 0;
  }

  applyToCamera(cameraPos: THREE.Vector3, target: THREE.Vector3): void {
    const azRad = THREE.MathUtils.degToRad(this.currentAzDeg);
    const elRad = THREE.MathUtils.degToRad(this.currentElDeg);
    if (azRad === 0 && elRad === 0) return;
    this.offset.copy(cameraPos).sub(target);
    this.spherical.setFromVector3(this.offset);
    const nextPhi = Math.max(0.05, Math.min(Math.PI - 0.05, this.spherical.phi + elRad));
    this.appliedElRad = nextPhi - this.spherical.phi;
    this.appliedAzRad = azRad;
    this.spherical.theta += this.appliedAzRad;
    this.spherical.phi = nextPhi;
    this.offset.setFromSpherical(this.spherical);
    cameraPos.copy(target).add(this.offset);
  }
}

interface ActiveAnim {
  kind: 'bounce' | 'slide' | 'wave';
  elapsed: number;
  duration: number;
  slideCurve?: THREE.CatmullRomCurve3;
  returnPath?: THREE.Vector3[];
  climbDuration?: number;
}

const SLIDE_DOWN_SEC = 0.72;
const SLIDE_SETTLE_SEC = 0.85;
const SLIDE_CLIMB_SEC = 1.45;
const SLIDE_HOP_FALLBACK_SEC = 0.45;
const BOUNCE_SEC = 0.45;
const WAVE_SEC = 0.55;

export class MascotAnimator {
  private active = new Map<string, ActiveAnim>();

  isBusy(id: string): boolean {
    return this.active.has(id);
  }

  trigger(
    rig: BillboardCutoutRig,
    slideCurve: THREE.CatmullRomCurve3 | null,
    returnPath: THREE.Vector3[] | null = null,
  ): boolean {
    if (this.active.has(rig.id)) return false;
    if (rig.action === 'slide' && slideCurve) {
      const hasPath = Array.isArray(returnPath) && returnPath.length >= 2;
      const climbDuration = hasPath ? SLIDE_CLIMB_SEC : SLIDE_HOP_FALLBACK_SEC;
      this.active.set(rig.id, {
        kind: 'slide',
        elapsed: 0,
        duration: SLIDE_DOWN_SEC + SLIDE_SETTLE_SEC + climbDuration,
        slideCurve,
        returnPath: hasPath ? returnPath : undefined,
        climbDuration,
      });
      return true;
    }
    if (rig.action === 'wave') {
      this.active.set(rig.id, { kind: 'wave', elapsed: 0, duration: WAVE_SEC });
      return true;
    }
    this.active.set(rig.id, { kind: 'bounce', elapsed: 0, duration: BOUNCE_SEC });
    return true;
  }

  clear(): void {
    this.active.clear();
  }

  step(dt: number, rigs: BillboardCutoutRig[], cameraWorldPos: THREE.Vector3): void {
    for (const rig of rigs) {
      const worldPos = rig.root.position;
      const dx = cameraWorldPos.x - worldPos.x;
      const dz = cameraWorldPos.z - worldPos.z;
      rig.billboard.rotation.order = 'YXZ';
      rig.billboard.rotation.y = Math.atan2(dx, dz);

      const anim = this.active.get(rig.id);
      if (!anim) continue;

      anim.elapsed += dt;
      if (anim.elapsed >= anim.duration) {
        rig.root.position.copy(rig.basePosition);
        rig.billboard.scale.setScalar(rig.baseScale);
        rig.billboard.rotation.z = 0;
        this.active.delete(rig.id);
        continue;
      }

      if (anim.kind === 'bounce') {
        const t = anim.elapsed / anim.duration;
        const damped = Math.sin(t * Math.PI * 2.5) * Math.exp(-t * 3.5);
        const sy = 1 + damped * 0.34;
        const sx = 1 / Math.sqrt(Math.max(0.6, sy));
        rig.billboard.scale.set(rig.baseScale * sx, rig.baseScale * sy, rig.baseScale * sx);
        rig.billboard.rotation.z = 0;
      } else if (anim.kind === 'wave') {
        const t = anim.elapsed / anim.duration;
        rig.billboard.scale.setScalar(rig.baseScale);
        rig.billboard.rotation.z = Math.sin(t * Math.PI * 4) * Math.exp(-t * 2.2) * 0.22;
      } else if (anim.kind === 'slide' && anim.slideCurve) {
        const slideEnd = anim.slideCurve.getPoint(1);
        const landPt = anim.returnPath ? anim.returnPath[0] : slideEnd;
        if (anim.elapsed <= SLIDE_DOWN_SEC) {
          const u = anim.elapsed / SLIDE_DOWN_SEC;
          const eased = u * u * (1.2 - 0.2 * u);
          rig.root.position.copy(anim.slideCurve.getPoint(Math.min(1, eased)));
          const stretch = 1 + Math.sin(u * Math.PI) * 0.12;
          rig.billboard.scale.set(
            rig.baseScale / Math.sqrt(stretch),
            rig.baseScale * stretch,
            rig.baseScale / Math.sqrt(stretch),
          );
          rig.billboard.rotation.z = Math.sin(u * Math.PI) * -0.14;
        } else if (anim.elapsed <= SLIDE_DOWN_SEC + SLIDE_SETTLE_SEC) {
          const u = (anim.elapsed - SLIDE_DOWN_SEC) / SLIDE_SETTLE_SEC;
          const glide = Math.min(1, u / 0.18);
          rig.root.position.lerpVectors(slideEnd, landPt, glide);
          const squash = -Math.sin(Math.min(1, u * 2.2) * Math.PI * 2) * Math.exp(-u * 4.5);
          const sy = 1 + squash * 0.26;
          const sx = 1 / Math.sqrt(Math.max(0.65, sy));
          rig.billboard.scale.set(rig.baseScale * sx, rig.baseScale * sy, rig.baseScale * sx);
          rig.billboard.rotation.z = Math.sin(u * Math.PI * 4) * Math.exp(-u * 2.2) * 0.14;
        } else if (anim.returnPath) {
          const climbDur = anim.climbDuration ?? SLIDE_CLIMB_SEC;
          const u = Math.min(1, (anim.elapsed - SLIDE_DOWN_SEC - SLIDE_SETTLE_SEC) / climbDur);
          const segCount = anim.returnPath.length - 1;
          const scaled = u * segCount;
          const segIdx = Math.min(segCount - 1, Math.floor(scaled));
          const segU = scaled - segIdx;
          const p0 = anim.returnPath[segIdx];
          const p1 = anim.returnPath[segIdx + 1];
          rig.root.position.lerpVectors(p0, p1, segU);
          rig.root.position.y += Math.sin(segU * Math.PI) * 0.024;
          const hopSy = 1 + Math.sin(segU * Math.PI) * 0.14;
          rig.billboard.scale.set(
            rig.baseScale / Math.sqrt(hopSy),
            rig.baseScale * hopSy,
            rig.baseScale / Math.sqrt(hopSy),
          );
          const waddleSign = segIdx % 2 === 0 ? 1 : -1;
          rig.billboard.rotation.z = Math.sin(segU * Math.PI) * 0.1 * waddleSign;
        } else {
          const climbDur = anim.climbDuration ?? SLIDE_HOP_FALLBACK_SEC;
          const u = Math.min(1, (anim.elapsed - SLIDE_DOWN_SEC - SLIDE_SETTLE_SEC) / climbDur);
          rig.root.position.lerpVectors(slideEnd, rig.basePosition, u);
          rig.root.position.y += Math.sin(u * Math.PI) * 0.14;
          rig.billboard.scale.setScalar(rig.baseScale);
          rig.billboard.rotation.z = 0;
        }
      }
    }
  }
}

export interface InteractionHandlers {
  onClickMascot: (attachmentId: string) => void;
  onClickMoodTarget: () => void;
  onClickSignboard: (sceneId: string) => void;
  onHoverDiorama?: (specId: string | null, clientX?: number, clientY?: number) => void;
  onHoverMove?: (clientX: number, clientY: number) => void;
  onClickDiorama?: (specId: string) => void;
}

export interface PickTargets {
  mascots: THREE.Object3D[];
  moodTargets: THREE.Object3D[];
  moodTargetBoxes?: Array<{ root: THREE.Object3D; localBox: THREE.Box3 }>;
  signboards: Array<{ dioramaId: string; object: THREE.Object3D }>;
  occluders?: THREE.Object3D[];
  dioramas?: Array<{
    specId: string;
    root: THREE.Object3D;
    localBox?: THREE.Box3;
    restingWorldBox?: THREE.Box3;
  }>;
  gridPickingEnabled?: boolean;
}

export function computeNearestOccluderDist(
  raycaster: THREE.Raycaster,
  occluders?: THREE.Object3D[],
): number {
  if (!occluders || occluders.length === 0) return Infinity;
  const hits = raycaster.intersectObjects(occluders, true);
  for (const h of hits) {
    if (!h.object.userData.isOutline) return h.distance;
  }
  return Infinity;
}

export class InteractionController {
  readonly controls: OrbitControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly _worldBox = new THREE.Box3();
  private readonly _hitPoint = new THREE.Vector3();
  private downPos: { x: number; y: number } | null = null;
  private isPointerDown = false;
  private inputLocked = false;
  private isPinching = false;
  private suppressNextTap = false;
  private pinchStartDist: number | null = null;
  private pinchStartZoom = 1;
  private hoveredSpecId: string | null = null;
  private cachedRect: DOMRect | null = null;
  private pendingMove: { x: number; y: number } | null = null;
  private hoverRafId: number | null = null;
  private targets: PickTargets = { mascots: [], moodTargets: [], signboards: [] };
  private readonly gyro = new GyroParallax();
  private gyroEnabled = false;
  private readonly domElement: HTMLCanvasElement;
  private camera: THREE.OrthographicCamera | THREE.PerspectiveCamera;
  private readonly handlers: InteractionHandlers;

  constructor(
    camera: THREE.OrthographicCamera | THREE.PerspectiveCamera,
    domElement: HTMLCanvasElement,
    handlers: InteractionHandlers,
  ) {
    this.camera = camera;
    this.domElement = domElement;
    this.handlers = handlers;

    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.enableZoom = false;
    // OrbitControls sets touchAction='none' inline in its constructor; restore 'pan-y' right after
    // so single-finger vertical touch scrolling works smoothly in street mode.
    this.domElement.style.touchAction = 'pan-y';
    this.controls.minPolarAngle = THREE.MathUtils.degToRad(38);
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(72);
    this.controls.minZoom = MIN_CAMERA_ZOOM;
    this.controls.maxZoom = MAX_CAMERA_ZOOM;
    this.controls.target.set(0, 0.27, 0);
    this.controls.update();
    this.controls.addEventListener('start', this.handleControlStart);

    this.domElement.addEventListener('pointerenter', this.invalidateRect);
    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.domElement.addEventListener('pointermove', this.handlePointerMove);
    this.domElement.addEventListener('pointerleave', this.handlePointerLeave);
    this.domElement.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('wheel', this.handlePinchWheel, { passive: false });
    this.domElement.addEventListener('touchstart', this.handleTouchStart, { passive: false });
    this.domElement.addEventListener('touchmove', this.handleTouchMove, { passive: false });
    this.domElement.addEventListener('touchend', this.handleTouchEnd, { passive: true });
    this.domElement.addEventListener('touchcancel', this.handleTouchEnd, { passive: true });
    this.domElement.addEventListener('gesturestart', this.handleGesture, { passive: false });
    this.domElement.addEventListener('gesturechange', this.handleGesture, { passive: false });
  }

  invalidateRect = (): void => {
    this.cachedRect = null;
  };

  setVerticalScrollPassthrough(enabled: boolean): void {
    this.domElement.style.touchAction = enabled ? 'pan-y' : 'none';
  }

  setInputLocked(locked: boolean): void {
    this.inputLocked = locked;
    this.controls.enabled = !locked;
    if (locked) {
      this.downPos = null;
      this.isPointerDown = false;
      this.pendingMove = null;
      if (this.hoverRafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.hoverRafId);
        this.hoverRafId = null;
      }
      if (this.hoveredSpecId !== null) {
        this.hoveredSpecId = null;
        this.domElement.style.cursor = '';
        this.handlers.onHoverDiorama?.(null);
      }
    }
  }

  syncAfterCameraTeleport(): void {
    const prevDamping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = prevDamping;
  }

  setCamera(camera: THREE.OrthographicCamera | THREE.PerspectiveCamera): void {
    this.camera = camera;
    this.controls.object = camera;
    this.syncAfterCameraTeleport();
  }

  setAutoRotate(enabled: boolean, speed = 0.5): void {
    this.controls.autoRotate = enabled;
    this.controls.autoRotateSpeed = speed;
  }

  setTargets(targets: PickTargets): void {
    this.targets = targets;
    this.cachedRect = null;
    if (!targets.gridPickingEnabled && this.hoveredSpecId !== null) {
      this.hoveredSpecId = null;
      this.domElement.style.cursor = '';
      this.handlers.onHoverDiorama?.(null);
    }
  }

  async setGyroEnabled(enabled: boolean): Promise<boolean> {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return false;
    if (enabled && !this.gyroEnabled) {
      const ctor = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<string>;
      };
      if (typeof ctor.requestPermission === 'function') {
        const res = await ctor.requestPermission();
        if (res !== 'granted') return false;
      }
      window.addEventListener('deviceorientation', this.handleGyro);
      this.gyroEnabled = true;
      return true;
    }
    if (!enabled && this.gyroEnabled) {
      window.removeEventListener('deviceorientation', this.handleGyro);
      this.gyro.removeFromCamera(this.camera.position, this.controls.target);
      this.gyro.reset();
      this.camera.lookAt(this.controls.target);
      this.gyroEnabled = false;
    }
    return this.gyroEnabled;
  }

  update(dt: number): void {
    if (this.gyroEnabled) {
      this.gyro.removeFromCamera(this.camera.position, this.controls.target);
    }
    this.controls.update(dt);
    if (this.gyroEnabled) {
      this.gyro.step(dt);
      this.gyro.applyToCamera(this.camera.position, this.controls.target);
      this.camera.lookAt(this.controls.target);
    }
  }

  private handleControlStart = () => {
    if (this.controls.autoRotate) {
      this.controls.autoRotate = false;
    }
  };

  private handleGyro = (ev: DeviceOrientationEvent) => {
    this.gyro.setTargetFromOrientation(ev.gamma, ev.beta);
  };

  private getCanvasRect(): DOMRect {
    if (!this.cachedRect) {
      this.cachedRect = this.domElement.getBoundingClientRect();
    }
    return this.cachedRect;
  }

  private pickGridDiorama(clientX: number, clientY: number): string | null {
    const list = this.targets.dioramas;
    if (!list || list.length === 0) return null;
    const rect = this.getCanvasRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);

    const ray = this.raycaster.ray;
    const candidates: Array<{
      specId: string;
      root: THREE.Object3D;
      boxDistSq: number;
    }> = [];

    for (const d of list) {
      if (d.restingWorldBox) {
        if (ray.intersectBox(d.restingWorldBox, this._hitPoint)) {
          candidates.push({
            specId: d.specId,
            root: d.root,
            boxDistSq: ray.origin.distanceToSquared(this._hitPoint),
          });
        }
      } else if (d.localBox) {
        this._worldBox.copy(d.localBox);
        this._worldBox.min.x += d.root.position.x;
        this._worldBox.min.z += d.root.position.z;
        this._worldBox.max.x += d.root.position.x;
        this._worldBox.max.z += d.root.position.z;
        if (ray.intersectBox(this._worldBox, this._hitPoint)) {
          candidates.push({
            specId: d.specId,
            root: d.root,
            boxDistSq: ray.origin.distanceToSquared(this._hitPoint),
          });
        }
      } else {
        candidates.push({ specId: d.specId, root: d.root, boxDistSq: 0 });
      }
    }

    if (candidates.length === 0) return null;

    let bestDistSq = Infinity;
    let bestId: string | null = null;
    for (const c of candidates) {
      if (c.root.children.length === 0) {
        if (c.boxDistSq < bestDistSq) {
          bestDistSq = c.boxDistSq;
          bestId = c.specId;
        }
        continue;
      }
      const hits = this.raycaster.intersectObject(c.root, true);
      for (const h of hits) {
        if (h.object.userData.isOutline) continue;
        const distSq = h.distance * h.distance;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestId = c.specId;
        }
        break;
      }
    }
    return bestId;
  }

  private flushHoverPick = () => {
    this.hoverRafId = null;
    const move = this.pendingMove;
    this.pendingMove = null;
    if (!move || !this.targets.gridPickingEnabled || this.isPointerDown || this.inputLocked) return;

    const hitId = this.pickGridDiorama(move.x, move.y);
    if (hitId !== this.hoveredSpecId) {
      this.hoveredSpecId = hitId;
      this.domElement.style.cursor = hitId ? 'pointer' : '';
      this.handlers.onHoverDiorama?.(hitId, move.x, move.y);
    } else if (hitId) {
      this.handlers.onHoverMove?.(move.x, move.y);
    }
  };

  private handlePointerDown = (ev: PointerEvent) => {
    if (this.inputLocked) return;
    this.isPointerDown = true;
    this.cachedRect = null;
    if (this.isPinching) {
      this.downPos = null;
      return;
    }
    this.suppressNextTap = false;
    this.downPos = { x: ev.clientX, y: ev.clientY };
  };

  private handlePointerMove = (ev: PointerEvent) => {
    if (
      ev.pointerType === 'touch' ||
      !this.targets.gridPickingEnabled ||
      this.isPointerDown ||
      this.inputLocked
    ) {
      return;
    }
    this.pendingMove = { x: ev.clientX, y: ev.clientY };
    if (this.hoverRafId === null && typeof requestAnimationFrame === 'function') {
      this.hoverRafId = requestAnimationFrame(this.flushHoverPick);
    }
  };

  private handlePointerLeave = () => {
    this.isPointerDown = false;
    this.pendingMove = null;
    if (this.hoverRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    if (this.hoveredSpecId !== null) {
      this.hoveredSpecId = null;
      this.domElement.style.cursor = '';
      this.handlers.onHoverDiorama?.(null);
    }
  };

  private handlePointerUp = (ev: PointerEvent) => {
    this.isPointerDown = false;
    if (this.inputLocked || this.isPinching || this.suppressNextTap) {
      this.downPos = null;
      if (!this.isPinching) this.suppressNextTap = false;
      return;
    }
    if (!this.downPos) return;
    const dist = Math.hypot(ev.clientX - this.downPos.x, ev.clientY - this.downPos.y);
    this.downPos = null;
    if (dist > CLICK_DRAG_THRESHOLD_PX) return;

    this.cachedRect = null;
    if (this.targets.gridPickingEnabled && this.targets.dioramas?.length) {
      const hitSpecId = this.pickGridDiorama(ev.clientX, ev.clientY);
      if (hitSpecId) {
        this.hoveredSpecId = null;
        this.domElement.style.cursor = '';
        this.handlers.onHoverDiorama?.(null);
        this.handlers.onClickDiorama?.(hitSpecId);
        return;
      }
    }

    const rect = this.getCanvasRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    this.ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);

    const occluderDist = computeNearestOccluderDist(this.raycaster, this.targets.occluders);

    const mascotHits = this.raycaster
      .intersectObjects(this.targets.mascots, true)
      .filter((h) => h.distance <= occluderDist + 0.005);
    if (mascotHits.length > 0) {
      const data = mascotHits[0].object.userData;
      const id = (data.attachmentId ?? data.mascotId) as string | undefined;
      if (id) {
        this.handlers.onClickMascot(id);
        return;
      }
    }

    for (const sb of this.targets.signboards) {
      const sbHits = this.raycaster
        .intersectObject(sb.object, true)
        .filter((h) => h.distance <= occluderDist + 0.005);
      if (sbHits.length > 0) {
        this.handlers.onClickSignboard(sb.dioramaId);
        return;
      }
    }

    if (
      this.targets.moodTargets.length > 0 &&
      this.raycaster.intersectObjects(this.targets.moodTargets, true).length > 0
    ) {
      this.handlers.onClickMoodTarget();
      return;
    }

    if (this.targets.moodTargetBoxes) {
      for (const boxEntry of this.targets.moodTargetBoxes) {
        this._worldBox.copy(boxEntry.localBox).applyMatrix4(boxEntry.root.matrixWorld);
        if (this.raycaster.ray.intersectsBox(this._worldBox)) {
          this.handlers.onClickMoodTarget();
          return;
        }
      }
    }
  };

  private handlePinchWheel = (ev: WheelEvent) => {
    if (!ev.ctrlKey && !ev.metaKey) return;
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.06 : 0.94;
    this.camera.zoom = Math.max(MIN_CAMERA_ZOOM, Math.min(MAX_CAMERA_ZOOM, this.camera.zoom * factor));
    this.camera.updateProjectionMatrix();
  };

  private beginTouchPinch(touches: TouchList): void {
    const t0 = touches[0];
    const t1 = touches[1];
    this.pinchStartDist = Math.max(4, Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY));
    this.pinchStartZoom = this.camera.zoom;
    this.isPinching = true;
    this.suppressNextTap = true;
    this.downPos = null;
    this.controls.autoRotate = false;
    this.controls.enableRotate = false;
  }

  private handleTouchStart = (ev: TouchEvent) => {
    if (ev.touches.length < 2) return;
    ev.preventDefault();
    if (ev.touches.length === 2) {
      this.beginTouchPinch(ev.touches);
    } else {
      this.isPinching = true;
      this.pinchStartDist = null;
      this.suppressNextTap = true;
      this.downPos = null;
      this.controls.enableRotate = false;
    }
  };

  private handleTouchMove = (ev: TouchEvent) => {
    if (!this.isPinching) {
      if (ev.touches.length === 2) {
        ev.preventDefault();
        this.beginTouchPinch(ev.touches);
      }
      return;
    }
    ev.preventDefault();
    if (ev.touches.length === 2 && this.pinchStartDist !== null) {
      const t0 = ev.touches[0];
      const t1 = ev.touches[1];
      const dist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
      this.camera.zoom = computePinchZoom(this.pinchStartZoom, this.pinchStartDist, dist);
      this.camera.updateProjectionMatrix();
    }
  };

  private handleTouchEnd = (ev: TouchEvent) => {
    if (!this.isPinching) return;
    if (ev.touches.length === 2) {
      this.beginTouchPinch(ev.touches);
      return;
    }
    if (ev.touches.length === 1) {
      this.pinchStartDist = null;
      return;
    }
    this.isPinching = false;
    this.pinchStartDist = null;
    this.controls.enableRotate = true;
  };

  private handleGesture = (ev: Event) => {
    ev.preventDefault();
  };

  dispose(): void {
    if (this.hoverRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.hoverRafId);
      this.hoverRafId = null;
    }
    this.controls.removeEventListener('start', this.handleControlStart);
    this.domElement.removeEventListener('pointerenter', this.invalidateRect);
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.domElement.removeEventListener('pointermove', this.handlePointerMove);
    this.domElement.removeEventListener('pointerleave', this.handlePointerLeave);
    this.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('wheel', this.handlePinchWheel);
    this.domElement.removeEventListener('touchstart', this.handleTouchStart);
    this.domElement.removeEventListener('touchmove', this.handleTouchMove);
    this.domElement.removeEventListener('touchend', this.handleTouchEnd);
    this.domElement.removeEventListener('touchcancel', this.handleTouchEnd);
    this.domElement.removeEventListener('gesturestart', this.handleGesture);
    this.domElement.removeEventListener('gesturechange', this.handleGesture);
    this.domElement.style.cursor = '';
    if (this.gyroEnabled && typeof window !== 'undefined') {
      window.removeEventListener('deviceorientation', this.handleGyro);
    }
    this.controls.dispose();
  }
}
