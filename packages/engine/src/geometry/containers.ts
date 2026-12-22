import * as THREE from 'three/webgpu';
import type { RoundedBoxContainerSpec, SurfaceDescriptor, TinySceneSpec } from '@tinyverse/schema';
import {
  createManagedMaterial,
  type SharedSceneUniformsHandle,
} from '../materials/index';
import { attachOutline } from './outline';

export interface ResolvedSurfaceMaps {
  wrap?: THREE.Texture | null;
  albedo?: THREE.Texture | null;
  lidTop?: THREE.Texture | null;
  windowMask?: THREE.Texture | null;
  [surfaceId: string]: THREE.Texture | null | undefined;
}

export interface GeometryBuildContext {
  uniforms: SharedSceneUniformsHandle;
  outlineMat: THREE.Material;
}

export interface ContainerMetrics {
  topY: number;
  topRadius: number;
  bottomRadius: number;
  height: number;
  width?: number;
  depth?: number;
  surfaceDescriptors?: SurfaceDescriptor[];
}

/**
 * Computes continuous perimeter arc-length parameter `u in [0, 1)` around a rectangle
 * centered at `(0, 0)` with seam at the rear center `(0, -depth/2)`.
 * Winding runs counter-clockwise from above so `u` increases left-to-right on the front `+Z` face.
 */
function roundedBoxPerimeterU(x: number, z: number, width: number, depth: number): number {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const perimeter = 2 * (width + depth);
  if (perimeter <= 1e-8) return 0.5;

  const scale = Math.max(Math.abs(x) / Math.max(hw, 1e-6), Math.abs(z) / Math.max(hd, 1e-6));
  if (scale < 1e-6) return 0.5;

  const px = x / scale;
  const pz = z / scale;

  let s = 0;
  const rx = Math.abs(px) / Math.max(hw, 1e-6);
  const rz = Math.abs(pz) / Math.max(hd, 1e-6);
  if (rz >= rx) {
    if (pz < 0) {
      // Back face (-Z): seam at x=0 going toward -hw first, returning from +hw to 0.
      s = px <= 0 ? -px : perimeter - px;
    } else {
      // Front face (+Z): x from -hw to +hw (reads left-to-right from +Z camera).
      s = hw + depth + (px + hw);
    }
  } else if (px < 0) {
    // Left face (-X): z from -hd to +hd.
    s = hw + (pz + hd);
  } else {
    // Right face (+X): z from +hd to -hd.
    s = hw + depth + width + (hd - pz);
  }

  const u = s / perimeter;
  return u >= 1 ? u - 1 : u < 0 ? u + 1 : u;
}

function createRoundedRectShape(
  width: number,
  depth: number,
  cornerRadius: number,
  maxRadiusRatio = 0.48,
): THREE.Shape {
  const hw = width * 0.5;
  const hd = depth * 0.5;
  const r = Math.max(0.001, Math.min(cornerRadius, hw * maxRadiusRatio, hd * maxRadiusRatio));
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hd - r);
  shape.absarc(hw - r, hd - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-hw + r, hd);
  shape.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hd + r);
  shape.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

function sanitizeNormals(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute('position');
  if (!pos) return;
  geo.computeVertexNormals();
  const norm = geo.getAttribute('normal');
  if (!norm) return;

  for (let i = 0; i < norm.count; i++) {
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len) || len < 1e-6) {
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      const rLen = Math.hypot(px, pz);
      if (rLen > 1e-6) {
        norm.setXYZ(i, px / rLen, 0, pz / rLen);
      } else {
        norm.setXYZ(i, 0, 1, 0);
      }
    } else if (Math.abs(len - 1) > 1e-4) {
      norm.setXYZ(i, nx / len, ny / len, nz / len);
    }
  }
  norm.needsUpdate = true;
}

function getRoundedBoxCornerRadii(
  width: number,
  depth: number,
  bevel: number,
): { innerCornerR: number; outerCornerR: number } {
  if (bevel > 0) {
    const innerW = Math.max(0.004, width - 2 * bevel);
    const innerD = Math.max(0.004, depth - 2 * bevel);
    const rawInnerR = Math.max(0.002, Math.min(bevel * 0.85, innerW * 0.45, innerD * 0.45));
    const innerCornerR = Math.max(0.001, Math.min(rawInnerR, innerW * 0.24, innerD * 0.24));
    return { innerCornerR, outerCornerR: innerCornerR + bevel };
  }
  const outerCornerR = Math.max(
    0.001,
    Math.min(Math.min(width, depth) * 0.08, width * 0.24, depth * 0.24),
  );
  return { innerCornerR: outerCornerR, outerCornerR };
}

