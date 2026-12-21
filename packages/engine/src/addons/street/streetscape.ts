import * as THREE from 'three/webgpu';
import { DEFAULT_INK, PLINTH_SIZE } from '@tinyverse/schema';
import { attachOutline } from '../../geometry/outline';
import {
  createManagedMaterial,
  createSharedOutlineMaterial,
  type SharedSceneUniformsHandle,
} from '../../materials/index';

export const STREET_ROAD_GAP = 0.36;
export const STREET_PITCH = PLINTH_SIZE + STREET_ROAD_GAP;
export const STREET_PERIMETER = 0.28;

export interface StreetscapeContext {
  uniforms: SharedSceneUniformsHandle;
  inkHex?: string;
}

export interface StreetscapeMetrics {
  cols: number;
  rows: number;
  pitch: number;
  islandWidth: number;
  islandDepth: number;
  roadCentersX: number[];
  roadCentersZ: number[];
}

export function computeStreetscapeMetrics(cols: number, rows: number): StreetscapeMetrics {
  const safeCols = Math.max(1, cols);
  const safeRows = Math.max(1, rows);
  const offsetX = (safeCols - 1) * 0.5;
  const offsetZ = (safeRows - 1) * 0.5;

  const roadCentersX: number[] = [];
  for (let c = 0; c < safeCols - 1; c++) {
    roadCentersX.push((c + 0.5 - offsetX) * STREET_PITCH);
  }
  const roadCentersZ: number[] = [];
  for (let r = 0; r < safeRows - 1; r++) {
    roadCentersZ.push((r + 0.5 - offsetZ) * STREET_PITCH);
  }

  const innerW = safeCols * PLINTH_SIZE + (safeCols - 1) * STREET_ROAD_GAP;
  const innerD = safeRows * PLINTH_SIZE + (safeRows - 1) * STREET_ROAD_GAP;

  return {
    cols: safeCols,
    rows: safeRows,
    pitch: STREET_PITCH,
    islandWidth: innerW + STREET_PERIMETER * 2,
    islandDepth: innerD + STREET_PERIMETER * 2,
    roadCentersX,
    roadCentersZ,
  };
}

function addCartoonTree(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  scale: number,
  foliageHex: string,
  blossomHex: string | null,
  uniforms: SharedSceneUniformsHandle,
  softOutline: THREE.Material,
): void {
  const tree = new THREE.Group();
  tree.name = 'street_tree';
  tree.position.set(x, y, z);
  tree.scale.setScalar(scale);

  const trunkMat = createManagedMaterial({ kind: 'toon', color: '#8A5D3B', uniforms });
  const leafMat = createManagedMaterial({ kind: 'toon', color: foliageHex, uniforms });

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.14, 8), trunkMat);
  trunk.position.y = 0.07;
  attachOutline(trunk, softOutline);
  tree.add(trunk);

  const puffs: Array<[number, number, number, number]> = [
    [0, 0.19, 0, 0.095],
    [-0.055, 0.16, 0.035, 0.068],
    [0.055, 0.165, -0.03, 0.065],
    [0.01, 0.24, 0.02, 0.062],
  ];
  for (const [px, py, pz, r] of puffs) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), leafMat);
    puff.position.set(px, py, pz);
    attachOutline(puff, softOutline);
    tree.add(puff);
  }

  if (blossomHex) {
    const dotMat = createManagedMaterial({
      kind: 'toon',
      color: blossomHex,
      uniforms,
      preserveMapBrightness: 0.45,
    });
    const dots: Array<[number, number, number]> = [
      [-0.05, 0.22, 0.065],
      [0.06, 0.21, 0.05],
      [0.0, 0.27, -0.04],
    ];
    for (const [dx, dy, dz] of dots) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), dotMat);
      dot.position.set(dx, dy, dz);
      tree.add(dot);
    }
  }

  parent.add(tree);
}

function addStreetBush(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  uniforms: SharedSceneUniformsHandle,
  softOutline: THREE.Material,
  berryHex?: string,
): void {
  const bush = new THREE.Group();
  bush.name = 'street_bush';
  bush.position.set(x, y, z);

  const mat = createManagedMaterial({ kind: 'toon', color: '#78C257', uniforms });
  const main = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), mat);
  main.scale.set(1.15, 0.78, 1.05);
  main.position.y = 0.036;
  attachOutline(main, softOutline);
  bush.add(main);

  const side = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 8), mat);
  side.scale.set(1.1, 0.75, 1.0);
  side.position.set(0.042, 0.026, 0.015);
  attachOutline(side, softOutline);
  bush.add(side);

  if (berryHex) {
    const bMat = createManagedMaterial({
      kind: 'toon',
      color: berryHex,
      uniforms,
      preserveMapBrightness: 0.5,
    });
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.013, 6, 6), bMat);
    b.position.set(-0.01, 0.072, 0.02);
    bush.add(b);
  }
  parent.add(bush);
}

