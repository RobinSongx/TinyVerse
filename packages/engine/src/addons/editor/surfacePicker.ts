import * as THREE from 'three/webgpu';
import {
  clampPointForTierLedge,
  clampPointToSurfaceShape,
  normalizedToSurfaceUv,
  surfaceUvToNormalized,
  type SurfaceDescriptor,
} from '@tinyverse/schema';

export const DRAG_START_PX = 4;
export const TAP_MAX_PX = 6;
const DEFAULT_OUTER_MARGIN = 0.85;
const UP_VECTOR = new THREE.Vector3(0, 1, 0);

/**
 * Converts a local XZ coordinate on a `SurfaceDescriptor` plane into normalized,
 * shape-clamped `[u, v]` surface anchor coordinates (`uv = [0.5 + x * 0.5, 0.5 + z * 0.5]`).
 * When `innerExcludeRadius` is set (exposed lower-tier ledge), points inside the upper
 * tier footprint are pushed radially outward onto the exposed ledge perimeter.
 */
export function worldPointToSurfaceUv(
  worldX: number,
  worldZ: number,
  surface: SurfaceDescriptor,
): [number, number] {
  if (!Number.isFinite(worldX) || !Number.isFinite(worldZ)) {
    return [0.5, 0.5];
  }
  const safeRx = Number.isFinite(surface.radiusX) ? Math.max(1e-4, surface.radiusX) : 1e-4;
  const safeRz = Number.isFinite(surface.radiusZ) ? Math.max(1e-4, surface.radiusZ) : 1e-4;
  const nx = worldX / safeRx;
  const nz = worldZ / safeRz;

  const outerClamped = clampPointToSurfaceShape(surface.shape, nx, nz, DEFAULT_OUTER_MARGIN);

  const innerRadius = surface.innerExcludeRadius;
  if (innerRadius !== undefined && Number.isFinite(innerRadius) && innerRadius > 0) {
    const innerNorm = innerRadius / Math.min(safeRx, safeRz);
    const innerShape = surface.innerExcludeShape ?? surface.shape;
    if (innerShape === surface.shape) {
      const ledge = clampPointForTierLedge(
        surface.shape,
        DEFAULT_OUTER_MARGIN,
        innerNorm,
        outerClamped.x,
        outerClamped.z,
        0,
      );
      return normalizedToSurfaceUv(ledge.x, ledge.z);
    }

    const effectiveInner = Math.min(innerNorm, DEFAULT_OUTER_MARGIN);
    const pushed = clampPointForTierLedge(
      innerShape,
      Math.max(DEFAULT_OUTER_MARGIN * 2, effectiveInner + 1),
      effectiveInner,
      outerClamped.x,
      outerClamped.z,
      0,
    );
    if (pushed.x !== outerClamped.x || pushed.z !== outerClamped.z) {
      const reClamped = clampPointToSurfaceShape(
        surface.shape,
        pushed.x,
        pushed.z,
        DEFAULT_OUTER_MARGIN,
      );
      return normalizedToSurfaceUv(reClamped.x, reClamped.z);
    }
  }

  return normalizedToSurfaceUv(outerClamped.x, outerClamped.z);
}

export interface AttachmentSurfaceTarget {
  surface: SurfaceDescriptor;
  origin?: THREE.Vector3;
  attachmentWorldPos?: THREE.Vector3;
  anchorUv?: [number, number];
}

export interface SurfacePickerCallbacks {
  onSelectAttachment(id: string | null): void;
  onDragAttachment(id: string, surfaceId: string, uv: [number, number]): void;
  onCommitAttachmentDrag(id: string, surfaceId: string, uv: [number, number]): void;
}

export interface SurfacePickerOptions {
  canvas: HTMLCanvasElement;
  getCamera: () => THREE.Camera;
  setControlsEnabled: (enabled: boolean) => void;
  getPickRoots: () => { roots: THREE.Object3D[]; stopBoundaries?: ReadonlySet<THREE.Object3D> };
  getSurfaceForAttachment: (id: string) => AttachmentSurfaceTarget | null;
  getSelectedId: () => string | null;
  isDragEnabled: () => boolean;
  callbacks: SurfacePickerCallbacks;
}

