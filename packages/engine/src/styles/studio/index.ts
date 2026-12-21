import type {
  EnvironmentSpec,
  MoodId,
  PaletteSpec,
  StylePlugin,
  TinySceneSpec,
  WeatherId,
} from '@tinyverse/schema';

export interface StudioStyleContext {
  defaultPreset?: string;
}

export interface StudioStyleState {
  preset: string;
  mood: MoodId;
  weather: WeatherId;
  accentHex: string;
  elapsedSeconds: number;
  disposed: boolean;
}

/**
 * Clean v0.1 contract stub for the neutral PBR studio style (planned for v0.2 expansion).
 * Exposes zero `three/tsl` types.
 */
export function createStudioStyle(): StylePlugin<StudioStyleContext, StudioStyleState> {
  return {
    id: 'studio',
    description:
      'Neutral PBR studio lighting style (v0.1 contract stub ready for v0.2 expansion).',

    setup(context: StudioStyleContext, spec: TinySceneSpec): StudioStyleState {
      return {
        preset: spec.environment.studioLightPreset ?? context.defaultPreset ?? 'neutral_softbox',
        mood: spec.environment.mood,
        weather: spec.environment.weather ?? 'clear',
        accentHex: spec.palette.accent,
        elapsedSeconds: 0,
        disposed: false,
      };
    },

    applyEnvironment(state: StudioStyleState, env: EnvironmentSpec, palette: PaletteSpec): void {
      if (env.studioLightPreset) {
        state.preset = env.studioLightPreset;
      }
      state.mood = env.mood;
      state.weather = env.weather ?? 'clear';
      state.accentHex = palette.accent;
    },

    update(state: StudioStyleState, _dtSeconds: number, elapsedSeconds: number): void {
      state.elapsedSeconds = elapsedSeconds;
    },

    dispose(state: StudioStyleState): void {
      state.disposed = true;
    },
  };
}