function addStreetLamp(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  uniforms: SharedSceneUniformsHandle,
  softOutline: THREE.Material,
): void {
  const lamp = new THREE.Group();
  lamp.name = 'street_lamp';
  lamp.position.set(x, y, z);

  const poleMat = createManagedMaterial({ kind: 'toon', color: '#3E3631', uniforms });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.024, 8), poleMat);
  base.position.y = 0.012;
  lamp.add(base);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.24, 8), poleMat);
  pole.position.y = 0.132;
  attachOutline(pole, softOutline);
  lamp.add(pole);

  const bulbMat = createManagedMaterial({
    kind: 'toon',
    color: '#FFF2B8',
    uniforms,
    preserveMapBrightness: 0.9,
    receiveSnow: false,
    batchGroup: 'street_lamp_bulb',
  });
  const globe = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 10), bulbMat);
  globe.position.y = 0.265;
  attachOutline(globe, softOutline);
  lamp.add(globe);

  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.022, 10), poleMat);
  cap.position.y = 0.296;
  attachOutline(cap, softOutline);
  lamp.add(cap);

  parent.add(lamp);
}

function addParkBench(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  rotY: number,
  uniforms: SharedSceneUniformsHandle,
  softOutline: THREE.Material,
): void {
  const bench = new THREE.Group();
  bench.name = 'street_bench';
  bench.position.set(x, y, z);
  bench.rotation.y = rotY;

  const woodMat = createManagedMaterial({ kind: 'toon', color: '#C98F5B', uniforms });
  const ironMat = createManagedMaterial({ kind: 'toon', color: '#3E3631', uniforms });

  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.014, 0.044), woodMat);
  seat.position.y = 0.032;
  attachOutline(seat, softOutline);
  bench.add(seat);

  const back = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.036, 0.012), woodMat);
  back.position.set(0, 0.056, -0.018);
  back.rotation.x = -0.18;
  attachOutline(back, softOutline);
  bench.add(back);

  for (const lx of [-0.042, 0.042]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.032, 0.038), ironMat);
    leg.position.set(lx, 0.016, 0);
    bench.add(leg);
  }
  parent.add(bench);
}

/**
 * Builds a cohesive floating isometric miniature town island beneath multi-plot Street/Grid mode.
 * Encapsulates zero `three/tsl` imports — all materials route through `createManagedMaterial`.
 */