/**
 * Walks upward from a raycast hit to the highest ancestor carrying a non-empty string
 * `userData.attachmentId` (stopping before `attachmentsGroup` boundaries). This ensures
 * billboard cutouts (whose child sprite mesh carries a namespaced `m1::spec::id`) and
 * multi-mesh procedural/GLB attachments both resolve to the logical `attachment.id`.
 */
function findAttachmentId(
  object: THREE.Object3D | null,
  stopBoundaries?: ReadonlySet<THREE.Object3D>,
): string | null {
  let cursor: THREE.Object3D | null = object;
  let resolved: string | null = null;
  while (cursor && !stopBoundaries?.has(cursor)) {
    const id = cursor.userData?.attachmentId;
    if (typeof id === 'string' && id.length > 0) {
      resolved = id;
    }
    cursor = cursor.parent;
  }
  return resolved;
}

/**
 * Manages pointer selection and horizontal surface dragging of scene attachments
 * over arbitrary `SurfaceDescriptor` planes without fighting OrbitControls camera
 * orbiting or multi-touch pinch zoom.
 */
export class SurfacePicker {
  private readonly canvas: HTMLCanvasElement;
  private readonly releaseTarget: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  private readonly getCamera: () => THREE.Camera;
  private readonly setControlsEnabled: (enabled: boolean) => void;
  private readonly getPickRoots: () => {
    roots: THREE.Object3D[];
    stopBoundaries?: ReadonlySet<THREE.Object3D>;
  };
  private readonly getSurfaceForAttachment: (id: string) => AttachmentSurfaceTarget | null;
  private readonly getSelectedId: () => string | null;
  private readonly isDragEnabled: () => boolean;
  private readonly callbacks: SurfacePickerCallbacks;

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly dragPlane = new THREE.Plane(UP_VECTOR, 0);
  private readonly hitPoint = new THREE.Vector3();

  private readonly activePointers = new Set<number>();
  private activePointerId: number | null = null;
  private downTargetId: string | null = null;
  private downOnBackground = false;
  private downClientX = 0;
  private downClientY = 0;

  private draggingId: string | null = null;
  private hasDragged = false;
  private didLockControls = false;
  private grabOffsetX = 0;
  private grabOffsetZ = 0;
  private lastDragSurfaceId: string | null = null;
  private lastDragUv: [number, number] | null = null;

  constructor(options: SurfacePickerOptions) {
    this.canvas = options.canvas;
    this.releaseTarget = options.canvas.ownerDocument ?? options.canvas;
    this.getCamera = options.getCamera;
    this.setControlsEnabled = options.setControlsEnabled;
    this.getPickRoots = options.getPickRoots;
    this.getSurfaceForAttachment = options.getSurfaceForAttachment;
    this.getSelectedId = options.getSelectedId;
    this.isDragEnabled = options.isDragEnabled;
    this.callbacks = options.callbacks;

    this.canvas.addEventListener('pointerdown', this.handlePointerDown, { capture: true });
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.releaseTarget.addEventListener('pointerup', this.handlePointerUp as EventListener);
    this.releaseTarget.addEventListener('pointercancel', this.handlePointerCancel as EventListener);
  }

  private setControlsLocked(locked: boolean): void {
    if (locked) {
      if (!this.didLockControls) {
        this.didLockControls = true;
        this.setControlsEnabled(false);
      }
    } else if (this.didLockControls) {
      this.didLockControls = false;
      this.setControlsEnabled(true);
    }
  }

