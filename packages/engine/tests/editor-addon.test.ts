import * as THREE from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  PLINTH_SIZE,
  sampleHeartOutline,
  surfaceUvToNormalized,
  type CameraPresetId,
  type SurfaceDescriptor,
  type TinySceneSpec,
} from '@tinyverse/schema';
import { createCameraRig, createTinyVerseEngine, type EngineAddonHost } from '@tinyverse/engine';
import {
  createEditorAddon,
  worldPointToSurfaceUv,
  type EditorAddonOptions,
} from '@tinyverse/engine/addons/editor';
import { createStreetAddon } from '@tinyverse/engine/addons/street';
import { renderSnapshot } from '@tinyverse/engine/export';

function makeCakeSpec(overrides: Partial<TinySceneSpec> = {}): TinySceneSpec {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'cake-editor-001',
    kit: 'cake-kit',
    style: 'studio',
    container: {
      shape: 'parametric_tiers',
      tiers: [
        { radius: 0.5, height: 0.25, shape: 'round', color: '#FFF5EB' },
        { radius: 0.3, height: 0.22, shape: 'round', color: '#FDE8E8' },
      ],
    },
    surfaces: {
      tier_0: { color: '#FDE8E8' },
      tier_1: { color: '#FFF5EB' },
    },
    attachments: [
      {
        id: 'att-top-billboard',
        kind: 'cutout_25d',
        anchor: { mode: 'surface', surfaceId: 'tier_0', uv: [0.5, 0.5] },
        source: { grid: [3, 2], cell: [0, 0] },
        transform: { scale: 1.2 },
        behavior: { style: 'billboard', action: 'bounce' },
      },
      {
        id: 'att-lower-3d',
        kind: 'procedural_3d',
        anchor: { mode: 'surface', surfaceId: 'tier_1', uv: [0.9, 0.5] },
        source: { partId: 'missing_fallback_box' },
        transform: { scale: 0.85 },
      },
    ],
    palette: {
      primary: '#FFF5EB',
      secondary: '#F5D6CE',
      accent: '#C97B63',
      awning: ['#FFFFFF', '#C97B63'],
      ink: '#3A2824',
    },
    environment: {
      mood: 'day',
      weather: 'clear',
      windSpeedKmh: 0,
    },
    ...overrides,
  };
}

function makeSimpleDrinkSpec(id: string): TinySceneSpec {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id,
    kit: 'drink-kit',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.24,
      bottomRadius: 0.17,
      height: 0.42,
      translucent: false,
    },
    surfaces: {
      wrap: { maps: { albedo: null }, color: '#EFE7DB' },
    },
    attachments: [
      {
        id: `${id}-att`,
        kind: 'procedural_3d',
        anchor: { mode: 'slot', slotId: 'door_front' },
        source: { partId: 'missing_fallback_box' },
      },
    ],
    plinth: { style: 'grass_curb', size: PLINTH_SIZE },
    palette: {
      primary: '#EFE7DB',
      secondary: '#C6A27E',
      accent: '#4DA3D9',
      awning: ['#FFFFFF', '#4DA3D9'],
      ink: '#1F1A17',
    },
    environment: {
      mood: 'day',
      weather: 'clear',
      windSpeedKmh: 4,
    },
  };
}

interface FakePointerEvent {
  type: string;
  pointerId: number;
  pointerType: string;
  button: number;
  clientX: number;
  clientY: number;
  cancelable?: boolean;
  defaultPrevented: boolean;
  stopImmediatePropagation: () => void;
  preventDefault: () => void;
  stoppedImmediate: boolean;
}

function makeFakeCanvas(width = 800, height = 600) {
  let rectWidth = width;
  let rectHeight = height;
  const captureListeners = new Map<string, Set<(ev: unknown) => void>>();
  const bubbleListeners = new Map<string, Set<(ev: unknown) => void>>();
  const docListeners = new Map<string, Set<(ev: unknown) => void>>();
  const capturedPointers = new Set<number>();

  const getMap = (opts?: boolean | AddEventListenerOptions | EventListenerOptions) => {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    return capture ? captureListeners : bubbleListeners;
  };

  const makeEvent = (
    type: string,
    init: {
      pointerId?: number;
      pointerType?: string;
      button?: number;
      clientX?: number;
      clientY?: number;
    } = {},
  ): FakePointerEvent => ({
    type,
    pointerId: init.pointerId ?? 1,
    pointerType: init.pointerType ?? 'mouse',
    button: init.button ?? 0,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    defaultPrevented: false,
    stoppedImmediate: false,
    stopImmediatePropagation() {
      this.stoppedImmediate = true;
    },
    preventDefault() {
      this.defaultPrevented = true;
    },
  });

  const dispatchDoc = (
    type: string,
    init: {
      pointerId?: number;
      pointerType?: string;
      button?: number;
      clientX?: number;
      clientY?: number;
    } = {},
  ): FakePointerEvent => {
    const ev = makeEvent(type, init);
    const set = docListeners.get(type);
    if (set) {
      for (const fn of [...set]) {
        fn(ev);
        if (ev.stoppedImmediate) return ev;
      }
    }
    return ev;
  };

  const dispatch = (
    type: string,
    init: {
      pointerId?: number;
      pointerType?: string;
      button?: number;
      clientX?: number;
      clientY?: number;
    } = {},
  ): FakePointerEvent => {
    const ev = makeEvent(type, init);
    const capSet = captureListeners.get(type);
    if (capSet) {
      for (const fn of [...capSet]) {
        fn(ev);
        if (ev.stoppedImmediate) return ev;
      }
    }
    const bubSet = bubbleListeners.get(type);
    if (bubSet) {
      for (const fn of [...bubSet]) {
        fn(ev);
        if (ev.stoppedImmediate) return ev;
      }
    }
    const docSet = docListeners.get(type);
    if (docSet) {
      for (const fn of [...docSet]) {
        fn(ev);
        if (ev.stoppedImmediate) return ev;
      }
    }
    return ev;
  };

  const canvas = {
    tagName: 'CANVAS',
    width,
    height,
    clientWidth: width,
    clientHeight: height,
    style: { touchAction: '', cursor: '' },
    ownerDocument: {
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: unknown) => void) => {
        docListeners.get(type)?.delete(fn);
      },
    },
    addEventListener: (
      type: string,
      fn: (ev: unknown) => void,
      opts?: boolean | AddEventListenerOptions,
    ) => {
      const map = getMap(opts);
      if (!map.has(type)) map.set(type, new Set());
      map.get(type)!.add(fn);
    },
    removeEventListener: (
      type: string,
      fn: (ev: unknown) => void,
      opts?: boolean | EventListenerOptions,
    ) => {
      getMap(opts).get(type)?.delete(fn);
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: rectWidth, height: rectHeight }),
    setPointerCapture: (id: number) => {
      capturedPointers.add(id);
    },
    hasPointerCapture: (id: number) => capturedPointers.has(id),
    releasePointerCapture: (id: number) => {
      capturedPointers.delete(id);
    },
    toBlob: (cb: BlobCallback, type?: string) => {
      cb(new Blob(['png'], { type: type ?? 'image/png' }));
    },
    querySelector: () => null,
    appendChild: () => {},
    getContext: () => ({
      clearRect: () => {},
      fillRect: () => {},
      drawImage: () => {},
      strokeRect: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      arc: () => {},
      roundRect: () => {},
      fill: () => {},
      stroke: () => {},
      clip: () => {},
      save: () => {},
      restore: () => {},
      fillText: () => {},
      measureText: () => ({ width: 20 }),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'round',
      font: '',
      textAlign: 'center',
      textBaseline: 'middle',
      globalAlpha: 1,
    }),
  };

  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    dispatch,
    dispatchDoc,
    setRectSize: (w: number, h: number) => {
      rectWidth = w;
      rectHeight = h;
    },
    hasCapture: (id: number) => capturedPointers.has(id),
    listenerCount: () => {
      let total = 0;
      for (const s of captureListeners.values()) total += s.size;
      for (const s of bubbleListeners.values()) total += s.size;
      for (const s of docListeners.values()) total += s.size;
      return total;
    },
    docListenerCount: () => {
      let total = 0;
      for (const s of docListeners.values()) total += s.size;
      return total;
    },
  };
}

