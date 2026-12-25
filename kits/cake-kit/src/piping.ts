import * as THREE from 'three/webgpu';
import {
  computeTierLayout,
  createDripGanacheMaterial,
  createHeartShape,
  createPearlMaterial,
  createPipingMaterial,
  createSatinRibbonMaterial,
  type EngineBuildContext,
  type EngineTopperFactory,
  type PerimeterSample,
  type TierLayout,
  type TierMetric,
  sampleTierPerimeter,
} from '@tinyverse/engine';
import type { ContainerSpec, TierShape, TopperSpec } from '@tinyverse/schema';

const HEX_COLOR_RE = /^#(?:[0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/;

function resolveHex(candidate: string | undefined, fallback: string): string {
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (HEX_COLOR_RE.test(trimmed)) return trimmed;
  }
  return fallback;
}

function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function estimatePerimeterLength(points: PerimeterSample[]): number {
  let len = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    len += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return len;
}

function createRoundedSquareShape(halfExtent: number, cornerRadius: number): THREE.Shape {
  const hw = Math.max(0.002, halfExtent);
  const r = Math.max(0.001, Math.min(cornerRadius, hw * 0.48));
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hw);
  shape.lineTo(hw - r, -hw);
  shape.absarc(hw - r, -hw + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hw - r);
  shape.absarc(hw - r, hw - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-hw + r, hw);
  shape.absarc(-hw + r, hw - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hw + r);
  shape.absarc(-hw + r, -hw + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

/**
 * Generates a fluted Wilton-style teardrop shell dollop aligned along local +Z,
 * with plump crest near +Z tapering toward -Z.
 */
function createShellDollopGeometry(radialSegments = 14, lengthSegments = 10): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= lengthSegments; i += 1) {
    const u = i / lengthSegments;
    const z = -0.58 + u * 1.1;
    const profile =
      i === 0 || i === lengthSegments
        ? 0
        : Math.pow(Math.sin(Math.PI * u), 0.72) * (0.48 + 0.72 * u);
    const yLift = 0.08 * Math.sin(Math.PI * u);

    for (let j = 0; j <= radialSegments; j += 1) {
      const v = j / radialSegments;
      const theta = v * Math.PI * 2;
      const flute = 1 + 0.16 * Math.cos(8 * theta);
      const r = profile * flute;

      positions.push(Math.cos(theta) * r * 0.56, Math.sin(theta) * r * 0.48 + yLift, z);
      uvs.push(v, u);
    }
  }

  const stride = radialSegments + 1;
  for (let i = 0; i < lengthSegments; i += 1) {
    for (let j = 0; j < radialSegments; j += 1) {
      const a = i * stride + j;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

/**
 * Generates a compact star-tip piping rosette facing local +Z.
 */
function createRosetteGeometry(radialSegments = 16, rings = 5): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= rings; i += 1) {
    const u = i / rings;
    const baseRadius = u === rings ? 0 : Math.sin(u * Math.PI * 0.5) * 0.5;
    const z = (1 - u) * 0.18 + Math.sin(u * Math.PI) * 0.14;

    for (let j = 0; j <= radialSegments; j += 1) {
      const v = j / radialSegments;
      const theta = v * Math.PI * 2;
      const flute = 1 + 0.2 * Math.cos(6 * theta + u * 1.4);
      const r = baseRadius * flute;
      positions.push(Math.cos(theta) * r, Math.sin(theta) * r, z);
      uvs.push(v, u);
    }
  }

  const stride = radialSegments + 1;
  for (let i = 0; i < rings; i += 1) {
    for (let j = 0; j < radialSegments; j += 1) {
      const a = i * stride + j;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildKoreanMinimalPiping(layout: TierLayout, accentColor: string): THREE.Group {
  const group = new THREE.Group();
  group.name = 'piping_korean_minimal';

  const rimMat = createPipingMaterial(accentColor, 0.72);
  const pearlMat = createPearlMaterial('#FFF8EC');
  const pearlGeo = new THREE.SphereGeometry(1, 12, 10);
  const dummy = new THREE.Object3D();

  for (const tier of layout.tiers) {
    const rimRadius = Math.max(0.0045, tier.radius * 0.025);
    const rimPoints = sampleTierPerimeter(tier.shape, tier.radius * 0.94, 72).map(
      (p) => new THREE.Vector3(p.x, tier.topY + rimRadius * 0.3, p.z),
    );
    const curve = new THREE.CatmullRomCurve3(rimPoints, true, 'catmullrom', 0.5);
    const tubeGeo = new THREE.TubeGeometry(curve, 96, rimRadius, 12, true);
    const rimMesh = new THREE.Mesh(tubeGeo, rimMat);
    rimMesh.name = `korean_rim_${tier.indexFromBottom}`;
    rimMesh.castShadow = true;
    rimMesh.receiveShadow = true;
    group.add(rimMesh);

    const pearlCount = Math.min(24, Math.max(16, Math.round(tier.radius * 90)));
    const ring = sampleTierPerimeter(tier.shape, tier.radius, pearlCount * 2);
    const pearls = new THREE.InstancedMesh(pearlGeo, pearlMat, pearlCount);
    pearls.name = `korean_dragees_${tier.indexFromBottom}`;
    pearls.castShadow = true;
    pearls.receiveShadow = true;

    for (let i = 0; i < pearlCount; i += 1) {
      const seed = tier.indexFromBottom * 97 + i * 13.7;
      const jitterIdx = Math.floor((i * 2 + (hash01(seed) > 0.5 ? 1 : 0)) % ring.length);
      const p = ring[jitterIdx];
      const radialFactor = 0.77 + hash01(seed + 4.1) * 0.12;
      const size = tier.radius * (0.015 + hash01(seed + 8.3) * 0.012);

      dummy.position.set(p.x * radialFactor, tier.topY + size * 0.72, p.z * radialFactor);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(size);
      dummy.updateMatrix();
      pearls.setMatrixAt(i, dummy.matrix);
    }
    pearls.instanceMatrix.needsUpdate = true;
    group.add(pearls);
  }

  return group;
}

function buildVintageLambethPiping(layout: TierLayout, accentColor: string): THREE.Group {
  const group = new THREE.Group();
  group.name = 'piping_vintage_lambeth';

  const pipingMat = createPipingMaterial(accentColor, 0.74);
  const shellGeo = createShellDollopGeometry();
  const shellLocalMinY = shellGeo.boundingBox?.min.y ?? -0.48;
  const rosetteGeo = createRosetteGeometry();

  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const upVec = new THREE.Vector3(0, 1, 0);
  const rightVec = new THREE.Vector3();
  const forwardVec = new THREE.Vector3();
  const normalVec = new THREE.Vector3();

  for (const tier of layout.tiers) {
    const sampleRef = sampleTierPerimeter(tier.shape, tier.radius, 96);
    const perimeterLen = estimatePerimeterLength(sampleRef);
    const desiredSpacing = Math.max(0.028, tier.radius * 0.125);
    const shellCount = Math.min(52, Math.max(32, Math.round(perimeterLen / desiredSpacing)));
    const ring = sampleTierPerimeter(tier.shape, tier.radius, shellCount);

    const shellScale = Math.max(0.022, (perimeterLen / shellCount) * 1.18);
    const topRing = new THREE.InstancedMesh(shellGeo, pipingMat, shellCount);
    topRing.name = `lambeth_top_shells_${tier.indexFromBottom}`;
    topRing.castShadow = true;
    topRing.receiveShadow = true;

    const bottomRing = new THREE.InstancedMesh(shellGeo, pipingMat, shellCount);
    bottomRing.name = `lambeth_bottom_shells_${tier.indexFromBottom}`;
    bottomRing.castShadow = true;
    bottomRing.receiveShadow = true;

    const bottomLift = Math.max(0, -shellLocalMinY) * shellScale * 0.9;

    for (let i = 0; i < shellCount; i += 1) {
      const prev = ring[(i - 1 + shellCount) % shellCount];
      const curr = ring[i];
      const next = ring[(i + 1) % shellCount];

      forwardVec.set(next.x - prev.x, 0, next.z - prev.z);
      if (forwardVec.lengthSq() < 1e-8) {
        forwardVec.set(-curr.nz, 0, curr.nx);
      }
      forwardVec.normalize();
      rightVec.crossVectors(upVec, forwardVec).normalize();

      const tilt = 0.12;
      forwardVec.addScaledVector(rightVec, -tilt).normalize();
      rightVec.crossVectors(upVec, forwardVec).normalize();
      basis.makeBasis(rightVec, upVec, forwardVec);
      quat.setFromRotationMatrix(basis);

      pos.set(
        curr.x * 0.955,
        tier.topY + shellScale * 0.24,
        curr.z * 0.955,
      );
      scale.set(shellScale * 0.9, shellScale * 0.85, shellScale * 1.05);
      matrix.compose(pos, quat, scale);
      topRing.setMatrixAt(i, matrix);

      pos.set(
        curr.x + curr.nx * shellScale * 0.24,
        tier.baseY + bottomLift,
        curr.z + curr.nz * shellScale * 0.24,
      );
      scale.set(shellScale * 0.95, shellScale * 0.9, shellScale * 1.08);
      matrix.compose(pos, quat, scale);
      bottomRing.setMatrixAt(i, matrix);
    }

    topRing.instanceMatrix.needsUpdate = true;
    bottomRing.instanceMatrix.needsUpdate = true;
    group.add(topRing, bottomRing);

    const swagCount = tier.radius <= 0.18 ? 6 : 8;
    const samplesPerSwag = 16;
    const swagRing = sampleTierPerimeter(tier.shape, tier.radius, swagCount * samplesPerSwag);
    const swagTubeRadius = Math.max(0.0038, tier.radius * 0.02);
    const anchorY = tier.topY - tier.height * 0.16;

    const rosettes = new THREE.InstancedMesh(rosetteGeo, pipingMat, swagCount);
    rosettes.name = `lambeth_rosettes_${tier.indexFromBottom}`;
    rosettes.castShadow = true;
    rosettes.receiveShadow = true;

    const rosetteScale = swagTubeRadius * 3.4;

    for (let s = 0; s < swagCount; s += 1) {
      const startIdx = s * samplesPerSwag;
      const arcPts: THREE.Vector3[] = [];
      for (let k = 0; k <= samplesPerSwag; k += 1) {
        const ringIdx = (startIdx + k) % swagRing.length;
        const pt = swagRing[ringIdx];
        const frac = k / samplesPerSwag;
        const sagDepth = tier.height * 0.26;
        const sag = sagDepth * Math.sin(Math.PI * frac);
        const outOffset = swagTubeRadius * 1.15;
        arcPts.push(
          new THREE.Vector3(
            pt.x + pt.nx * outOffset,
            anchorY - sag,
            pt.z + pt.nz * outOffset,
          ),
        );
      }

      const curve = new THREE.CatmullRomCurve3(arcPts, false, 'catmullrom', 0.5);
      const swagGeo = new THREE.TubeGeometry(curve, 20, swagTubeRadius, 8, false);
      const swagMesh = new THREE.Mesh(swagGeo, pipingMat);
      swagMesh.name = `lambeth_swag_${tier.indexFromBottom}_${s}`;
      swagMesh.castShadow = true;
      swagMesh.receiveShadow = true;
      group.add(swagMesh);

      const anchor = swagRing[startIdx % swagRing.length];
      normalVec.set(anchor.nx, 0, anchor.nz).normalize();
      rightVec.crossVectors(upVec, normalVec).normalize();
      basis.makeBasis(rightVec, upVec, normalVec);
      quat.setFromRotationMatrix(basis);

      pos.set(
        anchor.x + anchor.nx * (swagTubeRadius * 0.65),
        anchorY + swagTubeRadius * 0.25,
        anchor.z + anchor.nz * (swagTubeRadius * 0.65),
      );
      scale.set(rosetteScale, rosetteScale, rosetteScale);
      matrix.compose(pos, quat, scale);
      rosettes.setMatrixAt(s, matrix);
    }

    rosettes.instanceMatrix.needsUpdate = true;
    group.add(rosettes);
  }

  return group;
}

function buildGanacheCapGeometry(shape: TierShape, radius: number, capHeight: number): THREE.BufferGeometry {
  const capRadius = radius * 0.996;

  if (shape === 'round') {
    return new THREE.CylinderGeometry(capRadius * 0.996, capRadius, capHeight, 64);
  }

  const bevelThickness = capHeight * 0.18;
  const bevelSize = Math.max(0.001, capRadius * 0.008);
  const depth = Math.max(0.0008, capHeight - 2 * bevelThickness);

  const shape2d =
    shape === 'heart'
      ? createHeartShape(capRadius, 128, bevelSize)
      : createRoundedSquareShape(
          Math.max(0.002, capRadius - bevelSize),
          Math.max(0.001, capRadius * 0.18 - bevelSize),
        );

  const geometry = new THREE.ExtrudeGeometry(shape2d, {
    depth,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments: 2,
    curveSegments: shape === 'heart' ? 1 : 8,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, bevelThickness - capHeight / 2, 0);
  geometry.computeVertexNormals();
  return geometry;
}

function buildDripSkirtGeometry(tier: TierMetric, capHeight: number): THREE.BufferGeometry {
  const segU = 128;
  const segV = 6;
  const ring = sampleTierPerimeter(tier.shape, tier.radius, segU);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const lipBridge = tier.radius * 0.015;
  const bulbAmp = tier.radius * 0.019;
  const stemOffset = tier.radius * 0.011;
  const tuckOffset = tier.radius * 0.003;

  for (let u = 0; u <= segU; u += 1) {
    const sampleIdx = u % segU;
    const pt = ring[sampleIdx];
    const theta = (sampleIdx / segU) * Math.PI * 2;

    const rawWave =
      0.5 +
      0.5 *
        (0.52 * Math.sin(theta * 7 + 0.4) +
          0.3 * Math.sin(theta * 11 - 1.1) +
          0.18 * Math.sin(theta * 17 + 2.0));
    const clampedWave = Math.max(0, Math.min(1, rawWave));
    const shaped = Math.pow(clampedWave, 1.3);
    const dripLen = tier.height * (0.15 + 0.43 * shaped);

    for (let v = 0; v <= segV; v += 1) {
      const t = v / segV;
      let x: number;
      let y: number;
      let z: number;

      if (v === 0) {
        x = pt.x * 0.975;
        z = pt.z * 0.975;
        y = tier.topY + capHeight * 0.16;
      } else if (v === 1) {
        x = pt.x + pt.nx * lipBridge;
        z = pt.z + pt.nz * lipBridge;
        y = tier.topY + capHeight * 0.06;
      } else {
        const wallT = (v - 1) / (segV - 1);
        const dropY = wallT * dripLen;
        const bulb = Math.sin(wallT * Math.PI * 0.85) * bulbAmp + (wallT < 0.85 ? stemOffset : tuckOffset);
        const outOffset = v === segV ? tuckOffset : bulb;
        x = pt.x + pt.nx * outOffset;
        z = pt.z + pt.nz * outOffset;
        y = tier.topY - capHeight * 0.12 - dropY;
      }

      positions.push(x, y, z);
      uvs.push(u / segU, t);
    }
  }

  const stride = segV + 1;
  for (let u = 0; u < segU; u += 1) {
    for (let v = 0; v < segV; v += 1) {
      const a = u * stride + v;
      const b = (u + 1) * stride + v;
      const c = a + 1;
      const d = b + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildSatinBow(material: THREE.Material, bowScale: number): THREE.Group {
  const bow = new THREE.Group();
  bow.name = 'satin_ribbon_bow';

  const loopRadius = 0.024 * bowScale;
  for (const dir of [-1, 1]) {
    const loopPts = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(dir * 0.075 * bowScale, 0.068 * bowScale, 0.018 * bowScale),
      new THREE.Vector3(dir * 0.14 * bowScale, 0.025 * bowScale, 0.028 * bowScale),
      new THREE.Vector3(dir * 0.125 * bowScale, -0.042 * bowScale, 0.016 * bowScale),
      new THREE.Vector3(dir * 0.055 * bowScale, -0.028 * bowScale, 0.008 * bowScale),
      new THREE.Vector3(0, 0, 0),
    ];
    const loopCurve = new THREE.CatmullRomCurve3(loopPts, true, 'catmullrom', 0.55);
    const loopGeo = new THREE.TubeGeometry(loopCurve, 32, loopRadius, 12, true);
    loopGeo.scale(1, 1, 0.58);
    const loopMesh = new THREE.Mesh(loopGeo, material);
    loopMesh.castShadow = true;
    loopMesh.receiveShadow = true;
    bow.add(loopMesh);

    const tailPts = [
      new THREE.Vector3(dir * 0.012 * bowScale, -0.015 * bowScale, 0.005 * bowScale),
      new THREE.Vector3(dir * 0.048 * bowScale, -0.095 * bowScale, 0.02 * bowScale),
      new THREE.Vector3(dir * 0.076 * bowScale, -0.175 * bowScale, 0.014 * bowScale),
      new THREE.Vector3(dir * 0.092 * bowScale, -0.24 * bowScale, 0.004 * bowScale),
    ];
    const tailCurve = new THREE.CatmullRomCurve3(tailPts, false, 'catmullrom', 0.5);
    const tailGeo = new THREE.TubeGeometry(tailCurve, 20, 0.02 * bowScale, 10, false);
    tailGeo.scale(1, 1, 0.28);
    const tailMesh = new THREE.Mesh(tailGeo, material);
    tailMesh.castShadow = true;
    tailMesh.receiveShadow = true;
    bow.add(tailMesh);
  }

  const knotGeo = new THREE.SphereGeometry(0.036 * bowScale, 16, 12);
  knotGeo.scale(1.06, 0.88, 0.72);
  const knotMesh = new THREE.Mesh(knotGeo, material);
  knotMesh.castShadow = true;
  knotMesh.receiveShadow = true;
  bow.add(knotMesh);

  return bow;
}

function buildDripRibbonPiping(layout: TierLayout, accentColor: string): THREE.Group {
  const group = new THREE.Group();
  group.name = 'piping_drip_ribbon';

  const ganacheMat = createDripGanacheMaterial(accentColor);
  const ribbonMat = createSatinRibbonMaterial(accentColor);

  for (const tier of layout.tiers) {
    // Keep cap top strictly below inscription clearance (topY + 0.0042 for h = 0.14).
    const capHeight = Math.max(0.0028, tier.height * 0.032);
    const capGeo = buildGanacheCapGeometry(tier.shape, tier.radius, capHeight);
    const capMesh = new THREE.Mesh(capGeo, ganacheMat);
    capMesh.name = `drip_cap_${tier.indexFromBottom}`;
    capMesh.position.y = tier.topY - capHeight * 0.25;
    capMesh.castShadow = true;
    capMesh.receiveShadow = true;
    group.add(capMesh);

    const skirtGeo = buildDripSkirtGeometry(tier, capHeight);
    const skirtMesh = new THREE.Mesh(skirtGeo, ganacheMat);
    skirtMesh.name = `drip_skirt_${tier.indexFromBottom}`;
    skirtMesh.castShadow = true;
    skirtMesh.receiveShadow = true;
    group.add(skirtMesh);

    const isPrimary = tier.indexFromBottom === 0;
    const bowScale =
      Math.min(tier.radius / 0.75, tier.height / 0.54) * (isPrimary ? 1.0 : 0.84);
    const ring = sampleTierPerimeter(tier.shape, tier.radius, 96);

    if (tier.shape === 'heart') {
      const cheekAnchor = ring[Math.round(ring.length * 0.62) % ring.length];
      const bow = buildSatinBow(ribbonMat, bowScale * 0.88);
      bow.position.set(
        cheekAnchor.x + cheekAnchor.nx * 0.012 * bowScale,
        tier.baseY + tier.height * 0.56,
        cheekAnchor.z + cheekAnchor.nz * 0.012 * bowScale,
      );
      bow.rotation.y = Math.atan2(cheekAnchor.nx, cheekAnchor.nz);
      group.add(bow);
    } else {
      const front =
        tier.shape === 'square'
          ? { x: 0, z: tier.radius, nx: 0, nz: 1 }
          : ring.reduce((best, curr) => {
              if (curr.z > best.z + 1e-6) return curr;
              if (Math.abs(curr.z - best.z) <= 1e-6 && Math.abs(curr.x) < Math.abs(best.x)) {
                return curr;
              }
              return best;
            });
      const bow = buildSatinBow(ribbonMat, bowScale);
      bow.position.set(
        front.x,
        tier.baseY + tier.height * 0.58,
        front.z + 0.022 * bowScale,
      );
      group.add(bow);
    }
  }

  return group;
}

function buildPipingForContainer(
  styleId: 'korean_minimal' | 'vintage_lambeth' | 'drip_ribbon',
  spec: TopperSpec,
  container: ContainerSpec,
  _ctx: EngineBuildContext,
): THREE.Group {
  if (container.shape !== 'parametric_tiers' || container.tiers.length === 0) {
    const empty = new THREE.Group();
    empty.name = `piping_${styleId}`;
    return empty;
  }

  const layout = computeTierLayout(container.tiers);
  const accentColor = resolveHex(spec.color, '#F5D5CB');

  switch (styleId) {
    case 'korean_minimal':
      return buildKoreanMinimalPiping(layout, accentColor);
    case 'vintage_lambeth':
      return buildVintageLambethPiping(layout, accentColor);
    case 'drip_ribbon':
      return buildDripRibbonPiping(layout, accentColor);
  }
}

export const CAKE_PIPING_TOPPERS: Record<string, EngineTopperFactory> = {
  korean_minimal: (spec, container, ctx) =>
    buildPipingForContainer('korean_minimal', spec, container, ctx),
  vintage_lambeth: (spec, container, ctx) =>
    buildPipingForContainer('vintage_lambeth', spec, container, ctx),
  drip_ribbon: (spec, container, ctx) =>
    buildPipingForContainer('drip_ribbon', spec, container, ctx),
};
