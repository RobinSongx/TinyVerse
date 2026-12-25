import * as THREE from 'three/webgpu';
import {
  surfaceUvToNormalized,
  type AddonPlugin,
  type CameraPresetId,
  type DirtyLevel,
  type SurfaceDescriptor,
  type TinySceneSpec,
} from '@tinyverse/schema';
import type {
  EngineAddonHost,
  MountedAttachmentRecord,
  MountedSceneRecord,
} from '../../TinyVerseEngine';
import {
  DRAG_START_PX,
  SurfacePicker,
  TAP_MAX_PX,
  worldPointToSurfaceUv,
  type AttachmentSurfaceTarget,
  type SurfacePickerCallbacks,
  type SurfacePickerOptions,
} from './surfacePicker';

export {
  DRAG_START_PX,
  SurfacePicker,
  TAP_MAX_PX,
  worldPointToSurfaceUv,
  type AttachmentSurfaceTarget,
  type SurfacePickerCallbacks,
  type SurfacePickerOptions,
};

const DEFAULT_SELECTION_RING_COLOR = '#C97B63';
const SELECTION_RING_NAME = 'selection_ring';
const SELECTION_RING_Y_OFFSET = 0.005;

export interface EditorAddonOptions {
  initialDragEnabled?: boolean;
  ringColor?: string;
  onSelectAttachment?: (id: string | null) => void;
  onDragAttachment?: (id: string, surfaceId: string, uv: [number, number]) => void;
  onCommitAttachmentDrag?: (id: string, surfaceId: string, uv: [number, number]) => void;
}

export interface EditorAddonState {
  attached: boolean;
  host: EngineAddonHost | null;
  picker: SurfacePicker | null;
  selectionRing: THREE.Mesh | null;
  selectedAttachmentId: string | null;
  dragEnabled: boolean;
  hiddenForSnapshot: boolean;
  ringVisibleBeforeSnapshot: boolean;
  unregisterHooks: (() => void) | null;
  lastSpecId: string | null;
  lastDirty: DirtyLevel | null;
  elapsedSeconds: number;
  disposed: boolean;
}

export interface EditorAddon extends AddonPlugin<EngineAddonHost, EditorAddonState> {
  selectAttachment(id: string | null): void;
  getSelectedAttachmentId(): string | null;
  setDragEnabled(enabled: boolean): void;
  setCameraPreset(preset: CameraPresetId, immediate?: boolean): void;
  updateSelectedRing(): void;
  dispose(state?: EditorAddonState): void;
}