  private updateRayFromEvent(event: PointerEvent): boolean {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    this.ndc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const camera = this.getCamera();
    camera.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.ndc, camera);
    return true;
  }

  private releaseCaptureSafely(pointerId: number): void {
    try {
      if (this.canvas.hasPointerCapture?.(pointerId)) {
        this.canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore synthetic events or already-released captures.
    }
  }

  private resetInteraction(pointerIdToRelease: number | null = this.activePointerId): void {
    if (pointerIdToRelease !== null) {
      this.releaseCaptureSafely(pointerIdToRelease);
    }
    this.activePointerId = null;
    this.downTargetId = null;
    this.downOnBackground = false;
    this.draggingId = null;
    this.hasDragged = false;
    this.grabOffsetX = 0;
    this.grabOffsetZ = 0;
    this.lastDragSurfaceId = null;
    this.lastDragUv = null;
    this.setControlsLocked(false);
  }

  private captureGrabOffset(target: AttachmentSurfaceTarget): void {
    const originY = target.origin ? target.origin.y : 0;
    this.dragPlane.set(UP_VECTOR, -(originY + target.surface.centerY));
    if (!this.raycaster.ray.intersectPlane(this.dragPlane, this.hitPoint)) {
      this.grabOffsetX = 0;
      this.grabOffsetZ = 0;
      return;
    }
    if (target.attachmentWorldPos) {
      this.grabOffsetX = target.attachmentWorldPos.x - this.hitPoint.x;
      this.grabOffsetZ = target.attachmentWorldPos.z - this.hitPoint.z;
    } else {
      const originX = target.origin ? target.origin.x : 0;
      const originZ = target.origin ? target.origin.z : 0;
      const norm = surfaceUvToNormalized(target.anchorUv ?? [0.5, 0.5]);
      this.grabOffsetX = originX + norm.x * target.surface.radiusX - this.hitPoint.x;
      this.grabOffsetZ = originZ + norm.z * target.surface.radiusZ - this.hitPoint.z;
    }
  }

  /**
   * Aborts any active interaction without committing pending drag changes and releases locks.
   */
  abortActiveInteraction(): void {
    this.activePointers.clear();
    this.resetInteraction();
  }

  /**
   * Commits any active in-progress drag and resets pointer state & control locks.
   */
  commitActiveInteraction(): void {
    this.commitAndReset();
  }

  private commitAndReset(pointerIdToRelease: number | null = this.activePointerId): void {
    const pendingCommit =
      this.draggingId !== null &&
      this.hasDragged &&
      this.lastDragSurfaceId !== null &&
      this.lastDragUv !== null
        ? {
            id: this.draggingId,
            surfaceId: this.lastDragSurfaceId,
            uv: this.lastDragUv,
          }
        : null;

    this.resetInteraction(pointerIdToRelease);

    if (pendingCommit) {
      this.callbacks.onCommitAttachmentDrag(
        pendingCommit.id,
        pendingCommit.surfaceId,
        pendingCommit.uv,
      );
    }
  }

  private startDragging(attachmentId: string, pointerId: number): void {
    const wasSelected = this.getSelectedId() === attachmentId;
    this.draggingId = attachmentId;
    this.setControlsLocked(true);
    try {
      this.canvas.setPointerCapture?.(pointerId);
    } catch {
      // Ignore if capture is unsupported or unavailable.
    }
    if (!wasSelected) {
      this.callbacks.onSelectAttachment(attachmentId);
    }
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }

    if (!this.updateRayFromEvent(event)) {
      return;
    }

    this.activePointers.add(event.pointerId);
    // Cancel single-pointer interaction as soon as a second pointer joins (e.g. pinch zoom),
    // committing any active drag so position state is never left stranded.
    if (this.activePointers.size > 1) {
      this.commitActiveInteraction();
      return;
    }

    const { roots, stopBoundaries } = this.getPickRoots();
    const hits = roots.length > 0 ? this.raycaster.intersectObjects(roots, true) : [];
    let hitId: string | null = null;
    for (const hit of hits) {
      if (hit.object.userData?.isOutline) continue;
      const candidate = findAttachmentId(hit.object, stopBoundaries);
      if (candidate) {
        hitId = candidate;
        break;
      }
    }

    this.activePointerId = event.pointerId;
    this.downClientX = event.clientX;
    this.downClientY = event.clientY;
    this.hasDragged = false;
    this.lastDragSurfaceId = null;
    this.lastDragUv = null;

    if (hitId) {
      this.downTargetId = hitId;
      this.downOnBackground = false;
      const target = this.isDragEnabled() ? this.getSurfaceForAttachment(hitId) : null;
      if (target) {
        // Stop both bubbling and same-target listeners (e.g. OrbitControls on canvas).
        event.stopImmediatePropagation();
        this.setControlsLocked(true);
        this.captureGrabOffset(target);
        if (hitId === this.getSelectedId()) {
          this.startDragging(hitId, event.pointerId);
        }
      } else {
        this.grabOffsetX = 0;
        this.grabOffsetZ = 0;
      }
    } else {
      this.downTargetId = null;
      this.downOnBackground = true;
    }
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId || this.activePointers.size > 1) {
      return;
    }
    if (!this.isDragEnabled()) {
      return;
    }

    const dist = Math.hypot(
      event.clientX - this.downClientX,
      event.clientY - this.downClientY,
    );

    if (this.downTargetId !== null && this.draggingId === null && dist > DRAG_START_PX) {
      if (!this.getSurfaceForAttachment(this.downTargetId)) {
        return;
      }
      this.startDragging(this.downTargetId, event.pointerId);
    }

    if (this.draggingId === null) {
      return;
    }

    if (!this.hasDragged && dist > DRAG_START_PX) {
      this.hasDragged = true;
    }

    if (!this.hasDragged || !this.updateRayFromEvent(event)) {
      return;
    }

    const target = this.getSurfaceForAttachment(this.draggingId);
    if (!target) {
      this.resetInteraction(event.pointerId);
      return;
    }

    const originX = target.origin ? target.origin.x : 0;
    const originY = target.origin ? target.origin.y : 0;
    const originZ = target.origin ? target.origin.z : 0;
    this.dragPlane.set(UP_VECTOR, -(originY + target.surface.centerY));
    if (!this.raycaster.ray.intersectPlane(this.dragPlane, this.hitPoint)) {
      return;
    }

    const nextUv = worldPointToSurfaceUv(
      this.hitPoint.x + this.grabOffsetX - originX,
      this.hitPoint.z + this.grabOffsetZ - originZ,
      target.surface,
    );
    this.lastDragSurfaceId = target.surface.surfaceId;
    this.lastDragUv = nextUv;
    this.callbacks.onDragAttachment(this.draggingId, target.surface.surfaceId, nextUv);
  };

  private finishPointer(event: PointerEvent, allowTap: boolean): void {
    this.activePointers.delete(event.pointerId);
    if (event.pointerId !== this.activePointerId) {
      return;
    }

    const dist = Math.hypot(
      event.clientX - this.downClientX,
      event.clientY - this.downClientY,
    );
    const dragId = this.draggingId;
    const moved = this.hasDragged;
    const commitSurfaceId = this.lastDragSurfaceId;
    const commitUv = this.lastDragUv;
    const targetId = this.downTargetId;
    const wasBackground = this.downOnBackground;

    this.resetInteraction(event.pointerId);

    if (dragId !== null && moved && commitSurfaceId !== null && commitUv !== null) {
      this.callbacks.onCommitAttachmentDrag(dragId, commitSurfaceId, commitUv);
      return;
    }

    if (!allowTap || dist >= TAP_MAX_PX) {
      return;
    }

    if (targetId !== null) {
      this.callbacks.onSelectAttachment(targetId);
    } else if (wasBackground) {
      this.callbacks.onSelectAttachment(null);
    }
  }

  private readonly handlePointerUp = (event: PointerEvent): void => {
    this.finishPointer(event, true);
  };

  private readonly handlePointerCancel = (event: PointerEvent): void => {
    this.finishPointer(event, false);
  };

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown, { capture: true });
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.releaseTarget.removeEventListener('pointerup', this.handlePointerUp as EventListener);
    this.releaseTarget.removeEventListener(
      'pointercancel',
      this.handlePointerCancel as EventListener,
    );
    this.activePointers.clear();
    this.resetInteraction();
  }
}
