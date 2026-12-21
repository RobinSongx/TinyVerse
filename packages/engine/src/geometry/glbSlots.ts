import * as THREE from 'three/webgpu';

export interface GlbSlotExtraction {
  /** Slot transforms keyed by ID with the leading `slot_` prefix stripped, expressed in `root` local space. */
  slots: Record<string, THREE.Matrix4>;
  /** Target meshes keyed by ID with the leading `uv_` prefix stripped. */
  uvTargets: Record<string, THREE.Mesh>;
}

const SLOT_PREFIX = 'slot_';
const UV_PREFIX = 'uv_';

/**
 * Discovers named anchor empty nodes (`slot_*`) and replaceable UV target meshes (`uv_*`)
 * inside a loaded GLB hierarchy.
 */
export function extractGlbSlots(root: THREE.Object3D): GlbSlotExtraction {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4();
  if (Math.abs(root.matrixWorld.determinant()) > 1e-12) {
    rootInv.copy(root.matrixWorld).invert();
  }

  const slots: Record<string, THREE.Matrix4> = {};
  const uvTargets: Record<string, THREE.Mesh> = {};

  root.traverse((obj) => {
    if (obj === root || !obj.name) return;

    if (obj.name.startsWith(SLOT_PREFIX)) {
      const slotId = obj.name.slice(SLOT_PREFIX.length);
      if (slotId.length > 0) {
        slots[slotId] = rootInv.clone().multiply(obj.matrixWorld);
      }
      return;
    }

    if (obj instanceof THREE.Mesh && !obj.userData.isOutline && obj.name.startsWith(UV_PREFIX)) {
      const targetId = obj.name.slice(UV_PREFIX.length);
      if (targetId.length > 0) {
        uvTargets[targetId] = obj;
      }
    }
  });

  return { slots, uvTargets };
}