function createSelectionRingMesh(color: string): THREE.Mesh {
  const geo = new THREE.RingGeometry(0.15, 0.185, 48);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicNodeMaterial({
    color: new THREE.Color(color),
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(geo, mat);
  ring.name = SELECTION_RING_NAME;
  ring.position.y = SELECTION_RING_Y_OFFSET;
  ring.visible = false;
  ring.raycast = () => {};
  return ring;
}

function findMountedAttachment(
  host: EngineAddonHost,
  attachmentId: string,
): { record: MountedSceneRecord; attachment: MountedAttachmentRecord } | null {
  for (const record of host.getMounted()) {
    const attachment = record.attachmentsById.get(attachmentId);
    if (attachment) {
      return { record, attachment };
    }
  }
  return null;
}

function resolveSurfaceForAttachment(
  host: EngineAddonHost,
  record: MountedSceneRecord,
  attachment: MountedAttachmentRecord,
): SurfaceDescriptor | null {
  const descriptors = host.getSurfaceDescriptors(record.spec.id);
  if (descriptors.length === 0) return null;
  if (attachment.spec.anchor.mode === 'surface') {
    const targetId = attachment.spec.anchor.surfaceId;
    const match = descriptors.find((d) => d.surfaceId === targetId);
    if (match) return match;
  }
  return descriptors[0];
}

/**
 * Interactive surface editing addon featuring shape- and ledge-clamped surface raycast
 * dragging, multi-touch safe gesture arbitration, a non-pickable snapshot-safe selection
 * ring gizmo, and smooth camera preset transitions.
 */
export function createEditorAddon(options: EditorAddonOptions = {}): EditorAddon {
  let activeState: EditorAddonState | null = null;
  const ringWorldPos = new THREE.Vector3();
  const originPos = new THREE.Vector3();
  const nodeWorldPos = new THREE.Vector3();
  let dragPreview: { id: string; x: number; y: number; z: number; scale: number } | null = null;

  const updateSelectedRingForState = (state: EditorAddonState): void => {
    const ring = state.selectionRing;
    if (!ring || !state.host) return;

    const selectedId = state.selectedAttachmentId;
    if (!selectedId) {
      ring.visible = false;
      if (state.hiddenForSnapshot) {
        state.ringVisibleBeforeSnapshot = false;
      }
      return;
    }

    if (dragPreview && dragPreview.id === selectedId) {
      ring.position.set(dragPreview.x, dragPreview.y + SELECTION_RING_Y_OFFSET, dragPreview.z);
      ring.scale.setScalar(dragPreview.scale);
      if (state.hiddenForSnapshot) {
        state.ringVisibleBeforeSnapshot = true;
        ring.visible = false;
      } else {
        ring.visible = true;
      }
      return;
    }

    const found = findMountedAttachment(state.host, selectedId);
    if (!found) {
      ring.visible = false;
      if (state.hiddenForSnapshot) {
        state.ringVisibleBeforeSnapshot = false;
      }
      return;
    }

    found.record.root.updateMatrixWorld(true);
    found.attachment.node.getWorldPosition(ringWorldPos);
    ring.position.set(
      ringWorldPos.x,
      ringWorldPos.y + SELECTION_RING_Y_OFFSET,
      ringWorldPos.z,
    );
    const scale = Number.isFinite(found.attachment.spec.transform?.scale)
      ? Math.max(0.1, found.attachment.spec.transform!.scale!)
      : Math.max(0.1, found.attachment.node.scale.x || 1);
    ring.scale.setScalar(scale);

    if (state.hiddenForSnapshot) {
      state.ringVisibleBeforeSnapshot = true;
      ring.visible = false;
    } else {
      ring.visible = true;
    }
  };

  const applySelection = (state: EditorAddonState, id: string | null): void => {
    dragPreview = null;
    state.selectedAttachmentId = id;
    updateSelectedRingForState(state);
    options.onSelectAttachment?.(id);
  };

  const disposeState = (state: EditorAddonState): void => {
    if (state.disposed) return;
    state.disposed = true;
    state.attached = false;
    dragPreview = null;

    state.picker?.dispose();
    state.picker = null;

    state.unregisterHooks?.();
    state.unregisterHooks = null;

    if (state.selectionRing) {
      state.host?.scene.remove(state.selectionRing);
      state.selectionRing.geometry.dispose();
      const mats = Array.isArray(state.selectionRing.material)
        ? state.selectionRing.material
        : [state.selectionRing.material];
      for (const mat of mats) mat.dispose();
      state.selectionRing = null;
    }

    state.selectedAttachmentId = null;
    state.dragEnabled = false;
    state.hiddenForSnapshot = false;
    state.ringVisibleBeforeSnapshot = false;
    if (activeState === state) {
      activeState = null;
    }
  };

  return {
    id: 'editor',
    description:
      'Interactive surface raycast dragging, ledge clamping, selection ring gizmo, and camera presets.',

    attach(host: EngineAddonHost): EditorAddonState {
      const selectionRing = host?.scene
        ? createSelectionRingMesh(options.ringColor ?? DEFAULT_SELECTION_RING_COLOR)
        : null;
      if (selectionRing) {
        host.scene.add(selectionRing);
      }

      const state: EditorAddonState = {
        attached: true,
        host: host ?? null,
        picker: null,
        selectionRing,
        selectedAttachmentId: null,
        dragEnabled: options.initialDragEnabled ?? true,
        hiddenForSnapshot: false,
        ringVisibleBeforeSnapshot: false,
        unregisterHooks: null,
        lastSpecId: null,
        lastDirty: null,
        elapsedSeconds: 0,
        disposed: false,
      };
      activeState = state;

      if (host?.canvas) {
        state.picker = new SurfacePicker({
          canvas: host.canvas,
          getCamera: () => host.camera,
          setControlsEnabled: (enabled) => {
            host.setControlsEnabled?.(enabled);
          },
          getPickRoots: () => {
            const mounted = host.getMounted();
            const roots: THREE.Object3D[] = [];
            const stopBoundaries = new Set<THREE.Object3D>();
            for (const record of mounted) {
              record.root.updateMatrixWorld(true);
              roots.push(record.attachmentsGroup);
              stopBoundaries.add(record.attachmentsGroup);
            }
            return { roots, stopBoundaries };
          },
          getSurfaceForAttachment: (id): AttachmentSurfaceTarget | null => {
            const found = findMountedAttachment(host, id);
            if (!found) return null;
            const surface = resolveSurfaceForAttachment(host, found.record, found.attachment);
            if (!surface) return null;
            found.record.root.updateMatrixWorld(true);
            found.record.root.getWorldPosition(originPos);
            found.attachment.node.getWorldPosition(nodeWorldPos);
            return {
              surface,
              origin: originPos.clone(),
              attachmentWorldPos: nodeWorldPos.clone(),
              anchorUv:
                found.attachment.spec.anchor.mode === 'surface'
                  ? found.attachment.spec.anchor.uv
                  : undefined,
            };
          },
          getSelectedId: () => state.selectedAttachmentId,
          isDragEnabled: () => state.dragEnabled,
          callbacks: {
            onSelectAttachment: (id) => {
              applySelection(state, id);
            },
            onDragAttachment: (id, surfaceId, uv) => {
              const found = findMountedAttachment(host, id);
              if (found) {
                const descriptors = host.getSurfaceDescriptors(found.record.spec.id);
                const surface = descriptors.find((d) => d.surfaceId === surfaceId);
                if (surface) {
                  found.record.root.getWorldPosition(originPos);
                  const norm = surfaceUvToNormalized(uv);
                  const scale = Number.isFinite(found.attachment.spec.transform?.scale)
                    ? Math.max(0.1, found.attachment.spec.transform!.scale!)
                    : Math.max(0.1, found.attachment.node.scale.x || 1);
                  dragPreview = {
                    id,
                    x: originPos.x + norm.x * surface.radiusX,
                    y: originPos.y + surface.centerY,
                    z: originPos.z + norm.z * surface.radiusZ,
                    scale,
                  };
                  if (state.selectedAttachmentId === id) {
                    updateSelectedRingForState(state);
                  }
                }
              }
              options.onDragAttachment?.(id, surfaceId, uv);
            },
            onCommitAttachmentDrag: (id, surfaceId, uv) => {
              dragPreview = null;
              options.onCommitAttachmentDrag?.(id, surfaceId, uv);
              updateSelectedRingForState(state);
            },
          },
        });
      }

      if (host?.registerAddonHooks) {
        state.unregisterHooks = host.registerAddonHooks({
          onClear: () => {
            state.picker?.abortActiveInteraction();
            dragPreview = null;
            if (state.selectionRing) {
              state.selectionRing.visible = false;
            }
            if (state.hiddenForSnapshot) {
              state.ringVisibleBeforeSnapshot = false;
            }
            if (state.selectedAttachmentId !== null) {
              state.selectedAttachmentId = null;
              options.onSelectAttachment?.(null);
            }
          },
          onBeforeSnapshot: () => {
            if (state.hiddenForSnapshot) return;
            state.hiddenForSnapshot = true;
            if (state.selectionRing) {
              state.ringVisibleBeforeSnapshot = state.selectionRing.visible;
              state.selectionRing.visible = false;
            }
          },
          onAfterSnapshot: () => {
            if (!state.hiddenForSnapshot) return;
            state.hiddenForSnapshot = false;
            if (state.selectionRing) {
              if (state.selectedAttachmentId && state.ringVisibleBeforeSnapshot) {
                updateSelectedRingForState(state);
              } else {
                state.selectionRing.visible = state.ringVisibleBeforeSnapshot;
              }
            }
          },
        });
      }

      return state;
    },

    onSpecChange(state: EditorAddonState, spec: TinySceneSpec, dirty: DirtyLevel): void {
      state.lastSpecId = spec.id;
      state.lastDirty = dirty;
      dragPreview = null;
      updateSelectedRingForState(state);
    },

    update(state: EditorAddonState, _dtSeconds: number, elapsedSeconds: number): void {
      state.elapsedSeconds = elapsedSeconds;
      if (state.selectedAttachmentId && !dragPreview) {
        updateSelectedRingForState(state);
      }
    },

    dispose(state?: EditorAddonState): void {
      const target = state ?? activeState;
      if (!target) return;
      disposeState(target);
    },

    selectAttachment(id: string | null): void {
      if (!activeState) return;
      applySelection(activeState, id);
    },

    getSelectedAttachmentId(): string | null {
      return activeState?.selectedAttachmentId ?? null;
    },

    setDragEnabled(enabled: boolean): void {
      if (!activeState) return;
      if (!enabled && activeState.dragEnabled) {
        activeState.picker?.commitActiveInteraction();
      }
      activeState.dragEnabled = enabled;
    },

    setCameraPreset(preset: CameraPresetId, immediate = false): void {
      activeState?.host?.setCameraPreset(preset, immediate);
    },

    updateSelectedRing(): void {
      if (!activeState) return;
      updateSelectedRingForState(activeState);
    },
  };
}
