import * as THREE from 'three/webgpu';
import {
  PLINTH_SIZE,
  validateSpec,
  type AddonPlugin,
  type DirtyLevel,
  type TinySceneSpec,
} from '@tinyverse/schema';
import type { EngineAddonHost, MountedSceneRecord } from '../../TinyVerseEngine';
import { bakeStaticSubtree } from '../../geometry/staticBatcher';
import {
  BASE_FRUSTUM_HALF,
  computeGridFrustumHalf,
  easeInOutCubic,
} from '../../reconciler';
import {
  CLICK_DRAG_THRESHOLD_PX,
  GyroParallax,
  InteractionController,
  MAX_CAMERA_ZOOM,
  MIN_CAMERA_ZOOM,
  MascotAnimator,
  computeNearestOccluderDist,
  computePinchZoom,
  type InteractionHandlers,
  type PickTargets,
} from './interactions';
import {
  STREET_PERIMETER,
  STREET_PITCH,
  STREET_ROAD_GAP,
  buildStreetscape,
  computeStreetscapeMetrics,
  type StreetscapeContext,
  type StreetscapeMetrics,
} from './streetscape';

export {
  CLICK_DRAG_THRESHOLD_PX,
  GyroParallax,
  InteractionController,
  MAX_CAMERA_ZOOM,
  MIN_CAMERA_ZOOM,
  MascotAnimator,
  STREET_PERIMETER,
  STREET_PITCH,
  STREET_ROAD_GAP,
  buildStreetscape,
  computeNearestOccluderDist,
  computePinchZoom,
  computeStreetscapeMetrics,
  type InteractionHandlers,
  type PickTargets,
  type StreetscapeContext,
  type StreetscapeMetrics,
};

interface ParkedStreetState {
  streetscapeGroup: THREE.Group | null;
  siblings: MountedSceneRecord[];
  activeHomePos: THREE.Vector3;
  activeItem: MountedSceneRecord;
  streetFrustumHalf: number;
  sunGridScale: number;
  cloudGridScale: number;
  weatherScale: THREE.Vector3;
}

interface CameraFlyState {
  mode: 'in' | 'out';
  elapsed: number;
  duration: number;
  targetItem: MountedSceneRecord;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  camOffset: THREE.Vector3;
  fromFrustum: number;
  toFrustum: number;
  fromZoom: number;
  fromSunScale: number;
  toSunScale: number;
  fromCloudScale: number;
  toCloudScale: number;
  fromSkyOffset: THREE.Vector3;
  toSkyOffset: THREE.Vector3;
  onArrive: () => void;
  onCancel: () => void;
}

export interface StreetAddonState {
  host: EngineAddonHost;
  interactions: InteractionController | null;
  animator: MascotAnimator;
  streetscapeGroup: THREE.Group | null;
  parkedStreet: ParkedStreetState | null;
  flyState: CameraFlyState | null;
  hoveredGridSpecId: string | null;
  mode: 'single' | 'street';
  unregisterHooks: (() => void) | null;
}

export interface StreetAddon extends AddonPlugin<EngineAddonHost, StreetAddonState> {
  setGridSpecs(specs: TinySceneSpec[], options?: { autoOrbit?: boolean }): Promise<void>;
  flyToSpecFromGrid(spec: TinySceneSpec): Promise<void>;
  flyBackToStreet(options?: { autoOrbit?: boolean }): Promise<boolean>;
  getInteractions(): InteractionController | null;
  getAnimator(): MascotAnimator;
  getMode(): 'single' | 'street';
  hasParkedStreet(): boolean;
  getHoveredSpecId(): string | null;
}

/**
 * Multi-plot isometric street/grid addon featuring:
 * - Zero-rebuild parked street siblings during fly-to-closeup and reverse fly-back
 * - Grounded hover pop lifting only `contentGroup` so plinths remain flush with the road
 * - `touchAction = 'pan-y'` mobile scroll passthrough and `[0.7, 2.6]` 2-finger pinch zoom
 * - Deterministic `MascotAnimator` driving cutout reactions
 */
