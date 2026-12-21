import * as THREE from 'three/webgpu';

const QUANT = 10000;
const HALF_RANGE = 65536;
const STRIDE_Y = 131072; // 2^17
const STRIDE_X = 17179869184; // 2^34

/**
 * Computes averaged normals grouped by quantized 3D position and writes them to `aSmoothNormal`,
 * keeping the original `normal` attribute intact for crisp hard-edge toon shading.
 */
export function computeSmoothNormals(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return geometry;

  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.getAttribute('normal');
  const count = pos.count;

  // Use numeric keys for standard coordinates (within +-6.55) to avoid thousands of string allocations.
  const bucketMap = new Map<number | string, number>();
  const vertBucket = new Int32Array(count);
  const sumX = new Float32Array(count);
  const sumY = new Float32Array(count);
  const sumZ = new Float32Array(count);
  let bucketCount = 0;

  for (let i = 0; i < count; i++) {
    const qx = Math.round(pos.getX(i) * QUANT);
    const qy = Math.round(pos.getY(i) * QUANT);
    const qz = Math.round(pos.getZ(i) * QUANT);
    const key: number | string =
      qx >= -HALF_RANGE &&
      qx < HALF_RANGE &&
      qy >= -HALF_RANGE &&
      qy < HALF_RANGE &&
      qz >= -HALF_RANGE &&
      qz < HALF_RANGE
        ? (qx + HALF_RANGE) * STRIDE_X + (qy + HALF_RANGE) * STRIDE_Y + (qz + HALF_RANGE)
        : `${qx},${qy},${qz}`;

    let idx = bucketMap.get(key);
    if (idx === undefined) {
      idx = bucketCount++;
      bucketMap.set(key, idx);
    }
    vertBucket[i] = idx;

    const nx = norm ? norm.getX(i) : 0;
    const ny = norm ? norm.getY(i) : 0;
    const nz = norm ? norm.getZ(i) : 0;
    sumX[idx] += Number.isFinite(nx) ? nx : 0;
    sumY[idx] += Number.isFinite(ny) ? ny : 0;
    sumZ[idx] += Number.isFinite(nz) ? nz : 0;
  }

  for (let b = 0; b < bucketCount; b++) {
    const len = Math.hypot(sumX[b], sumY[b], sumZ[b]);
    if (len > 1e-8) {
      const inv = 1 / len;
      sumX[b] *= inv;
      sumY[b] *= inv;
      sumZ[b] *= inv;
    } else {
      sumX[b] = 0;
      sumY[b] = 1;
      sumZ[b] = 0;
    }
  }

  const smoothArr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const b = vertBucket[i];
    const o = i * 3;
    smoothArr[o] = sumX[b];
    smoothArr[o + 1] = sumY[b];
    smoothArr[o + 2] = sumZ[b];
  }

  geometry.setAttribute('aSmoothNormal', new THREE.BufferAttribute(smoothArr, 3));
  return geometry;
}
