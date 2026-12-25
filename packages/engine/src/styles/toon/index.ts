import * as THREE from 'three/webgpu';
import type { EnvironmentSpec, PaletteSpec, StylePlugin, TinySceneSpec } from '@tinyverse/schema';
import {
  createParticleUniforms,
  createSharedSceneUniforms,
  type ParticleUniformsHandle,
  type SharedSceneUniformsHandle,
} from '../../materials/index';
import {
  createBackdropMesh,
  createCloudSystem,
  createSunSystem,
  isoPos,
  type BackdropHandle,
  type CloudSystemHandle,
  type SunSystemHandle,
} from './atmosphere';
import { createInteriorWindowMaterial } from './interiorWindow';
import { MOOD_ORDER, MOOD_PRESETS, lerpMoodValues, type MoodValues } from './moods';
import { createParticleSystem, createWeatherParticles } from './particles';
import {
  WEATHER_ORDER,
  WEATHER_PRESETS,
  beaufortLevelInfo,
  combineAtmosphere,
  computeSunState,
  fetchWeatherForCoords,
  kmhToBeaufort,
  lerpWeatherValues,
  mapWmoCodeToWeather,
  type BeaufortInfo,
  type DetectedWeather,
  type SunState,
  type WeatherValues,
} from './weather';

export {
  MOOD_ORDER,
  MOOD_PRESETS,
  WEATHER_ORDER,
  WEATHER_PRESETS,
  beaufortLevelInfo,
  combineAtmosphere,
  computeSunState,
  createBackdropMesh,
  createCloudSystem,
  createInteriorWindowMaterial,
  createParticleSystem,
  createSunSystem,
  createWeatherParticles,
  fetchWeatherForCoords,
  isoPos,
  kmhToBeaufort,
  lerpMoodValues,
  lerpWeatherValues,
  mapWmoCodeToWeather,
  type BackdropHandle,
  type BeaufortInfo,
  type CloudSystemHandle,
  type DetectedWeather,
  type MoodValues,
  type SunState,
  type SunSystemHandle,
  type WeatherValues,
};

export interface ToonStyleContext {
  scene?: THREE.Scene;
  uniforms?: SharedSceneUniformsHandle;
  camera?: THREE.Camera;
  originY?: number;
  steamOrigin?: [number, number, number];
  light?: THREE.DirectionalLight;
  ambientLight?: THREE.AmbientLight;
  outlineWidth?: number;
  enableBackdrop?: boolean;
  enableCelestial?: boolean;
  enableClouds?: boolean;
  enableParticles?: boolean;
}

export interface ToonStyleState {
  uniforms: SharedSceneUniformsHandle;
  particleUniforms: ParticleUniformsHandle;
  root: THREE.Group;
  backdrop: BackdropHandle | null;
  sun: SunSystemHandle | null;
  clouds: CloudSystemHandle | null;
  particles: THREE.Group | null;
  weatherParticles: THREE.Group | null;
  camera: THREE.Camera | null;
  light: THREE.DirectionalLight | null;
  ambientLight: THREE.AmbientLight | null;
  hemiLight: THREE.HemisphereLight | null;
  currentMood: MoodValues;
  currentWeather: WeatherValues;
  currentCombined: MoodValues;
  windStrength: number;
}

const DEFAULT_CAMERA_POS = new THREE.Vector3(3, 3, 3);
const toonOwnedLightsMap = new WeakMap<
  ToonStyleState,
  Array<THREE.HemisphereLight | THREE.DirectionalLight>
>();

function disposeGroupMeshes(group: THREE.Group | null): void {
  if (!group) return;
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (!disposedGeos.has(obj.geometry)) {
        disposedGeos.add(obj.geometry);
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && !disposedMats.has(m)) {
          disposedMats.add(m);
          m.dispose();
        }
      }
    }
  });
}

function applyEnvironmentToState(
  state: ToonStyleState,
  env: EnvironmentSpec,
  _palette: PaletteSpec,
): void {
  const moodPreset = MOOD_PRESETS[env.mood] ?? MOOD_PRESETS.day;
  const weatherPreset = WEATHER_PRESETS[env.weather ?? 'clear'] ?? WEATHER_PRESETS.clear;
  const combined = combineAtmosphere(moodPreset, weatherPreset);
  const beaufort =
    env.windSpeedKmh !== undefined
      ? kmhToBeaufort(env.windSpeedKmh)
      : env.windLevel !== undefined
        ? beaufortLevelInfo(env.windLevel)
        : kmhToBeaufort(0);

  state.currentMood = { ...moodPreset };
  state.currentWeather = { ...weatherPreset };
  state.currentCombined = combined;
  state.windStrength = beaufort.strength;

  state.uniforms.setLightColor(combined.lightColor);
  state.uniforms.setShadowTint(combined.shadowTint);
  state.uniforms.setSnowAmount(weatherPreset.snowAmount);
  state.uniforms.setWindowEmissive(combined.windowEmissive);

  state.particleUniforms.setFireflyOpacity(combined.fireflyOpacity);
  state.particleUniforms.setRainOpacity(weatherPreset.rainOpacity);
  state.particleUniforms.setSnowOpacity(weatherPreset.snowParticleOpacity);
  state.particleUniforms.setWindStrength(beaufort.strength);

  state.backdrop?.setColors(combined.bgTop, combined.bgBottom);
  state.sun?.setState(computeSunState(moodPreset, weatherPreset, env.mood));
  state.clouds?.setAppearance(
    weatherPreset.cloudOpacity,
    weatherPreset.cloudScale,
    weatherPreset.cloudTint,
  );

  if (state.light) {
    state.light.color.set(combined.lightColor);
    state.light.intensity = combined.lightIntensity;
  }
  if (state.ambientLight) {
    state.ambientLight.color.set(combined.shadowTint);
  }
  if (state.hemiLight) {
    state.hemiLight.color.set(combined.lightColor);
    state.hemiLight.groundColor.set(combined.shadowTint);
    state.hemiLight.intensity = 0.35 + 0.55 * combined.lightIntensity;
  }
}