function createBeveledRoundedBoxGeometry(spec: RoundedBoxContainerSpec): THREE.BufferGeometry {
  const { width, depth, height, bevelRadius } = spec;
  const bevel = Math.max(0, Math.min(bevelRadius, width * 0.2, depth * 0.2, height * 0.2));
  const { innerCornerR, outerCornerR } = getRoundedBoxCornerRadii(width, depth, bevel);

  let geo: THREE.BufferGeometry;
  if (bevel > 0) {
    const innerW = Math.max(0.004, width - 2 * bevel);
    const innerD = Math.max(0.004, depth - 2 * bevel);
    const extrudeDepth = Math.max(0.004, height - 2 * bevel);
    const shape = createRoundedRectShape(innerW, innerD, innerCornerR);
    geo = new THREE.ExtrudeGeometry(shape, {
      depth: extrudeDepth,
      steps: 1,
      curveSegments: 8,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 4,
    });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, bevel, 0);
  } else {
    const shape = createRoundedRectShape(width, depth, outerCornerR);
    geo = new THREE.ExtrudeGeometry(shape, {
      depth: height,
      steps: 1,
      curveSegments: 8,
      bevelEnabled: false,
    });
    geo.rotateX(-Math.PI / 2);
  }

  sanitizeNormals(geo);

  // Recompute clean non-stretched UVs: planar [0,1] on flat caps (group 0),
  // seam-unwrapped perimeter wrap around the vertical walls and bevel bands (group 1).
  const pos = geo.getAttribute('position');
  const uvs = new Float32Array(pos.count * 2);

  const capRanges: Array<[number, number]> = [];
  for (const g of geo.groups) {
    if (g.materialIndex === 0) {
      capRanges.push([g.start, g.start + g.count]);
    }
  }
  const isCapVertex = (vertexIdx: number): boolean => {
    for (const [start, end] of capRanges) {
      if (vertexIdx >= start && vertexIdx < end) return true;
    }
    return false;
  };

  for (let i = 0; i + 2 < pos.count; i += 3) {
    const isCap = isCapVertex(i);

    if (isCap) {
      for (let k = 0; k < 3; k++) {
        const idx = i + k;
        const x = pos.getX(idx);
        const z = pos.getZ(idx);
        uvs[idx * 2] = Math.min(1, Math.max(0, (x + width * 0.5) / Math.max(width, 1e-6)));
        uvs[idx * 2 + 1] = Math.min(1, Math.max(0, 1 - (z + depth * 0.5) / Math.max(depth, 1e-6)));
      }
      continue;
    }

    const uTri = [
      roundedBoxPerimeterU(pos.getX(i), pos.getZ(i), width, depth),
      roundedBoxPerimeterU(pos.getX(i + 1), pos.getZ(i + 1), width, depth),
      roundedBoxPerimeterU(pos.getX(i + 2), pos.getZ(i + 2), width, depth),
    ];
    const uSpan = Math.max(uTri[0], uTri[1], uTri[2]) - Math.min(uTri[0], uTri[1], uTri[2]);
    if (uSpan > 0.5) {
      for (let k = 0; k < 3; k++) {
        if (uTri[k] < 0.5) uTri[k] += 1;
      }
    }

    for (let k = 0; k < 3; k++) {
      const idx = i + k;
      uvs[idx * 2] = uTri[k];
      uvs[idx * 2 + 1] = Math.min(1, Math.max(0, pos.getY(idx) / Math.max(height, 1e-6)));
    }
  }

  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildRoundedBoxDecorations(
  boxSpec: RoundedBoxContainerSpec,
  sceneSpec: TinySceneSpec,
  ctx: GeometryBuildContext,
): THREE.Group {
  const deco = new THREE.Group();
  deco.name = 'container_box_details';
  const { width, depth, height, bevelRadius, lidStyle, windowFront } = boxSpec;
  const bevel = Math.max(0, Math.min(bevelRadius, width * 0.2, depth * 0.2, height * 0.2));
  const lidColor = sceneSpec.topper?.color ?? sceneSpec.palette.secondary;
  const accentColor = sceneSpec.palette.accent;

  if (lidStyle === 'flat' || lidStyle === 'tuck_flap' || lidStyle === 'ribbon') {
    const { outerCornerR } = getRoundedBoxCornerRadii(width, depth, bevel);
    const creaseShape = createRoundedRectShape(
      width + 0.002,
      depth + 0.002,
      outerCornerR + 0.001,
      0.98,
    );
    const creaseGeo = new THREE.ExtrudeGeometry(creaseShape, {
      depth: 0.006,
      steps: 1,
      curveSegments: 8,
      bevelEnabled: false,
    });
    creaseGeo.rotateX(-Math.PI / 2);
    creaseGeo.translate(0, -0.003, 0);
    const creaseMat = createManagedMaterial({
      kind: 'toon',
      color: sceneSpec.palette.ink,
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.1,
      paletteRole: 'ink',
    });
    const crease = new THREE.Mesh(creaseGeo, creaseMat);
    crease.name = 'container_lid_crease';
    crease.position.y = height * 0.78;
    deco.add(crease);
  }

  if (lidStyle === 'tuck_flap') {
    const flapGeo = new THREE.BoxGeometry(Math.max(0.06, width - bevel * 2), 0.01, Math.max(0.04, depth * 0.26));
    const flapMat = createManagedMaterial({
      kind: 'toon',
      color: lidColor,
      uniforms: ctx.uniforms,
      paletteRole: sceneSpec.topper?.color ? undefined : 'secondary',
    });
    const flap = new THREE.Mesh(flapGeo, flapMat);
    flap.name = 'container_lid_flap';
    flap.position.set(0, height + 0.004, -depth * 0.28);
    attachOutline(flap, ctx.outlineMat);
    deco.add(flap);
  }

  if (lidStyle === 'ribbon') {
    const ribbonMat = createManagedMaterial({
      kind: 'toon',
      color: accentColor,
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.25,
      paletteRole: 'accent',
    });
    const bandThickness = Math.min(0.036, Math.min(width, depth) * 0.14);

    const bandX = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.006, height + 0.006, bandThickness),
      ribbonMat,
    );
    bandX.name = 'container_ribbon_x';
    bandX.position.y = height * 0.5;
    attachOutline(bandX, ctx.outlineMat);
    deco.add(bandX);

    const bandZ = new THREE.Mesh(
      new THREE.BoxGeometry(bandThickness, height + 0.006, depth + 0.006),
      ribbonMat,
    );
    bandZ.name = 'container_ribbon_z';
    bandZ.position.y = height * 0.5;
    attachOutline(bandZ, ctx.outlineMat);
    deco.add(bandZ);

    const bowGroup = new THREE.Group();
    bowGroup.name = 'container_ribbon_bow';
    bowGroup.position.y = height + 0.014;
    const loopGeo = new THREE.TorusGeometry(0.022, 0.007, 8, 16);
    const loopL = new THREE.Mesh(loopGeo, ribbonMat);
    loopL.position.set(-0.02, 0.008, 0);
    loopL.rotation.z = Math.PI * 0.2;
    attachOutline(loopL, ctx.outlineMat);
    bowGroup.add(loopL);

    const loopR = new THREE.Mesh(loopGeo, ribbonMat);
    loopR.position.set(0.02, 0.008, 0);
    loopR.rotation.z = -Math.PI * 0.2;
    attachOutline(loopR, ctx.outlineMat);
    bowGroup.add(loopR);

    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 10), ribbonMat);
    knot.position.set(0, 0.006, 0);
    attachOutline(knot, ctx.outlineMat);
    bowGroup.add(knot);

    deco.add(bowGroup);
  }

  if (windowFront) {
    const winW = Math.max(0.06, (width - bevel * 2) * 0.72);
    const winH = Math.max(0.06, (height - bevel * 2) * 0.52);
    const winY = height * 0.44;
    const winZ = depth * 0.5 + 0.001;

    const frameGroup = new THREE.Group();
    frameGroup.name = 'container_window_front';
    frameGroup.position.set(0, winY, winZ);

    const glassGeo = new THREE.PlaneGeometry(winW, winH);
    const glassMat = createManagedMaterial({
      kind: 'glass',
      color: sceneSpec.palette.ink,
      uniforms: ctx.uniforms,
      opacity: 0.7,
    });
    const glass = new THREE.Mesh(glassGeo, glassMat);
    glass.name = 'container_window_glass';
    frameGroup.add(glass);

    const border = 0.009;
    const frameMat = createManagedMaterial({
      kind: 'toon',
      color: sceneSpec.palette.secondary,
      uniforms: ctx.uniforms,
      paletteRole: 'secondary',
    });
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(winW + border * 2, border, 0.005), frameMat);
    topBar.position.y = winH * 0.5 + border * 0.5;
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(winW + border * 2, border, 0.005), frameMat);
    botBar.position.y = -winH * 0.5 - border * 0.5;
    const leftBar = new THREE.Mesh(new THREE.BoxGeometry(border, winH, 0.005), frameMat);
    leftBar.position.x = -winW * 0.5 - border * 0.5;
    const rightBar = new THREE.Mesh(new THREE.BoxGeometry(border, winH, 0.005), frameMat);
    rightBar.position.x = winW * 0.5 + border * 0.5;
    frameGroup.add(topBar, botBar, leftBar, rightBar);

    deco.add(frameGroup);
  }

  return deco;
}

