import * as THREE from 'three/webgpu';
import { computeSmoothNormals } from './smoothNormals';

const NOOP_RAYCAST = () => {};

/**
 * Attaches an inverted-hull BackSide outline child sharing the mesh geometry
 * (expanded along `aSmoothNormal`). Disabled for raycasting.
 */
export function attachOutline(mesh: THREE.Mesh, outlineMaterial: THREE.Material): THREE.Mesh {
  if (!mesh.geometry.getAttribute('aSmoothNormal')) {
    computeSmoothNormals(mesh.geometry);
  }
  const hull = new THREE.Mesh(mesh.geometry, outlineMaterial);
  hull.name = `${mesh.name || 'mesh'}_outline`;
  hull.raycast = NOOP_RAYCAST;
  hull.userData.isOutline = true;
  mesh.add(hull);
  return hull;
}