export function buildStreetscape(
  cols: number,
  rows: number,
  ctx: StreetscapeContext,
): { group: THREE.Group; metrics: StreetscapeMetrics } {
  const metrics = computeStreetscapeMetrics(cols, rows);
  const group = new THREE.Group();
  group.name = 'streetscape';

  const ink = ctx.inkHex ?? DEFAULT_INK;
  const outlineMat = createSharedOutlineMaterial(ink, ctx.uniforms, 0.95);
  const softOutline = createSharedOutlineMaterial(ink, ctx.uniforms, 0.65);

  const { islandWidth, islandDepth, roadCentersX, roadCentersZ } = metrics;
  const deckTopY = -0.058;

  const baseMat = createManagedMaterial({ kind: 'toon', color: '#9F744F', uniforms: ctx.uniforms });
  const baseSlab = new THREE.Mesh(new THREE.BoxGeometry(islandWidth, 0.068, islandDepth), baseMat);
  baseSlab.name = 'street_island_base';
  baseSlab.position.y = deckTopY - 0.034;
  attachOutline(baseSlab, outlineMat);
  group.add(baseSlab);

  const grassMat = createManagedMaterial({ kind: 'toon', color: '#A9DC76', uniforms: ctx.uniforms });
  const grassTop = new THREE.Mesh(
    new THREE.BoxGeometry(islandWidth - 0.03, 0.016, islandDepth - 0.03),
    grassMat,
  );
  grassTop.name = 'street_grass_deck';
  grassTop.position.y = deckTopY + 0.002;
  group.add(grassTop);

  const walkW = islandWidth - STREET_PERIMETER * 1.1;
  const walkD = islandDepth - STREET_PERIMETER * 1.1;
  const sidewalkMat = createManagedMaterial({
    kind: 'toon',
    color: '#EBD7B8',
    uniforms: ctx.uniforms,
  });
  const sidewalk = new THREE.Mesh(new THREE.BoxGeometry(walkW, 0.012, walkD), sidewalkMat);
  sidewalk.name = 'street_sidewalk';
  sidewalk.position.y = deckTopY + 0.006;
  group.add(sidewalk);

  const roadW = STREET_ROAD_GAP - 0.06;
  const asphaltMat = createManagedMaterial({
    kind: 'toon',
    color: '#8C8984',
    uniforms: ctx.uniforms,
  });
  const stripeMat = createManagedMaterial({
    kind: 'toon',
    color: '#FFFDF8',
    uniforms: ctx.uniforms,
    preserveMapBrightness: 0.65,
  });
  const roadTopY = deckTopY + 0.013;

  for (const rx of roadCentersX) {
    const roadLen = islandDepth - 0.14;
    const road = new THREE.Mesh(new THREE.BoxGeometry(roadW, 0.006, roadLen), asphaltMat);
    road.name = 'street_road_v';
    road.position.set(rx, roadTopY, 0);
    group.add(road);

    const dashCount = Math.max(3, Math.floor(roadLen / 0.24));
    for (let i = 0; i < dashCount; i++) {
      const dz = -roadLen * 0.42 + (i / Math.max(1, dashCount - 1)) * (roadLen * 0.84);
      const nearCross = roadCentersZ.some((rz) => Math.abs(dz - rz) < roadW * 0.9);
      if (nearCross) continue;
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.002, 0.075), stripeMat);
      dash.position.set(rx, roadTopY + 0.004, dz);
      group.add(dash);
    }

    for (const endSign of [-1, 1]) {
      const cz = endSign * (roadLen * 0.5 - 0.16);
      for (let s = -2; s <= 2; s++) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.002, 0.095), stripeMat);
        bar.name = 'street_crosswalk';
        bar.position.set(rx + s * 0.052, roadTopY + 0.004, cz);
        group.add(bar);
      }
    }
  }

  for (const rz of roadCentersZ) {
    const roadLen = islandWidth - 0.14;
    const road = new THREE.Mesh(new THREE.BoxGeometry(roadLen, 0.006, roadW), asphaltMat);
    road.name = 'street_road_h';
    road.position.set(0, roadTopY, rz);
    group.add(road);

    const dashCount = Math.max(3, Math.floor(roadLen / 0.24));
    for (let i = 0; i < dashCount; i++) {
      const dx = -roadLen * 0.42 + (i / Math.max(1, dashCount - 1)) * (roadLen * 0.84);
      const nearCross = roadCentersX.some((rx) => Math.abs(dx - rx) < roadW * 0.9);
      if (nearCross) continue;
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.002, 0.018), stripeMat);
      dash.position.set(dx, roadTopY + 0.004, rz);
      group.add(dash);
    }

    for (const rx of roadCentersX) {
      for (const side of [-1, 1]) {
        const cx = rx + side * (roadW * 0.5 + 0.085);
        for (let s = -2; s <= 2; s++) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.002, 0.028), stripeMat);
          bar.name = 'street_crosswalk';
          bar.position.set(cx, roadTopY + 0.004, rz + s * 0.052);
          group.add(bar);
        }
      }
    }
  }

  const propY = deckTopY + 0.01;
  const edgeX = islandWidth * 0.5 - 0.14;
  const edgeZ = islandDepth * 0.5 - 0.14;

  const cornerSpecs: Array<[number, number, number, string, string | null]> = [
    [-edgeX, -edgeZ, 1.05, '#72BE58', '#FFD6E5'],
    [edgeX, -edgeZ, 0.96, '#82CA62', '#FFF3B0'],
    [-edgeX, edgeZ, 0.94, '#6BB552', '#FFD6E5'],
    [edgeX, edgeZ, 1.02, '#7BC75B', '#FFFDF8'],
  ];
  for (const [tx, tz, sc, leaf, blossom] of cornerSpecs) {
    addCartoonTree(group, tx, propY, tz, sc, leaf, blossom, ctx.uniforms, softOutline);
  }

  for (const rx of roadCentersX) {
    addStreetLamp(group, rx + roadW * 0.5 + 0.07, propY, edgeZ, ctx.uniforms, softOutline);
    addStreetLamp(group, rx - roadW * 0.5 - 0.07, propY, -edgeZ, ctx.uniforms, softOutline);
    addStreetBush(group, rx - roadW * 0.5 - 0.08, propY, edgeZ, ctx.uniforms, softOutline, '#FF9EBB');
    addStreetBush(group, rx + roadW * 0.5 + 0.08, propY, -edgeZ, ctx.uniforms, softOutline, '#FFE08A');
  }

  for (const rz of roadCentersZ) {
    addStreetLamp(group, edgeX, propY, rz + roadW * 0.5 + 0.07, ctx.uniforms, softOutline);
    addStreetLamp(group, -edgeX, propY, rz - roadW * 0.5 - 0.07, ctx.uniforms, softOutline);
    addStreetBush(group, edgeX, propY, rz - roadW * 0.5 - 0.08, ctx.uniforms, softOutline, '#FFD6E5');
    addStreetBush(group, -edgeX, propY, rz + roadW * 0.5 + 0.08, ctx.uniforms, softOutline, '#FFF3B0');
  }

  const offsetX = (metrics.cols - 1) * 0.5;
  for (let c = 0; c < metrics.cols; c++) {
    const hx = (c - offsetX) * STREET_PITCH;
    if (c % 2 === 0) {
      addParkBench(group, hx, propY, edgeZ - 0.01, 0, ctx.uniforms, softOutline);
    } else {
      addStreetBush(group, hx - 0.14, propY, edgeZ, ctx.uniforms, softOutline, '#FFE08A');
      addStreetBush(group, hx + 0.14, propY, edgeZ, ctx.uniforms, softOutline, '#FF9EBB');
    }
    addCartoonTree(
      group,
      hx + (c % 2 === 0 ? -0.18 : 0.18),
      propY,
      -edgeZ,
      0.78,
      c % 2 === 0 ? '#7EC85E' : '#6DB854',
      c % 2 === 0 ? '#FFF3B0' : '#FFD6E5',
      ctx.uniforms,
      softOutline,
    );
  }

  return { group, metrics };
}