/**
 * Builds the primary scene container geometry (`frustum` or true beveled `rounded_box`).
 */
export function buildContainer(
  spec: TinySceneSpec,
  textures: ResolvedSurfaceMaps,
  ctx: GeometryBuildContext,
): { group: THREE.Group; metrics: ContainerMetrics } {
  const group = new THREE.Group();
  group.name = 'container';

  const wrapTex = textures.wrap ?? textures.albedo ?? null;
  const lidTopTex = textures.lidTop ?? null;

  if (spec.container.shape === 'rounded_box') {
    const boxSpec = spec.container;
    const { width, depth, height } = boxSpec;
    if (wrapTex) {
      wrapTex.wrapS = THREE.RepeatWrapping;
      wrapTex.needsUpdate = true;
    }

    const geo = createBeveledRoundedBoxGeometry(boxSpec);
    const sideMat = createManagedMaterial({
      kind: 'toon',
      color: wrapTex ? '#FFFFFF' : spec.palette.primary,
      map: wrapTex,
      uniforms: ctx.uniforms,
      preserveMapBrightness: wrapTex ? 0.74 : 0.16,
      receiveSnow: !wrapTex,
      paletteRole: wrapTex ? undefined : 'primary',
    });
    const topMat = createManagedMaterial({
      kind: 'toon',
      color: lidTopTex ? '#FFFFFF' : spec.topper?.color ?? spec.palette.primary,
      map: lidTopTex,
      uniforms: ctx.uniforms,
      preserveMapBrightness: lidTopTex ? 0.74 : 0.18,
      receiveSnow: true,
      paletteRole: !lidTopTex && !spec.topper?.color ? 'primary' : undefined,
    });

    const mesh = new THREE.Mesh(geo, [topMat, sideMat]);
    mesh.name = 'container_box';
    attachOutline(mesh, ctx.outlineMat);
    group.add(mesh);

    if (boxSpec.lidStyle || boxSpec.windowFront) {
      group.add(buildRoundedBoxDecorations(boxSpec, spec, ctx));
    }

    return {
      group,
      metrics: {
        topY: height,
        topRadius: Math.min(width, depth) * 0.5,
        bottomRadius: Math.min(width, depth) * 0.5,
        height,
        width,
        depth,
        surfaceDescriptors: [
          {
            surfaceId: 'top',
            shape: 'square',
            centerY: height,
            radiusX: width * 0.5,
            radiusZ: depth * 0.5,
          },
        ],
      },
    };
  }

  if (spec.container.shape === 'parametric_tiers') {
    const tiers = spec.container.tiers;
    const surfaceDescriptors: SurfaceDescriptor[] = [];
    let cursorY = 0;
    let maxR = 0;
    let topR = 0;
    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i];
      maxR = Math.max(maxR, tier.radius);
      topR = tier.radius;
      const tierGeo = new THREE.CylinderGeometry(tier.radius, tier.radius, tier.height, 36);
      const tierMat = createManagedMaterial({
        kind: 'toon',
        color: tier.color ?? spec.palette.primary,
        uniforms: ctx.uniforms,
        paletteRole: tier.color ? undefined : 'primary',
      });
      const tierMesh = new THREE.Mesh(tierGeo, tierMat);
      tierMesh.name = `container_tier_${i}`;
      tierMesh.position.y = cursorY + tier.height * 0.5;
      attachOutline(tierMesh, ctx.outlineMat);
      group.add(tierMesh);
      cursorY += tier.height;

      const tierIndexFromTop = tiers.length - 1 - i;
      const upper = tierIndexFromTop > 0 ? tiers[i + 1] : undefined;
      surfaceDescriptors.push({
        surfaceId: `tier_${tierIndexFromTop}`,
        shape: tier.shape ?? 'round',
        centerY: cursorY,
        radiusX: tier.radius,
        radiusZ: tier.radius,
        ...(upper
          ? {
              innerExcludeRadius: upper.radius,
              innerExcludeShape: upper.shape ?? 'round',
            }
          : {}),
      });
    }
    return {
      group,
      metrics: {
        topY: cursorY,
        topRadius: topR,
        bottomRadius: maxR,
        height: cursorY,
        width: maxR * 2,
        depth: maxR * 2,
        surfaceDescriptors,
      },
    };
  }

  if (spec.container.shape === 'custom_glb') {
    const height = spec.container.targetHeight ?? 0.4;
    return {
      group,
      metrics: {
        topY: height,
        topRadius: 0.2,
        bottomRadius: 0.2,
        height,
        width: 0.4,
        depth: 0.4,
        surfaceDescriptors: [
          {
            surfaceId: 'top',
            shape: 'round',
            centerY: height,
            radiusX: 0.2,
            radiusZ: 0.2,
          },
        ],
      },
    };
  }

  const { topRadius, bottomRadius, height, translucent, liquidColor } = spec.container;

  // Inner solid liquid cylinder when cup is translucent (e.g. iced matcha/lemon tea).
  if (translucent) {
    const liqGeo = new THREE.CylinderGeometry(
      topRadius * 0.92,
      bottomRadius * 0.92,
      height * 0.94,
      32,
      1,
      false,
    );
    const liqMat = createManagedMaterial({
      kind: 'toon',
      color: liquidColor ?? spec.palette.primary,
      uniforms: ctx.uniforms,
      preserveMapBrightness: 0.35,
      paletteRole: liquidColor ? undefined : 'primary',
    });
    const liq = new THREE.Mesh(liqGeo, liqMat);
    liq.name = 'container_liquid';
    liq.position.y = height * 0.47;
    group.add(liq);
  }

  // Outer frustum cup body; rotate by -3*PI/4 so u=0.5 faces azimuth +45deg (+X,+Z)
  // and the UV seam u=0/1 sits cleanly on the rear (-X,-Z).
  const cupGeo = new THREE.CylinderGeometry(topRadius, bottomRadius, height, 36, 1, false);
  const cupMat = createManagedMaterial({
    kind: 'toon',
    color: wrapTex ? '#FFFFFF' : spec.palette.primary,
    map: wrapTex,
    uniforms: ctx.uniforms,
    preserveMapBrightness: wrapTex ? 0.78 : 0.2,
    receiveSnow: !wrapTex,
    transparent: translucent,
    depthWrite: true,
    opacity: translucent && !wrapTex ? 0.65 : 1.0,
    paletteRole: wrapTex ? undefined : 'primary',
  });
  const cup = new THREE.Mesh(cupGeo, cupMat);
  cup.name = 'container_cup';
  cup.position.y = height * 0.5;
  cup.rotation.y = (-3 * Math.PI) / 4;
  attachOutline(cup, ctx.outlineMat);
  group.add(cup);

  // Subtle rolled lip torus at top of cup.
  const rimGeo = new THREE.TorusGeometry(topRadius + 0.006, 0.011, 10, 36);
  const rimMat = createManagedMaterial({
    kind: 'toon',
    color: translucent ? '#FAF8F4' : spec.topper?.color ?? spec.palette.secondary,
    uniforms: ctx.uniforms,
    paletteRole: !translucent && !spec.topper?.color ? 'secondary' : undefined,
  });
  const rim = new THREE.Mesh(rimGeo, rimMat);
  rim.name = 'container_rim';
  rim.rotation.x = Math.PI / 2;
  rim.position.y = height;
  attachOutline(rim, ctx.outlineMat);
  group.add(rim);

  return {
    group,
    metrics: {
      topY: height,
      topRadius,
      bottomRadius,
      height,
      width: topRadius * 2,
      depth: topRadius * 2,
      surfaceDescriptors: [
        {
          surfaceId: 'top',
          shape: 'round',
          centerY: height,
          radiusX: topRadius,
          radiusZ: topRadius,
        },
      ],
    },
  };
}