function makeFakeRenderer(renderImpl?: () => void) {
  let pixelRatio = 1;
  let clearAlpha = 0;
  return {
    backend: { isWebGPUBackend: true },
    init: vi.fn(async () => {}),
    render: vi.fn(() => {
      renderImpl?.();
    }),
    setPixelRatio: vi.fn((dpr: number) => {
      pixelRatio = dpr;
    }),
    getPixelRatio: () => pixelRatio,
    setSize: vi.fn(() => {}),
    setClearColor: vi.fn((_color: number, alpha = 0) => {
      clearAlpha = alpha;
    }),
    getClearAlpha: () => clearAlpha,
    dispose: vi.fn(() => {}),
  };
}

function projectToScreen(
  worldPos: THREE.Vector3,
  camera: THREE.Camera,
  width = 800,
  height = 600,
): { x: number; y: number } {
  camera.updateMatrixWorld(true);
  const p = worldPos.clone().project(camera);
  return {
    x: (p.x * 0.5 + 0.5) * width,
    y: (-p.y * 0.5 + 0.5) * height,
  };
}

function isPointInsidePolygon(
  x: number,
  z: number,
  polygon: Array<{ x: number; z: number }>,
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const zi = polygon[i].z;
    const xj = polygon[j].x;
    const zj = polygon[j].z;
    const intersects = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('worldPointToSurfaceUv clamping', () => {
  it('clamps round, square, heart, and exposed lower-tier ledges (including innerExcludeRadius and mixed shapes)', () => {
    // Round surface
    const roundSurface: SurfaceDescriptor = {
      surfaceId: 'tier_0',
      shape: 'round',
      centerY: 0.4,
      radiusX: 0.5,
      radiusZ: 0.5,
    };
    expect(worldPointToSurfaceUv(Number.NaN, 0, roundSurface)).toEqual([0.5, 0.5]);

    const roundIn = worldPointToSurfaceUv(0.1, -0.1, roundSurface);
    const roundInNorm = surfaceUvToNormalized(roundIn);
    expect(roundInNorm.x).toBeCloseTo(0.2, 5);
    expect(roundInNorm.z).toBeCloseTo(-0.2, 5);

    const roundOut = worldPointToSurfaceUv(2.0, 0, roundSurface);
    const roundOutNorm = surfaceUvToNormalized(roundOut);
    expect(Math.hypot(roundOutNorm.x, roundOutNorm.z)).toBeCloseTo(0.85, 5);
    expect(roundOutNorm.x).toBeCloseTo(0.85, 5);
    expect(roundOutNorm.z).toBeCloseTo(0, 5);

    // Square surface allows corners within ±0.85 box (radial > 0.85)
    const squareSurface: SurfaceDescriptor = {
      surfaceId: 'tier_0',
      shape: 'square',
      centerY: 0.4,
      radiusX: 0.5,
      radiusZ: 0.5,
    };
    const sqCorner = worldPointToSurfaceUv(1.0, -1.0, squareSurface);
    const sqCornerNorm = surfaceUvToNormalized(sqCorner);
    expect(sqCornerNorm.x).toBeCloseTo(0.85, 5);
    expect(sqCornerNorm.z).toBeCloseTo(-0.85, 5);

    // Heart surface clamps onto heart contour (cleft at x=0, z<0 is far shallower than 0.85)
    const heartSurface: SurfaceDescriptor = {
      surfaceId: 'tier_0',
      shape: 'heart',
      centerY: 0.4,
      radiusX: 0.5,
      radiusZ: 0.5,
    };
    const heartCleft = worldPointToSurfaceUv(0, -1.5, heartSurface);
    const heartCleftNorm = surfaceUvToNormalized(heartCleft);
    expect(heartCleftNorm.x).toBeCloseTo(0, 4);
    expect(heartCleftNorm.z).toBeLessThan(0);
    expect(Math.abs(heartCleftNorm.z)).toBeLessThan(0.6);

    const heartOutlineScaled = sampleHeartOutline(96).map((pt) => ({
      x: pt.x * 0.8505,
      z: pt.z * 0.8505,
    }));
    const heartDiag = worldPointToSurfaceUv(1.2, 1.2, heartSurface);
    const heartDiagNorm = surfaceUvToNormalized(heartDiag);
    expect(isPointInsidePolygon(heartDiagNorm.x, heartDiagNorm.z, heartOutlineScaled)).toBe(true);

    // Exposed lower-tier round ledge keeps attachments outside upper tier footprint
    const roundLedge: SurfaceDescriptor = {
      surfaceId: 'tier_1',
      shape: 'round',
      centerY: 0.25,
      radiusX: 0.5,
      radiusZ: 0.5,
      innerExcludeRadius: 0.3,
      innerExcludeShape: 'round',
    };
    const ledgeCenter = worldPointToSurfaceUv(0, 0, roundLedge);
    const ledgeCenterNorm = surfaceUvToNormalized(ledgeCenter);
    expect(Math.hypot(ledgeCenterNorm.x, ledgeCenterNorm.z)).toBeGreaterThanOrEqual(0.6 - 1e-4);
    expect(Math.hypot(ledgeCenterNorm.x, ledgeCenterNorm.z)).toBeLessThanOrEqual(0.85 + 1e-4);

    const ledgeInside = worldPointToSurfaceUv(0.1, 0, roundLedge);
    const ledgeInsideNorm = surfaceUvToNormalized(ledgeInside);
    expect(ledgeInsideNorm.x).toBeCloseTo(0.6, 4);
    expect(ledgeInsideNorm.z).toBeCloseTo(0, 4);

    const ledgeOutside = worldPointToSurfaceUv(0.4, 0, roundLedge);
    const ledgeOutsideNorm = surfaceUvToNormalized(ledgeOutside);
    expect(ledgeOutsideNorm.x).toBeCloseTo(0.8, 4);

    // Exposed lower-tier heart ledge pushes interior points outside the inner heart contour
    const heartLedge: SurfaceDescriptor = {
      surfaceId: 'tier_1',
      shape: 'heart',
      centerY: 0.25,
      radiusX: 0.6,
      radiusZ: 0.6,
      innerExcludeRadius: 0.3,
      innerExcludeShape: 'heart',
    };
    const heartLedgePt = worldPointToSurfaceUv(0.05, 0.05, heartLedge);
    const heartLedgeNorm = surfaceUvToNormalized(heartLedgePt);
    const innerHeartPoly = sampleHeartOutline(96).map((pt) => ({
      x: pt.x * 0.499,
      z: pt.z * 0.499,
    }));
    expect(isPointInsidePolygon(heartLedgeNorm.x, heartLedgeNorm.z, innerHeartPoly)).toBe(false);
    expect(isPointInsidePolygon(heartLedgeNorm.x, heartLedgeNorm.z, heartOutlineScaled)).toBe(true);

    // Mixed lower square + upper round: corner (0.55, 0.55) norm is outside circle 0.6 so allowed!
    const mixedLedge: SurfaceDescriptor = {
      surfaceId: 'tier_1',
      shape: 'square',
      centerY: 0.25,
      radiusX: 0.5,
      radiusZ: 0.5,
      innerExcludeRadius: 0.3,
      innerExcludeShape: 'round',
    };
    const mixedCorner = worldPointToSurfaceUv(0.275, 0.275, mixedLedge);
    const mixedCornerNorm = surfaceUvToNormalized(mixedCorner);
    expect(mixedCornerNorm.x).toBeCloseTo(0.55, 4);
    expect(mixedCornerNorm.z).toBeCloseTo(0.55, 4);

    const mixedInside = worldPointToSurfaceUv(0.05, 0, mixedLedge);
    const mixedInsideNorm = surfaceUvToNormalized(mixedInside);
    expect(Math.hypot(mixedInsideNorm.x, mixedInsideNorm.z)).toBeGreaterThanOrEqual(0.6 - 1e-4);
  });
});

describe('createEditorAddon pointer interactions, billboard picking, gizmo, coexistence, and presets', () => {
  it('picks billboard cutout via logical attachmentId (not namespaced child mesh id) and respects 4px/6px thresholds & drag callbacks', async () => {
    const fake = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(fake.canvas, { rendererFactory: () => renderer });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });

    const selectedLog: Array<string | null> = [];
    const dragLog: Array<{ id: string; surfaceId: string; uv: [number, number] }> = [];
    const commitLog: Array<{ id: string; surfaceId: string; uv: [number, number] }> = [];

    const editorOptions: EditorAddonOptions = {
      initialDragEnabled: true,
      onSelectAttachment: (id) => selectedLog.push(id),
      onDragAttachment: (id, surfaceId, uv) => dragLog.push({ id, surfaceId, uv }),
      onCommitAttachmentDrag: (id, surfaceId, uv) => commitLog.push({ id, surfaceId, uv }),
    };
    const editor = createEditorAddon(editorOptions);
    engine.useAddon(editor);

    await engine.init();
    await engine.loadSpec(makeCakeSpec(), { animateEntrance: false });
    engine.setCameraPreset('top', true);

    const record = hostRef!.getMounted()[0];
    const billboardRec = record.attachmentsById.get('att-top-billboard')!;
    // Verify task 2 ledger premise: child sprite mesh has namespaced id, root has logical id
    let foundNamespacedChild = false;
    billboardRec.node.traverse((n) => {
      if (n !== billboardRec.node && typeof n.userData?.attachmentId === 'string') {
        if (n.userData.attachmentId.includes('::')) foundNamespacedChild = true;
      }
    });
    expect(foundNamespacedChild).toBe(true);
    expect(billboardRec.node.userData.attachmentId).toBe('att-top-billboard');

    // Place the billboard right on top surface center and orient toward camera so ray hits plane cleanly
    const targetPos = new THREE.Vector3(0, 0.47, 0);
    billboardRec.node.position.copy(targetPos);
    billboardRec.node.updateMatrixWorld(true);
    // Use front preset so billboard plane faces the camera head-on
    engine.setCameraPreset('front', true);
    hostRef!.orientBillboards(record.rigs, record.root.position, hostRef!.camera.position);
    record.root.updateMatrixWorld(true);
    hostRef!.camera.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(billboardRec.node);
    const hitWorld = box.getCenter(new THREE.Vector3());
    const hitScreen = projectToScreen(hitWorld, hostRef!.camera, 800, 600);

    // Control lock bridge probe
    let controlsEnabled = true;
    hostRef!.registerControlsBridge({
      getAutoRotate: () => false,
      setAutoRotate: () => {},
      setEnabled: (enabled) => {
        controlsEnabled = enabled;
      },
      syncAfterTeleport: () => {},
      getTarget: () => new THREE.Vector3(0, 0.27, 0),
      setTarget: () => {},
    });

    // 1. Background pointerdown must NOT lock controls; tap (< 6px) clears selection
    editor.selectAttachment('att-top-billboard');
    selectedLog.length = 0;
    const bgDown = fake.dispatch('pointerdown', { pointerId: 10, clientX: 10, clientY: 10 });
    expect(bgDown.stoppedImmediate).toBe(false);
    expect(controlsEnabled).toBe(true);
    fake.dispatch('pointerup', { pointerId: 10, clientX: 13, clientY: 10 });
    expect(selectedLog).toEqual([null]);
    expect(editor.getSelectedAttachmentId()).toBeNull();

    // 2. Background drag >= 6px must NOT clear selection
    editor.selectAttachment('att-top-billboard');
    selectedLog.length = 0;
    fake.dispatch('pointerdown', { pointerId: 11, clientX: 10, clientY: 10 });
    expect(controlsEnabled).toBe(true);
    fake.dispatch('pointermove', { pointerId: 11, clientX: 17, clientY: 10 });
    fake.dispatch('pointerup', { pointerId: 11, clientX: 17, clientY: 10 });
    expect(selectedLog).toEqual([]);
    expect(editor.getSelectedAttachmentId()).toBe('att-top-billboard');

    // 3. Tap (3px <= 4px drag threshold, < 6px tap threshold) on billboard resolves logical id, NO drag/commit
    editor.selectAttachment(null);
    selectedLog.length = 0;
    dragLog.length = 0;
    commitLog.length = 0;
    const hitDown = fake.dispatch('pointerdown', {
      pointerId: 1,
      clientX: hitScreen.x,
      clientY: hitScreen.y,
    });
    expect(hitDown.stoppedImmediate).toBe(true);
    expect(controlsEnabled).toBe(false);
    fake.dispatch('pointermove', {
      pointerId: 1,
      clientX: hitScreen.x + 3,
      clientY: hitScreen.y,
    });
    expect(dragLog).toEqual([]);
    fake.dispatch('pointerup', {
      pointerId: 1,
      clientX: hitScreen.x + 3,
      clientY: hitScreen.y,
    });
    expect(controlsEnabled).toBe(true);
    expect(selectedLog).toEqual(['att-top-billboard']);
    expect(dragLog).toEqual([]);
    expect(commitLog).toEqual([]);

    // 4. Drag > 4px fires onDragAttachment during move WITHOUT committing, then onCommitAttachmentDrag ONCE on pointerup
    selectedLog.length = 0;
    dragLog.length = 0;
    commitLog.length = 0;
    fake.dispatch('pointerdown', {
      pointerId: 2,
      clientX: hitScreen.x,
      clientY: hitScreen.y,
    });
    expect(controlsEnabled).toBe(false);
    expect(fake.hasCapture(2)).toBe(true);
    // Move exactly 4px -> still below strict >4px drag-start threshold
    fake.dispatch('pointermove', {
      pointerId: 2,
      clientX: hitScreen.x + 4,
      clientY: hitScreen.y,
    });
    expect(dragLog).toEqual([]);
    // Move past 4px -> drag fires without commit
    fake.dispatch('pointermove', {
      pointerId: 2,
      clientX: hitScreen.x + 25,
      clientY: hitScreen.y - 10,
    });
    fake.dispatch('pointermove', {
      pointerId: 2,
      clientX: hitScreen.x + 45,
      clientY: hitScreen.y - 20,
    });
    expect(dragLog.length).toBe(2);
    expect(dragLog[0].id).toBe('att-top-billboard');
    expect(dragLog[0].surfaceId).toBe('tier_0');
    expect(commitLog).toEqual([]);

    fake.dispatch('pointerup', {
      pointerId: 2,
      clientX: hitScreen.x + 45,
      clientY: hitScreen.y - 20,
    });
    expect(controlsEnabled).toBe(true);
    expect(fake.hasCapture(2)).toBe(false);
    expect(commitLog).toHaveLength(1);
    expect(commitLog[0].id).toBe('att-top-billboard');
    expect(commitLog[0].surfaceId).toBe('tier_0');
    expect(commitLog[0].uv).toEqual(dragLog[1].uv);

    // 5. Pointercancel restores controls cleanly and does not tap
    selectedLog.length = 0;
    dragLog.length = 0;
    commitLog.length = 0;
    fake.dispatch('pointerdown', {
      pointerId: 3,
      clientX: hitScreen.x,
      clientY: hitScreen.y,
    });
    expect(controlsEnabled).toBe(false);
    fake.dispatch('pointercancel', {
      pointerId: 3,
      clientX: hitScreen.x + 2,
      clientY: hitScreen.y,
    });
    expect(controlsEnabled).toBe(true);
    expect(selectedLog).toEqual([]);
    expect(commitLog).toEqual([]);

    // 6. Multi-touch pinch (>= 2 pointers) cancels interaction & ignores lift
    editor.selectAttachment('att-top-billboard');
    selectedLog.length = 0;
    dragLog.length = 0;
    commitLog.length = 0;
    fake.dispatch('pointerdown', {
      pointerId: 4,
      pointerType: 'touch',
      clientX: hitScreen.x,
      clientY: hitScreen.y,
    });
    fake.dispatch('pointerdown', {
      pointerId: 5,
      pointerType: 'touch',
      clientX: 15,
      clientY: 15,
    });
    expect(controlsEnabled).toBe(true);
    fake.dispatch('pointermove', {
      pointerId: 4,
      pointerType: 'touch',
      clientX: hitScreen.x + 50,
      clientY: hitScreen.y,
    });
    fake.dispatch('pointerup', {
      pointerId: 4,
      pointerType: 'touch',
      clientX: hitScreen.x + 50,
      clientY: hitScreen.y,
    });
    fake.dispatch('pointerup', {
      pointerId: 5,
      pointerType: 'touch',
      clientX: 15,
      clientY: 15,
    });
    expect(dragLog).toEqual([]);
    expect(commitLog).toEqual([]);
    expect(selectedLog).toEqual([]);

    // 7. Disabling drag stops dragging/locking while allowing tap selection
    editor.setDragEnabled(false);
    editor.selectAttachment(null);
    selectedLog.length = 0;
    dragLog.length = 0;
    fake.dispatch('pointerdown', {
      pointerId: 6,
      clientX: hitScreen.x,
      clientY: hitScreen.y,
    });
    expect(controlsEnabled).toBe(true);
    fake.dispatch('pointermove', {
      pointerId: 6,
      clientX: hitScreen.x + 20,
      clientY: hitScreen.y,
    });
    expect(dragLog).toEqual([]);
    fake.dispatch('pointerup', {
      pointerId: 6,
      clientX: hitScreen.x + 20,
      clientY: hitScreen.y,
    });
    expect(selectedLog).toEqual([]);
    // Short tap while drag disabled still selects
    fake.dispatch('pointerdown', {
      pointerId: 7,
      clientX: hitScreen.x,
      clientY: hitScreen.y,
    });
    fake.dispatch('pointerup', {
      pointerId: 7,
      clientX: hitScreen.x + 2,
      clientY: hitScreen.y,
    });
    expect(selectedLog).toEqual(['att-top-billboard']);

    // 8. Dispose mid-drag restores controls and removes listeners
    editor.setDragEnabled(true);
    fake.dispatch('pointerdown', {
      pointerId: 8,
      clientX: hitScreen.x,
      clientY: hitScreen.y,
    });
    expect(controlsEnabled).toBe(false);
    const listenersBefore = fake.listenerCount();
    editor.dispose();
    expect(controlsEnabled).toBe(true);
    expect(fake.listenerCount()).toBeLessThan(listenersBefore);

    engine.dispose();
  });

  it('selection ring tracks selected attachment, ignores raycasts, and hides/restores across snapshots even when render throws', async () => {
    const fake = makeFakeCanvas(800, 600);
    let shouldThrow = false;
    const renderer = makeFakeRenderer(() => {
      if (shouldThrow) throw new Error('snapshot explode');
    });
    const engine = createTinyVerseEngine(fake.canvas, { rendererFactory: () => renderer });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });
    const editor = createEditorAddon({ initialDragEnabled: true });
    engine.useAddon(editor);

    await engine.init();
    await engine.loadSpec(makeCakeSpec(), { animateEntrance: false });

    const ring = hostRef!.scene.getObjectByName('selection_ring') as THREE.Mesh;
    expect(ring).toBeInstanceOf(THREE.Mesh);
    expect(ring.visible).toBe(false);

    // Raycast on selection_ring must be a no-op
    const raycaster = new THREE.Raycaster(new THREE.Vector3(0, 5, 0), new THREE.Vector3(0, -1, 0));
    expect(raycaster.intersectObject(ring, true)).toEqual([]);

    const rec = hostRef!.getMounted()[0];
    const att = rec.attachmentsById.get('att-lower-3d')!;
    att.node.position.set(0.32, 0.25, -0.14);
    att.node.updateMatrixWorld(true);

    editor.selectAttachment('att-lower-3d');
    expect(ring.visible).toBe(true);
    expect(ring.position.x).toBeCloseTo(0.32, 4);
    expect(ring.position.y).toBeCloseTo(0.255, 4);
    expect(ring.position.z).toBeCloseTo(-0.14, 4);
    expect(ring.scale.x).toBeCloseTo(0.85, 4);

    // Move attachment and confirm updateSelectedRing tracks it
    att.node.position.set(-0.2, 0.25, 0.31);
    editor.updateSelectedRing();
    expect(ring.position.x).toBeCloseTo(-0.2, 4);
    expect(ring.position.z).toBeCloseTo(0.31, 4);

    // Snapshot hook hides during render and restores after
    let visibleDuringRender: boolean | null = null;
    renderer.render.mockImplementationOnce(() => {
      visibleDuringRender = ring.visible;
    });
    engine.renderOnce();
    expect(visibleDuringRender).toBe(false);
    expect(ring.visible).toBe(true);

    // Throwing render must STILL restore selection_ring visibility
    shouldThrow = true;
    expect(() => engine.renderOnce()).toThrow('snapshot explode');
    expect(ring.visible).toBe(true);
    shouldThrow = false;

    // Full renderSnapshot integration also hides & restores ring
    let visibleDuringExport: boolean | null = null;
    renderer.render.mockImplementationOnce(() => {
      visibleDuringExport = ring.visible;
    });
    await renderSnapshot(engine, { mood: 'day', transparent: true });
    expect(visibleDuringExport).toBe(false);
    expect(ring.visible).toBe(true);

    // Disposing editor removes selection_ring from scene
    editor.dispose();
    expect(hostRef!.scene.getObjectByName('selection_ring')).toBeUndefined();

    engine.dispose();
  });

  it('coexists cleanly with street addon and disposing either leaves the other working', async () => {
    // Case 1: Dispose editor, verify street keeps working (and drag-lock flows through street controlsBridge)
    {
      const fake = makeFakeCanvas(800, 600);
      const renderer = makeFakeRenderer();
      const engine = createTinyVerseEngine(fake.canvas, { rendererFactory: () => renderer });
      let hostRef: EngineAddonHost | null = null;
      engine.useAddon({
        id: 'probe',
        attach(host) {
          hostRef = host;
          return {};
        },
      });
      const street = createStreetAddon();
      const editor = createEditorAddon({ initialDragEnabled: true });
      engine.useAddon(street);
      engine.useAddon(editor);

      await engine.init();
      await street.setGridSpecs([makeSimpleDrinkSpec('shop-1'), makeSimpleDrinkSpec('shop-2')]);
      expect(street.getMode()).toBe('street');

      editor.selectAttachment('shop-1-att');
      expect(editor.getSelectedAttachmentId()).toBe('shop-1-att');

      // Verify TinyVerseEngine controlsBridge delegates setControlsEnabled to street OrbitControls
      expect(street.getInteractions()?.controls.enabled).toBe(true);
      hostRef!.setControlsEnabled?.(false);
      expect(street.getInteractions()?.controls.enabled).toBe(false);
      hostRef!.setControlsEnabled?.(true);
      expect(street.getInteractions()?.controls.enabled).toBe(true);

      editor.dispose();
      // Double-dispose idempotent
      editor.dispose();

      // Street still works cleanly (clear/reload grid & controls still usable)
      await street.setGridSpecs([makeSimpleDrinkSpec('shop-3'), makeSimpleDrinkSpec('shop-4')]);
      expect(street.getMode()).toBe('street');
      expect(street.getInteractions()?.controls.enabled).toBe(true);
      engine.dispose();
    }

    // Case 2: Dispose street, verify editor keeps working
    {
      const fake = makeFakeCanvas(800, 600);
      const renderer = makeFakeRenderer();
      const engine = createTinyVerseEngine(fake.canvas, { rendererFactory: () => renderer });
      let hostRef: EngineAddonHost | null = null;
      engine.useAddon({
        id: 'probe',
        attach(host) {
          hostRef = host;
          return {};
        },
      });
      const street = createStreetAddon();
      const streetState = engine.useAddon(street);
      const editor = createEditorAddon({ initialDragEnabled: true });
      engine.useAddon(editor);

      await engine.init();
      await engine.loadSpec(makeCakeSpec(), { animateEntrance: false });
      editor.selectAttachment('att-top-billboard');

      // Dispose street; editor keeps working
      street.dispose?.(streetState);

      const ring = hostRef!.scene.getObjectByName('selection_ring') as THREE.Mesh;
      expect(ring).toBeInstanceOf(THREE.Mesh);
      expect(ring.visible).toBe(true);

      let visibleDuringRender: boolean | null = null;
      renderer.render.mockImplementationOnce(() => {
        visibleDuringRender = ring.visible;
      });
      engine.renderOnce();
      expect(visibleDuringRender).toBe(false);
      expect(ring.visible).toBe(true);

      engine.dispose();
    }
  });

  it('setCameraPreset smoothly transitions across hero_45, front, top, back, and iso', async () => {
    const fake = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(fake.canvas, { rendererFactory: () => renderer });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });
    const editor = createEditorAddon();
    engine.useAddon(editor);

    await engine.init();
    await engine.loadSpec(makeCakeSpec(), { animateEntrance: false });

    const mounted = hostRef!.getMounted()[0];
    const rigCheck = createCameraRig({ projection: engine.getProjection(), fovDeg: 40 });
    const presets: CameraPresetId[] = ['hero_45', 'front', 'top', 'back', 'iso'];

    for (const preset of presets) {
      const startPos = hostRef!.camera.position.clone();
      const expectedPose = rigCheck.computePresetPose(preset, mounted.restingWorldBox);
      const target = new THREE.Vector3(...expectedPose.target);
      const horiz = Math.cos(expectedPose.elevationRad) * expectedPose.distance;
      const expectedPos = new THREE.Vector3(
        target.x + Math.sin(expectedPose.azimuthRad) * horiz,
        target.y + Math.sin(expectedPose.elevationRad) * expectedPose.distance,
        target.z + Math.cos(expectedPose.azimuthRad) * horiz,
      );

      editor.setCameraPreset(preset);
      // Engine clamps dt to MAX_DT_SECONDS (0.05s); 4 steps = 0.2s (midpoint of 0.4s easeInOutCubic)
      for (let i = 0; i < 4; i++) {
        engine.step(0.05);
      }
      const midPos = hostRef!.camera.position.clone();

      if (startPos.distanceTo(expectedPos) > 0.05) {
        // Must animate smoothly rather than teleporting on first frame
        expect(midPos.distanceTo(startPos)).toBeGreaterThan(0.01);
        expect(midPos.distanceTo(expectedPos)).toBeGreaterThan(0.01);
      }

      for (let i = 0; i < 20; i++) {
        engine.step(0.03);
      }
      expect(hostRef!.camera.position.x).toBeCloseTo(expectedPos.x, 3);
      expect(hostRef!.camera.position.y).toBeCloseTo(expectedPos.y, 3);
      expect(hostRef!.camera.position.z).toBeCloseTo(expectedPos.z, 3);
    }

    engine.dispose();
  });

  it('does not leak pointerIds on off-canvas pointerup or 0x0 canvas pointerdown', async () => {
    const fake = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(fake.canvas, { rendererFactory: () => renderer });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });
    const selectedLog: Array<string | null> = [];
    const editor = createEditorAddon({
      initialDragEnabled: true,
      onSelectAttachment: (id) => selectedLog.push(id),
    });
    engine.useAddon(editor);

    await engine.init();
    await engine.loadSpec(makeCakeSpec(), { animateEntrance: false });
    engine.setCameraPreset('top', true);

    const record = hostRef!.getMounted()[0];
    const att = record.attachmentsById.get('att-lower-3d')!;
    record.root.updateMatrixWorld(true);
    const hitWorld = new THREE.Box3().setFromObject(att.node).getCenter(new THREE.Vector3());
    const hitScreen = projectToScreen(hitWorld, hostRef!.camera, 800, 600);

    // 1. 0x0 canvas pointerdown must NOT leak pointerId into activePointers
    fake.setRectSize(0, 0);
    fake.dispatch('pointerdown', { pointerId: 101, clientX: 50, clientY: 50 });
    fake.setRectSize(800, 600);

    // Subsequent single-finger tap must succeed (activePointers must still be empty)
    selectedLog.length = 0;
    fake.dispatch('pointerdown', {
      pointerId: 102,
      clientX: hitScreen.x,
      clientY: hitScreen.y,
    });
    fake.dispatch('pointerup', {
      pointerId: 102,
      clientX: hitScreen.x + 1,
      clientY: hitScreen.y,
    });
    expect(selectedLog).toEqual(['att-lower-3d']);

    // 2. Off-canvas pointerup (fired on ownerDocument, not canvas) must release pointerId
    selectedLog.length = 0;
    fake.dispatch('pointerdown', { pointerId: 103, clientX: 10, clientY: 10 });
    fake.dispatchDoc('pointerup', { pointerId: 103, clientX: 11, clientY: 10 });
    expect(selectedLog).toEqual([null]);

    // Subsequent tap on attachment must still work (no leaked pointerId 103)
    selectedLog.length = 0;
    fake.dispatch('pointerdown', {
      pointerId: 104,
      clientX: hitScreen.x,
      clientY: hitScreen.y,
    });
    fake.dispatch('pointerup', {
      pointerId: 104,
      clientX: hitScreen.x + 1,
      clientY: hitScreen.y,
    });
    expect(selectedLog).toEqual(['att-lower-3d']);

    // Disposing editor cleans up ownerDocument pointer listeners
    const docListenersBefore = fake.docListenerCount();
    expect(docListenersBefore).toBeGreaterThanOrEqual(2);
    editor.dispose();
    expect(fake.docListenerCount()).toBe(0);

    engine.dispose();
  });

  it('onClear mid-drag aborts without committing, releases controls, and clears selectedAttachmentId', async () => {
    const fake = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(fake.canvas, { rendererFactory: () => renderer });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });
    const selectedLog: Array<string | null> = [];
    const dragLog: Array<{ id: string; surfaceId: string; uv: [number, number] }> = [];
    const commitLog: Array<{ id: string; surfaceId: string; uv: [number, number] }> = [];
    const editor = createEditorAddon({
      initialDragEnabled: true,
      onSelectAttachment: (id) => selectedLog.push(id),
      onDragAttachment: (id, surfaceId, uv) => dragLog.push({ id, surfaceId, uv }),
      onCommitAttachmentDrag: (id, surfaceId, uv) => commitLog.push({ id, surfaceId, uv }),
    });
    engine.useAddon(editor);

    await engine.init();
    await engine.loadSpec(makeCakeSpec(), { animateEntrance: false });
    engine.setCameraPreset('top', true);

    let controlsEnabled = true;
    hostRef!.registerControlsBridge({
      getAutoRotate: () => false,
      setAutoRotate: () => {},
      setEnabled: (enabled) => {
        controlsEnabled = enabled;
      },
      syncAfterTeleport: () => {},
      getTarget: () => new THREE.Vector3(0, 0.27, 0),
      setTarget: () => {},
    });

    const record = hostRef!.getMounted()[0];
    const att = record.attachmentsById.get('att-lower-3d')!;
    record.root.updateMatrixWorld(true);
    const hitWorld = new THREE.Box3().setFromObject(att.node).getCenter(new THREE.Vector3());
    const hitScreen = projectToScreen(hitWorld, hostRef!.camera, 800, 600);

    editor.selectAttachment('att-lower-3d');
    selectedLog.length = 0;

    // Start dragging > 4px so hasDragged is true and controls are locked
    fake.dispatch('pointerdown', {
      pointerId: 201,
      clientX: hitScreen.x,
      clientY: hitScreen.y,
    });
    fake.dispatch('pointermove', {
      pointerId: 201,
      clientX: hitScreen.x + 30,
      clientY: hitScreen.y - 10,
    });
    expect(dragLog.length).toBe(1);
    expect(controlsEnabled).toBe(false);

    // Clear mounted scene mid-drag (e.g., loading a new scene)
    hostRef!.clearMounted();
    expect(commitLog).toEqual([]);
    expect(controlsEnabled).toBe(true);
    expect(editor.getSelectedAttachmentId()).toBeNull();
    expect(selectedLog).toEqual([null]);
    expect(hostRef!.scene.getObjectByName('selection_ring')?.visible).toBe(false);

    // Duplicate clear must NOT emit duplicate null selection notifications
    selectedLog.length = 0;
    hostRef!.clearMounted();
    expect(selectedLog).toEqual([]);

    engine.dispose();
  });

  it('places planar surface-anchored parametric_tiers attachments at exact world (x, centerY, z)', async () => {
    const fake = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(fake.canvas, { rendererFactory: () => renderer });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });
    const editor = createEditorAddon({ initialDragEnabled: true });
    engine.useAddon(editor);

    await engine.init();
    // validateSpec caps parametric_tiers radius to 0.42; use explicit in-range radii:
    // tier_1 (bottom): radius 0.4, height 0.25 -> centerY = 0.25
    // tier_0 (top): radius 0.24, height 0.22 -> centerY = 0.47
    const spec = makeCakeSpec({
      container: {
        shape: 'parametric_tiers',
        tiers: [
          { radius: 0.4, height: 0.25, shape: 'round', color: '#FFF5EB' },
          { radius: 0.24, height: 0.22, shape: 'round', color: '#FDE8E8' },
        ],
      },
    });
    await engine.loadSpec(spec, { animateEntrance: false });

    const record = hostRef!.getMounted()[0];
    const topAtt = record.attachmentsById.get('att-top-billboard')!;
    const lowerAtt = record.attachmentsById.get('att-lower-3d')!;

    // tier_0 uv=[0.5, 0.5] -> norm=[0, 0] -> (0, 0.47, 0)
    expect(topAtt.node.position.x).toBeCloseTo(0, 5);
    expect(topAtt.node.position.y).toBeCloseTo(0.47, 5);
    expect(topAtt.node.position.z).toBeCloseTo(0, 5);

    // tier_1 uv=[0.9, 0.5] -> norm=[0.8, 0] -> (0.8 * 0.4, 0.25, 0) = (0.32, 0.25, 0)
    expect(lowerAtt.node.position.x).toBeCloseTo(0.32, 5);
    expect(lowerAtt.node.position.y).toBeCloseTo(0.25, 5);
    expect(lowerAtt.node.position.z).toBeCloseTo(0, 5);

    // Explicit [0.85, 0.5] via L2 updateSpec -> (0.7 * 0.4, 0.25, 0) = (0.28, 0.25, 0)
    const updated = structuredClone(spec);
    updated.attachments[1].anchor = {
      mode: 'surface',
      surfaceId: 'tier_1',
      uv: [0.85, 0.5],
    };
    const level = await engine.updateSpec(updated);
    expect(level).toBe('L2_ATTACHMENTS');
    const updatedLower = hostRef!.getMounted()[0].attachmentsById.get('att-lower-3d')!;
    expect(updatedLower.node.position.x).toBeCloseTo(0.28, 5);
    expect(updatedLower.node.position.y).toBeCloseTo(0.25, 5);
    expect(updatedLower.node.position.z).toBeCloseTo(0, 5);

    // Confirm worldPointToSurfaceUv round-trips back to exact [0.85, 0.5] with zero jump
    const tier1Desc = hostRef!.getSurfaceDescriptors().find((d) => d.surfaceId === 'tier_1')!;
    const roundTripUv = worldPointToSurfaceUv(
      updatedLower.node.position.x,
      updatedLower.node.position.z,
      tier1Desc,
    );
    expect(roundTripUv[0]).toBeCloseTo(0.85, 5);
    expect(roundTripUv[1]).toBeCloseTo(0.5, 5);

    // Also verify frustum surface anchor without matching planar descriptor retains cylindrical placement
    const drinkSpec = makeSimpleDrinkSpec('cyl-fallback');
    drinkSpec.attachments = [
      {
        id: 'cyl-wrap-att',
        kind: 'procedural_3d',
        anchor: { mode: 'surface', surfaceId: 'wrap', uv: [0.5, 0.5] },
        source: { partId: 'missing_fallback_box' },
      },
    ];
    await engine.loadSpec(drinkSpec, { animateEntrance: false });
    const cylAtt = hostRef!.getMounted()[0].attachmentsById.get('cyl-wrap-att')!;
    const expectedR = 0.24 + 0.01;
    expect(cylAtt.node.position.x).toBeCloseTo(Math.sin(Math.PI * 0.25) * expectedR, 5);
    expect(cylAtt.node.position.y).toBeCloseTo(0.5 * 0.42, 5);
    expect(cylAtt.node.position.z).toBeCloseTo(Math.cos(Math.PI * 0.25) * expectedR, 5);

    engine.dispose();
  });

  it('keeps slot-anchored attachments selectable on tap without dragging them onto container top', async () => {
    const fake = makeFakeCanvas(800, 600);
    const renderer = makeFakeRenderer();
    const engine = createTinyVerseEngine(fake.canvas, { rendererFactory: () => renderer });

    let hostRef: EngineAddonHost | null = null;
    engine.useAddon({
      id: 'slot-probe',
      attach(host) {
        hostRef = host;
        return {};
      },
    });

    const selectedLog: Array<string | null> = [];
    const dragLog: Array<{ id: string; surfaceId: string; uv: [number, number] }> = [];
    const commitLog: Array<{ id: string; surfaceId: string; uv: [number, number] }> = [];
    const editor = createEditorAddon({
      initialDragEnabled: true,
      onSelectAttachment: (id) => selectedLog.push(id),
      onDragAttachment: (id, surfaceId, uv) => dragLog.push({ id, surfaceId, uv }),
      onCommitAttachmentDrag: (id, surfaceId, uv) => commitLog.push({ id, surfaceId, uv }),
    });
    engine.useAddon(editor);

    await engine.init();
    const drinkSpec = makeSimpleDrinkSpec('slot-drink');
    await engine.loadSpec(drinkSpec, { animateEntrance: false });
    expect(hostRef!.getSurfaceDescriptors('slot-drink').length).toBeGreaterThan(0);

    let controlsEnabled = true;
    hostRef!.registerControlsBridge({
      getAutoRotate: () => false,
      setAutoRotate: () => {},
      setEnabled: (enabled) => {
        controlsEnabled = enabled;
      },
      syncAfterTeleport: () => {},
      getTarget: () => new THREE.Vector3(0, 0.2, 0),
      setTarget: () => {},
    });

    const record = hostRef!.getMounted()[0];
    const slotAtt = record.attachmentsById.get('slot-drink-att')!;
    record.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(slotAtt.node);
    const hitScreen = projectToScreen(box.getCenter(new THREE.Vector3()), hostRef!.camera, 800, 600);

    // 1. Short tap selects slot-anchored attachment
    fake.dispatch('pointerdown', { pointerId: 1, clientX: hitScreen.x, clientY: hitScreen.y });
    expect(controlsEnabled).toBe(true);
    fake.dispatch('pointerup', { pointerId: 1, clientX: hitScreen.x + 1, clientY: hitScreen.y });
    expect(selectedLog).toEqual(['slot-drink-att']);

    // 2. Dragging past threshold must NOT drag or commit onto descriptors[0] ('top')
    fake.dispatch('pointerdown', { pointerId: 2, clientX: hitScreen.x, clientY: hitScreen.y });
    expect(controlsEnabled).toBe(true);
    fake.dispatch('pointermove', { pointerId: 2, clientX: hitScreen.x + 40, clientY: hitScreen.y - 25 });
    fake.dispatch('pointerup', { pointerId: 2, clientX: hitScreen.x + 40, clientY: hitScreen.y - 25 });
    expect(dragLog).toEqual([]);
    expect(commitLog).toEqual([]);
    expect(controlsEnabled).toBe(true);

    editor.dispose();
    engine.dispose();
  });
});
