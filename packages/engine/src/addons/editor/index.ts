import type { AddonPlugin, DirtyLevel, TinySceneSpec } from '@tinyverse/schema';

export interface EditorAddonContext {
  canvas?: HTMLCanvasElement | null;
  onSelectAttachment?: (attachmentId: string | null) => void;
}

export interface EditorAddonState {
  attached: boolean;
  selectedAttachmentId: string | null;
  dragEnabled: boolean;
  lastSpecId: string | null;
  lastDirty: DirtyLevel | null;
  elapsedSeconds: number;
  disposed: boolean;
}

/**
 * Clean v0.1 contract stub for the interactive surface dragging & gizmo editor addon
 * (planned for v0.2 expansion).
 */
export function createEditorAddon(): AddonPlugin<EditorAddonContext, EditorAddonState> {
  return {
    id: 'editor',
    description:
      'Interactive surface dragging & attachment gizmo addon (v0.1 contract stub for v0.2).',

    attach(_context: EditorAddonContext): EditorAddonState {
      return {
        attached: true,
        selectedAttachmentId: null,
        dragEnabled: false,
        lastSpecId: null,
        lastDirty: null,
        elapsedSeconds: 0,
        disposed: false,
      };
    },

    onSpecChange(state: EditorAddonState, spec: TinySceneSpec, dirty: DirtyLevel): void {
      state.lastSpecId = spec.id;
      state.lastDirty = dirty;
    },

    update(state: EditorAddonState, _dtSeconds: number, elapsedSeconds: number): void {
      state.elapsedSeconds = elapsedSeconds;
    },

    dispose(state: EditorAddonState): void {
      state.attached = false;
      state.selectedAttachmentId = null;
      state.dragEnabled = false;
      state.disposed = true;
    },
  };
}