export function createStreetAddon(): StreetAddon {
  let activeState: StreetAddonState | null = null;
  const _localCam = new THREE.Vector3();

  const disposeParkedStreet = (state: StreetAddonState): void => {
    if (!state.parkedStreet) return;
    const parked = state.parkedStreet;
    state.parkedStreet = null;
    if (parked.streetscapeGroup) {
      state.host.disposeObjectTree(parked.streetscapeGroup);
    }
    for (const item of parked.siblings) {
      state.host.disposeObjectTree(item.root);
      state.host.releaseRecordTextures(item);
    }
  };

  const clearStreetState = (state: StreetAddonState): void => {
    state.animator.clear();
    if (state.flyState) {
      const cancel = state.flyState.onCancel;
      state.flyState = null;
      cancel();
    }
    disposeParkedStreet(state);
    state.interactions?.setInputLocked(false);
    state.host.setSkyTransform(new THREE.Vector3(0, 0, 0), 1, 1);
    state.hoveredGridSpecId = null;
    state.host.emit('hoverScene', null);
    if (state.streetscapeGroup) {
      state.host.worldGroup.remove(state.streetscapeGroup);
      state.host.disposeObjectTree(state.streetscapeGroup);
      state.streetscapeGroup = null;
    }
  };

  const syncPickTargets = (state: StreetAddonState): void => {
    if (!state.interactions) return;
    const mounted = state.host.getMounted();
    const isGrid = mounted.length > 1;
    state.interactions.setTargets({
      mascots: mounted.flatMap((m) => m.rigs.map((r) => r.billboard)),
      moodTargets: [],
      moodTargetBoxes: mounted.flatMap((m) =>
        m.moodTargetBoxes.map((localBox) => ({ root: m.root, localBox })),
      ),
      signboards: mounted.flatMap((m) =>
        [...m.signboardTargets.values()].map((object) => ({ dioramaId: m.id, object })),
      ),
      occluders: mounted.map((m) => m.containerGroup),
      dioramas: mounted.map((m) => ({
        specId: m.spec.id,
        root: m.root,
        localBox: m.localBox,
        restingWorldBox: m.restingWorldBox,
      })),
      gridPickingEnabled: isGrid,
    });
  };

  const promoteMountedToCloseup = (
    state: StreetAddonState,
    match: MountedSceneRecord,
    camOffset: THREE.Vector3,
    streetMetrics: {
      streetFrustumHalf: number;
      sunGridScale: number;
      cloudGridScale: number;
      weatherScale: THREE.Vector3;
    },
  ): void => {
    disposeParkedStreet(state);
    const activeHomePos = new THREE.Vector3(match.root.position.x, 0, match.root.position.z);
    const parkedStreetscape = state.streetscapeGroup;
    if (parkedStreetscape) {
      state.host.worldGroup.remove(parkedStreetscape);
      parkedStreetscape.position.y = 0;
      state.streetscapeGroup = null;
    }

    const siblings: MountedSceneRecord[] = [];
    for (const item of state.host.getMounted()) {
      if (item === match) continue;
      state.host.worldGroup.remove(item.root);
      item.root.scale.setScalar(1);
      item.root.position.y = 0;
      item.contentGroup.scale.set(1, 1, 1);
      item.contentGroup.position.y = 0;
      item.hoverAmount = 0;
      siblings.push(item);
    }

    state.parkedStreet = {
      streetscapeGroup: parkedStreetscape,
      siblings,
      activeHomePos,
      activeItem: match,
      streetFrustumHalf: streetMetrics.streetFrustumHalf,
      sunGridScale: streetMetrics.sunGridScale,
      cloudGridScale: streetMetrics.cloudGridScale,
      weatherScale: streetMetrics.weatherScale,
    };

    match.root.position.set(0, 0, 0);
    match.root.scale.setScalar(1);
    match.contentGroup.scale.set(1, 1, 1);
    match.contentGroup.position.y = 0;
    match.hoverAmount = 0;
    match.popDuration = 0;
    match.restingWorldBox.copy(match.localBox);
    state.host.setMounted([match]);
    state.mode = 'single';

    state.host.setFrustumHalf(BASE_FRUSTUM_HALF);
    state.host.camera.zoom = 1;
    state.host.setWeatherScale(1, 1, 1);
    state.host.setSkyTransform(new THREE.Vector3(0, 0, 0), 1, 1);

    if (state.interactions) {
      state.interactions.controls.target.set(0, 0.25, 0);
      state.host.camera.position.set(0, 0.25, 0).add(camOffset);
      state.host.camera.lookAt(0, 0.25, 0);
      state.host.updateCameraFrustum();
      state.interactions.syncAfterCameraTeleport();
      state.interactions.setVerticalScrollPassthrough(false);
      state.interactions.setInputLocked(false);
    } else {
      state.host.camera.position.set(0, 0.25, 0).add(camOffset);
      state.host.camera.lookAt(0, 0.25, 0);
      state.host.updateCameraFrustum();
    }

    state.host.orientBillboards(match.rigs, match.root.position, state.host.camera.position);
    syncPickTargets(state);

    if (match.spec.environment.weather) state.host.setWeather(match.spec.environment.weather, false);
    if (match.spec.environment.windSpeedKmh !== undefined) {
      state.host.setWindSpeed(match.spec.environment.windSpeedKmh, false);
    }
  };

  const setGridSpecs = async (
    specs: TinySceneSpec[],
    options: { autoOrbit?: boolean } = {},
  ): Promise<void> => {
    const state = activeState;
    if (!state) {
      throw new Error('StreetAddon must be attached via engine.useAddon(street) before calling setGridSpecs()');
    }

    const token = state.host.nextLoadToken();
    state.host.clearMounted();
    if (specs.length === 0) {
      state.mode = 'single';
      return;
    }

    const validatedSpecs = specs.map((raw) => validateSpec(raw).spec);
    const cols = Math.ceil(Math.sqrt(validatedSpecs.length));
    const rows = Math.ceil(validatedSpecs.length / cols);
    const offsetX = (cols - 1) * 0.5;
    const offsetZ = (rows - 1) * 0.5;
    const gridUnitScale = validatedSpecs.length > 1 ? STREET_PITCH / PLINTH_SIZE : 1;

    if (validatedSpecs.length > 1) {
      const { group: street } = buildStreetscape(cols, rows, {
        uniforms: state.host.uniforms,
      });
      bakeStaticSubtree(street, new Set(), { uniforms: state.host.uniforms, disableRaycast: true });
      state.streetscapeGroup = street;
      state.host.worldGroup.add(street);
    }

    for (let i = 0; i < validatedSpecs.length; i++) {
      if (!state.host.isTokenCurrent(token)) return;
      const gx = ((i % cols) - offsetX) * gridUnitScale;
      const gz = (Math.floor(i / cols) - offsetZ) * gridUnitScale;
      await state.host.mountSpec(validatedSpecs[i], [gx, gz], token, {
        popDelay: i * 0.06,
        popDuration: 0.48,
        deferPickSync: true,
      });
    }

    if (!state.host.isTokenCurrent(token)) return;
    state.mode = validatedSpecs.length > 1 ? 'street' : 'single';
    syncPickTargets(state);
    state.host.setFrustumHalf(computeGridFrustumHalf(BASE_FRUSTUM_HALF, cols));
    state.host.setWeatherScale(Math.max(1, cols * 1.1), 1, Math.max(1, cols * 1.1));
    state.host.setSkyTransform(
      new THREE.Vector3(0, 0, 0),
      Math.max(1, cols * 0.8),
      Math.max(1, cols * 0.84),
    );
    state.host.camera.zoom = 1;
    state.host.updateCameraFrustum();

    if (state.interactions) {
      state.interactions.controls.target.set(0, 0.22, 0);
      state.interactions.setAutoRotate(Boolean(options.autoOrbit), 0.45);
      state.interactions.setVerticalScrollPassthrough(true);
      state.interactions.syncAfterCameraTeleport();
    } else if (state.host.canvas) {
      state.host.canvas.style.touchAction = 'pan-y';
    }
  };

  const flyToSpecFromGrid = (spec: TinySceneSpec): Promise<void> => {
    const state = activeState;
    if (!state) return Promise.resolve();

    const mounted = state.host.getMounted();
    const match = mounted.find((m) => m.spec.id === spec.id);
    if (!match || mounted.length <= 1 || !state.interactions) {
      return Promise.resolve();
    }

    if (state.flyState) {
      const cancel = state.flyState.onCancel;
      state.flyState = null;
      cancel();
    }

    state.interactions.setAutoRotate(false);
    state.interactions.syncAfterCameraTeleport();
    state.interactions.setInputLocked(true);
    state.hoveredGridSpecId = null;
    state.host.emit('hoverScene', null);

    const fromTarget = state.interactions.controls.target.clone();
    const camOffset = state.host.camera.position.clone().sub(fromTarget);
    const toTarget = new THREE.Vector3(match.root.position.x, 0.25, match.root.position.z);
    const sky = state.host.getSkyScale();
    const streetMetrics = {
      streetFrustumHalf: state.host.getFrustumHalf(),
      sunGridScale: sky.sunScale,
      cloudGridScale: sky.cloudScale,
      weatherScale: sky.weatherScale,
    };

    return new Promise<void>((resolveFly) => {
      state.flyState = {
        mode: 'in',
        elapsed: 0,
        duration: 0.46,
        targetItem: match,
        fromTarget,
        toTarget,
        camOffset,
        fromFrustum: state.host.getFrustumHalf(),
        toFrustum: BASE_FRUSTUM_HALF,
        fromZoom: state.host.camera.zoom,
        fromSunScale: sky.sunScale,
        toSunScale: 1,
        fromCloudScale: sky.cloudScale,
        toCloudScale: 1,
        fromSkyOffset: new THREE.Vector3(0, 0, 0),
        toSkyOffset: new THREE.Vector3(toTarget.x, 0, toTarget.z),
        onArrive: () => {
          promoteMountedToCloseup(state, match, camOffset, streetMetrics);
          resolveFly();
        },
        onCancel: () => {
          resolveFly();
        },
      };
    });
  };

  const flyBackToStreet = (options: { autoOrbit?: boolean } = {}): Promise<boolean> => {
    const state = activeState;
    if (!state) return Promise.resolve(false);

    const parked = state.parkedStreet;
    const mounted = state.host.getMounted();
    if (!parked || !state.interactions || mounted.length !== 1 || mounted[0] !== parked.activeItem) {
      return Promise.resolve(false);
    }

    if (state.flyState) {
      const cancel = state.flyState.onCancel;
      state.flyState = null;
      cancel();
    }

    state.parkedStreet = null;
    state.interactions.setAutoRotate(false);
    state.interactions.syncAfterCameraTeleport();
    state.interactions.setInputLocked(true);
    state.hoveredGridSpecId = null;
    state.host.emit('hoverScene', null);

    const active = parked.activeItem;
    const { x: hx, z: hz } = parked.activeHomePos;
    const camOffset = state.host.camera.position.clone().sub(state.interactions.controls.target);

    active.root.position.set(hx, 0, hz);
    active.root.scale.setScalar(1);
    active.contentGroup.scale.set(1, 1, 1);
    active.contentGroup.position.y = 0;
    active.restingWorldBox.copy(active.localBox).translate(parked.activeHomePos);

    state.interactions.controls.target.set(hx, 0.25, hz);
    state.host.camera.position.set(hx, 0.25, hz).add(camOffset);
    state.host.camera.lookAt(hx, 0.25, hz);
    state.host.setSkyTransform(new THREE.Vector3(hx, 0, hz), 1, 1);

    if (parked.streetscapeGroup) {
      parked.streetscapeGroup.position.y = -0.26;
      state.streetscapeGroup = parked.streetscapeGroup;
      state.host.worldGroup.add(parked.streetscapeGroup);
    }
    for (const sib of parked.siblings) {
      sib.root.scale.setScalar(0.04);
      sib.root.position.y = -0.12;
      sib.contentGroup.scale.set(1, 1, 1);
      sib.contentGroup.position.y = 0;
      sib.hoverAmount = 0;
      sib.popDuration = 0;
      state.host.worldGroup.add(sib.root);
    }
    state.host.setMounted([...parked.siblings, active]);
    state.host.setWeatherScale(
      parked.weatherScale.x,
      parked.weatherScale.y,
      parked.weatherScale.z,
    );

    const fromTarget = new THREE.Vector3(hx, 0.25, hz);
    const toTarget = new THREE.Vector3(0, 0.22, 0);

    return new Promise<boolean>((resolveFly) => {
      state.flyState = {
        mode: 'out',
        elapsed: 0,
        duration: 0.48,
        targetItem: active,
        fromTarget,
        toTarget,
        camOffset,
        fromFrustum: state.host.getFrustumHalf(),
        toFrustum: parked.streetFrustumHalf,
        fromZoom: state.host.camera.zoom,
        fromSunScale: 1,
        toSunScale: parked.sunGridScale,
        fromCloudScale: 1,
        toCloudScale: parked.cloudGridScale,
        fromSkyOffset: new THREE.Vector3(hx, 0, hz),
        toSkyOffset: new THREE.Vector3(0, 0, 0),
        onArrive: () => {
          if (state.streetscapeGroup) state.streetscapeGroup.position.y = 0;
          for (const item of state.host.getMounted()) {
            item.root.scale.setScalar(1);
            item.root.position.y = 0;
          }
          state.host.setSkyTransform(
            new THREE.Vector3(0, 0, 0),
            parked.sunGridScale,
            parked.cloudGridScale,
          );
          state.host.setFrustumHalf(parked.streetFrustumHalf);
          state.host.camera.zoom = 1;
          state.mode = 'street';
          if (state.interactions) {
            state.interactions.controls.target.copy(toTarget);
            state.host.camera.position.copy(toTarget).add(camOffset);
            state.host.camera.lookAt(toTarget);
            state.host.updateCameraFrustum();
            state.interactions.syncAfterCameraTeleport();
            state.interactions.setInputLocked(false);
            state.interactions.setVerticalScrollPassthrough(true);
            state.interactions.setAutoRotate(Boolean(options.autoOrbit), 0.45);
          }
          syncPickTargets(state);
          resolveFly(true);
        },
        onCancel: () => {
          resolveFly(false);
        },
      };
    });
  };

  return {
    id: 'street',
    description:
      'Multi-plot isometric street island with zero-rebuild fly-in/out, grounded hover pop, and touch pinch/scroll controls.',

    attach(host: EngineAddonHost): StreetAddonState {
      const animator = new MascotAnimator();
      const interactions = host.canvas
        ? new InteractionController(host.camera, host.canvas, {
            onClickMascot: (attachmentId) => {
              for (const item of host.getMounted()) {
                const rig = item.rigs.find((r) => r.id === attachmentId);
                if (rig && animator.trigger(rig, item.slideCurve, item.slideReturnPath)) {
                  host.emit('interactAttachment', { specId: item.spec.id, attachmentId });
                  break;
                }
              }
            },
            onClickMoodTarget: () => {
              host.setMood(host.getMood() === 'night' ? 'day' : 'night', false);
            },
            onClickSignboard: (sceneId) => {
              const item = host.getMounted().find((m) => m.id === sceneId);
              if (item) {
                const surf = item.spec.surfaces.signboard;
                host.emit('selectSurface', {
                  specId: item.spec.id,
                  surfaceId: 'signboard',
                  textCanvas: surf?.textCanvas,
                });
              }
            },
            onHoverDiorama: (specId, x, y) => {
              if (!activeState) return;
              activeState.hoveredGridSpecId = specId;
              if (!specId) {
                host.emit('hoverScene', null);
                return;
              }
              const item = host.getMounted().find((m) => m.spec.id === specId);
              if (item) {
                host.emit('hoverScene', {
                  specId,
                  title: item.spec.surfaces.signboard?.textCanvas?.title ?? item.spec.id,
                  x: x ?? 0,
                  y: y ?? 0,
                });
              }
            },
            onHoverMove: (x, y) => {
              host.emit('hoverMove', { x, y });
            },
            onClickDiorama: (specId) => {
              host.emit('clickScene', specId);
            },
          })
        : null;

      const state: StreetAddonState = {
        host,
        interactions,
        animator,
        streetscapeGroup: null,
        parkedStreet: null,
        flyState: null,
        hoveredGridSpecId: null,
        mode: 'single',
        unregisterHooks: null,
      };
      activeState = state;

      if (interactions) {
        host.registerControlsBridge({
          getAutoRotate: () => interactions.controls.autoRotate,
          setAutoRotate: (enabled) => interactions.setAutoRotate(enabled),
          setEnabled: (enabled) => {
            interactions.controls.enabled = enabled;
          },
          syncAfterTeleport: () => interactions.syncAfterCameraTeleport(),
          getTarget: () => interactions.controls.target,
          setTarget: (x, y, z) => {
            interactions.controls.target.set(x, y, z);
          },
          setCamera: (camera) => interactions.setCamera(camera),
        });
      }
      host.registerPickSync(() => syncPickTargets(state));
      state.unregisterHooks = host.registerAddonHooks({
        onClear: () => clearStreetState(state),
      });

      return state;
    },

    onSpecChange(state: StreetAddonState, _spec: TinySceneSpec, _dirty: DirtyLevel): void {
      syncPickTargets(state);
    },

    update(state: StreetAddonState, dtSeconds: number, _elapsedSeconds: number): void {
      const mounted = state.host.getMounted();
      let activeFlyMode: 'in' | 'out' | null = null;
      let activeFlySiblingHide = 0;
      let activeFlyTarget: MountedSceneRecord | null = null;

      if (state.flyState) {
        const fly = state.flyState;
        fly.elapsed += dtSeconds;
        const rawT = Math.min(1, fly.elapsed / Math.max(0.01, fly.duration));
        const eased = easeInOutCubic(rawT);
        activeFlyMode = fly.mode;
        activeFlyTarget = fly.targetItem;
        if (fly.mode === 'in') {
          activeFlySiblingHide = Math.max(0, Math.min(1, (rawT - 0.18) / 0.7));
        } else {
          activeFlySiblingHide = 1 - Math.max(0, Math.min(1, (rawT - 0.12) / 0.7));
        }

        if (state.interactions) {
          state.interactions.controls.target.lerpVectors(fly.fromTarget, fly.toTarget, eased);
          state.host.camera.position.copy(state.interactions.controls.target).add(fly.camOffset);
          state.host.camera.lookAt(state.interactions.controls.target);
        }
        state.host.setFrustumHalf(fly.fromFrustum + (fly.toFrustum - fly.fromFrustum) * eased);
        state.host.camera.zoom = fly.fromZoom + (1 - fly.fromZoom) * eased;
        state.host.updateCameraFrustum();

        const nextSunScale = fly.fromSunScale + (fly.toSunScale - fly.fromSunScale) * eased;
        const nextCloudScale = fly.fromCloudScale + (fly.toCloudScale - fly.fromCloudScale) * eased;
        const skyOffset = new THREE.Vector3().lerpVectors(fly.fromSkyOffset, fly.toSkyOffset, eased);
        state.host.setSkyTransform(skyOffset, nextSunScale, nextCloudScale);

        if (state.streetscapeGroup) {
          const streetHide =
            fly.mode === 'in'
              ? Math.max(0, Math.min(1, (rawT - 0.42) / 0.58))
              : 1 - Math.max(0, Math.min(1, rawT / 0.55));
          state.streetscapeGroup.position.y = -streetHide * streetHide * 0.26;
        }

        if (rawT >= 1) {
          const arrive = fly.onArrive;
          state.flyState = null;
          activeFlyMode = null;
          activeFlyTarget = null;
          activeFlySiblingHide = 0;
          arrive();
        }
      } else {
        state.interactions?.update(dtSeconds);
      }

      const camPos = state.host.camera.position;
      const hoverAlpha = 1 - Math.exp(-dtSeconds * 14);
      for (const item of mounted) {
        if (
          activeFlyMode &&
          activeFlyTarget &&
          item !== activeFlyTarget &&
          activeFlySiblingHide > 0
        ) {
          const hideCurve = activeFlySiblingHide * activeFlySiblingHide;
          item.root.scale.setScalar(Math.max(0.04, 1 - hideCurve * 0.96));
          item.root.position.y = -hideCurve * 0.12;
        }

        const targetHover =
          !activeFlyTarget && mounted.length > 1 && state.hoveredGridSpecId === item.spec.id
            ? 1
            : 0;
        item.hoverAmount += (targetHover - item.hoverAmount) * hoverAlpha;
        // Grounded hover pop lifts ONLY contentGroup so the plinth stays flush with the street road.
        const hoverXZ = 1 + item.hoverAmount * 0.045;
        const hoverYScale = 1 + item.hoverAmount * 0.065;
        item.contentGroup.scale.set(hoverXZ, hoverYScale, hoverXZ);
        item.contentGroup.position.y = 0;

        _localCam.copy(camPos).sub(item.root.position);
        state.animator.step(dtSeconds, item.rigs, _localCam);
      }
    },

    dispose(state: StreetAddonState): void {
      clearStreetState(state);
      state.interactions?.dispose();
      state.host.registerControlsBridge(null);
      state.host.registerPickSync(null);
      state.unregisterHooks?.();
      state.unregisterHooks = null;
      if (activeState === state) activeState = null;
    },

    setGridSpecs,
    flyToSpecFromGrid,
    flyBackToStreet,
    getInteractions: () => activeState?.interactions ?? null,
    getAnimator: () => activeState?.animator ?? new MascotAnimator(),
    getMode: () => activeState?.mode ?? 'single',
    hasParkedStreet: () => Boolean(activeState?.parkedStreet),
    getHoveredSpecId: () => activeState?.hoveredGridSpecId ?? null,
  };
}