/**
 * Storybook cel-shaded toon style plugin implementing `@tinyverse/schema`'s `StylePlugin`.
 * All TSL node construction is strictly encapsulated in `packages/engine/src/materials/`.
 */
export function createToonStyle(): StylePlugin<ToonStyleContext, ToonStyleState> {
  return {
    id: 'toon',
    description:
      'Storybook cel-shaded toon style with inverted-hull outlines, pastel backdrop, celestial sun, clouds, and vertex-animated particles.',

    setup(context: ToonStyleContext, spec: TinySceneSpec): ToonStyleState {
      const uniforms = context.uniforms ?? createSharedSceneUniforms();
      if (context.outlineWidth !== undefined) {
        uniforms.setOutlineWidth(context.outlineWidth);
      }
      const particleUniforms = createParticleUniforms();
      const root = new THREE.Group();
      root.name = 'toon_style_atmosphere';

      const inkHex = spec.palette.ink || '#1F1A17';
      const originY =
        context.originY ??
        (spec.container.shape === 'parametric_tiers'
          ? spec.container.tiers.reduce((sum, t) => sum + t.height, 0)
          : spec.container.shape === 'custom_glb'
            ? spec.container.targetHeight ?? 0.4
            : spec.container.height);

      const backdrop = context.enableBackdrop === false ? null : createBackdropMesh();
      const sun = context.enableCelestial === false ? null : createSunSystem(uniforms, inkHex);
      const clouds = context.enableClouds === false ? null : createCloudSystem(uniforms, inkHex);
      const particles =
        context.enableParticles === false
          ? null
          : createParticleSystem(
              spec.environment.particles ?? [],
              originY,
              particleUniforms,
              context.steamOrigin,
            );
      const weatherParticles =
        context.enableParticles === false ? null : createWeatherParticles(particleUniforms);

      if (backdrop) root.add(backdrop.mesh);
      if (sun) root.add(sun.group);
      if (clouds) root.add(clouds.group);
      if (particles) root.add(particles);
      if (weatherParticles) root.add(weatherParticles);

      const ownedLights: Array<THREE.HemisphereLight | THREE.DirectionalLight> = [];
      let dirLight: THREE.DirectionalLight | null = context.light ?? null;
      let hemiLight: THREE.HemisphereLight | null = null;
      if (!dirLight) {
        dirLight = new THREE.DirectionalLight(MOOD_PRESETS.day.lightColor, MOOD_PRESETS.day.lightIntensity);
        dirLight.name = 'toon-key-light';
        dirLight.position.set(2.5, 4.2, 3.0);
        dirLight.castShadow = false;
        root.add(dirLight);
        ownedLights.push(dirLight);
      }
      if (!context.ambientLight) {
        hemiLight = new THREE.HemisphereLight(
          MOOD_PRESETS.day.lightColor,
          MOOD_PRESETS.day.shadowTint,
          0.9,
        );
        hemiLight.name = 'toon-hemi-light';
        root.add(hemiLight);
        ownedLights.push(hemiLight);
      }

      if (context.scene) {
        context.scene.add(root);
      }

      const state: ToonStyleState = {
        uniforms,
        particleUniforms,
        root,
        backdrop,
        sun,
        clouds,
        particles,
        weatherParticles,
        camera: context.camera ?? null,
        light: dirLight,
        ambientLight: context.ambientLight ?? null,
        hemiLight,
        currentMood: { ...MOOD_PRESETS.day },
        currentWeather: { ...WEATHER_PRESETS.clear },
        currentCombined: { ...MOOD_PRESETS.day },
        windStrength: 0,
      };
      if (ownedLights.length > 0) {
        toonOwnedLightsMap.set(state, ownedLights);
      }

      applyEnvironmentToState(state, spec.environment, spec.palette);
      return state;
    },

    applyEnvironment(state: ToonStyleState, env: EnvironmentSpec, palette: PaletteSpec): void {
      applyEnvironmentToState(state, env, palette);
    },

    update(state: ToonStyleState, dtSeconds: number, elapsedSeconds: number): void {
      state.particleUniforms.setTime(elapsedSeconds);
      const camPos = state.camera ? state.camera.position : DEFAULT_CAMERA_POS;
      state.sun?.step(elapsedSeconds, camPos);
      state.clouds?.step(dtSeconds, state.windStrength);
    },

    dispose(state: ToonStyleState): void {
      state.backdrop?.dispose();
      state.sun?.dispose();
      state.clouds?.dispose();
      disposeGroupMeshes(state.particles);
      disposeGroupMeshes(state.weatherParticles);
      const ownedLights = toonOwnedLightsMap.get(state);
      if (ownedLights) {
        for (const light of ownedLights) {
          light.parent?.remove(light);
          light.dispose();
          if (state.light === light) state.light = null;
          if (state.hemiLight === light) state.hemiLight = null;
        }
        toonOwnedLightsMap.delete(state);
      }
      state.root.parent?.remove(state.root);
    },
  };
}
