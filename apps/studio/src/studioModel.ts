import {
  validateSpec,
  type MoodId,
  type PaletteSpec,
  type SignboardSpec,
  type TinySceneSpec,
  type WeatherId,
} from '@tinyverse/schema';
import { boxKit } from '@tinyverse/kit-box';
import { drinkKit } from '@tinyverse/kit-drink';

export type StudioKitId = 'drink' | 'box';
export type StudioViewMode = StudioKitId | 'street';
export type EmbedMode = 'viewer' | 'editor' | 'street';

export const STUDIO_KITS = {
  drink: drinkKit,
  box: boxKit,
} as const;

export const STUDIO_KIT_LIST = [drinkKit, boxKit] as const;

export const STUDIO_MOODS: ReadonlyArray<{ id: MoodId; label: string }> = [
  { id: 'day', label: 'Day' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'night', label: 'Night' },
];

export const STUDIO_WEATHERS: ReadonlyArray<{ id: WeatherId; label: string }> = [
  { id: 'clear', label: 'Clear' },
  { id: 'cloudy', label: 'Cloudy' },
  { id: 'rain', label: 'Rain' },
  { id: 'snow', label: 'Snow' },
];

export interface PresetEntry {
  key: string;
  kitId: StudioKitId;
  label: string;
  spec: TinySceneSpec;
}

export interface EmbedOptions {
  kit?: string;
  mode?: EmbedMode;
  mood?: MoodId;
  weather?: WeatherId;
  src?: string;
}

export interface StudioL1Patch {
  mood?: MoodId;
  weather?: WeatherId;
  windSpeedKmh?: number;
  palette?: Partial<PaletteSpec>;
  signboard?: Partial<SignboardSpec>;
}

export interface JsonValidationOutcome {
  ok: boolean;
  spec: TinySceneSpec | null;
  warnings: string[];
  error: string | null;
}

export interface StudioMutableState {
  viewMode: StudioViewMode;
  inStreetCloseup: boolean;
  activeSpec: TinySceneSpec;
  mood: MoodId;
  weather: WeatherId;
  windSpeedKmh: number;
}

export interface StudioEngineReadyTarget {
  loadSpec(spec: TinySceneSpec): Promise<void>;
  setMood(mood: MoodId, immediate?: boolean): void;
  setWeather(weather: WeatherId, immediate?: boolean): void;
  setWindSpeed(kmh: number, immediate?: boolean): void;
}

export interface StudioStreetGridTarget {
  setGridSpecs(specs: TinySceneSpec[], options?: { autoOrbit?: boolean }): Promise<void>;
}

export interface StudioBackToStreetTarget {
  flyBackToStreet(options?: { autoOrbit?: boolean }): Promise<boolean>;
}

export function isStreetOverviewMode(viewMode: StudioViewMode, inStreetCloseup: boolean): boolean {
  return viewMode === 'street' && !inStreetCloseup;
}

const DEFAULT_SIGNBOARD: SignboardSpec = {
  title: 'MINI SHOP',
  subtitle: '',
  date: '2026-12-21',
  note: '',
  rating: 5,
};

export function cloneSceneSpec(spec: TinySceneSpec): TinySceneSpec {
  return JSON.parse(JSON.stringify(spec)) as TinySceneSpec;
}

export function getPresetLabel(spec: TinySceneSpec): string {
  const title = spec.surfaces.signboard?.textCanvas?.title?.trim();
  const subtitle = spec.surfaces.signboard?.textCanvas?.subtitle?.trim();
  if (title && subtitle) return `${title} · ${subtitle}`;
  if (title) return title;
  return spec.id
    .replace(/^tpl-/, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getStudioPresets(kitId?: StudioKitId): PresetEntry[] {
  const kitIds: StudioKitId[] = kitId ? [kitId] : ['drink', 'box'];
  const entries: PresetEntry[] = [];
  for (const id of kitIds) {
    const kit = STUDIO_KITS[id];
    for (const preset of kit.presets) {
      entries.push({
        key: `${id}:${preset.id}`,
        kitId: id,
        label: getPresetLabel(preset),
        spec: cloneSceneSpec(preset),
      });
    }
  }
  return entries;
}

export function getPresetByKey(key: string): PresetEntry | undefined {
  return getStudioPresets().find((entry) => entry.key === key);
}

/**
 * Interleaves presets across kits so even compact grids showcase both frustum and rounded_box plots.
 */
export function buildStreetGridSpecs(
  options: { maxCount?: number; includeKits?: StudioKitId[] } = {},
): TinySceneSpec[] {
  const includeKits = options.includeKits ?? ['drink', 'box'];
  const queues = includeKits.map((id) =>
    STUDIO_KITS[id].presets.map((preset) => validateSpec(cloneSceneSpec(preset)).spec),
  );
  const interleaved: TinySceneSpec[] = [];
  const maxQueueLen = queues.reduce((max, q) => Math.max(max, q.length), 0);

  for (let idx = 0; idx < maxQueueLen; idx += 1) {
    for (const queue of queues) {
      if (idx < queue.length) {
        interleaved.push(queue[idx]);
      }
    }
  }

  const limit =
    options.maxCount !== undefined && Number.isFinite(options.maxCount)
      ? Math.max(0, Math.floor(options.maxCount))
      : interleaved.length;

  return interleaved.slice(0, limit);
}

export function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function buildEmbedSnippet(options: EmbedOptions): string {
  const attrs: Array<[string, string]> = [];
  if (options.kit && options.kit.trim().length > 0) {
    attrs.push(['kit', options.kit.trim()]);
  }
  attrs.push(['mode', options.mode ?? 'viewer']);
  if (options.mood) {
    attrs.push(['mood', options.mood]);
  }
  if (options.weather) {
    attrs.push(['weather', options.weather]);
  }
  const trimmedSrc = options.src?.trim();
  if (trimmedSrc) {
    attrs.push(['src', trimmedSrc]);
  }

  const serialized = attrs
    .map(([name, val]) => `${name}="${escapeHtmlAttribute(val)}"`)
    .join(' ');
  return `<tiny-verse ${serialized}></tiny-verse>`;
}

export function applyL1Patch(
  baseSpec: TinySceneSpec,
  patch: StudioL1Patch,
): { spec: TinySceneSpec; warnings: string[] } {
  const next = cloneSceneSpec(baseSpec);

  if (patch.mood !== undefined) {
    next.environment.mood = patch.mood;
  }
  if (patch.weather !== undefined) {
    next.environment.weather = patch.weather;
  }
  if (patch.windSpeedKmh !== undefined) {
    next.environment.windSpeedKmh = patch.windSpeedKmh;
  }

  if (patch.palette) {
    next.palette = {
      ...next.palette,
      ...patch.palette,
      awning: patch.palette.awning
        ? [patch.palette.awning[0], patch.palette.awning[1]]
        : [next.palette.awning[0], next.palette.awning[1]],
    };
  }

  if (patch.signboard) {
    const existingSurface = next.surfaces.signboard ?? {};
    const existingText = existingSurface.textCanvas ?? DEFAULT_SIGNBOARD;
    next.surfaces = {
      ...next.surfaces,
      signboard: {
        ...existingSurface,
        textCanvas: {
          ...existingText,
          ...patch.signboard,
        },
      },
    };
  }

  return validateSpec(next);
}

/**
 * Synchronously applies a spec/environment edit onto a live ref-backed state object so rapid
 * sequential edits before React commits never read a stale `activeSpec`.
 */
export function commitStudioPatch(
  state: StudioMutableState,
  patch: StudioL1Patch,
): { spec: TinySceneSpec; warnings: string[]; updatedSpec: boolean } {
  if (isStreetOverviewMode(state.viewMode, state.inStreetCloseup)) {
    if (patch.mood !== undefined) state.mood = patch.mood;
    if (patch.weather !== undefined) state.weather = patch.weather;
    if (patch.windSpeedKmh !== undefined) state.windSpeedKmh = patch.windSpeedKmh;
    return { spec: state.activeSpec, warnings: [], updatedSpec: false };
  }

  const result = applyL1Patch(state.activeSpec, patch);
  state.activeSpec = result.spec;
  if (patch.mood !== undefined) state.mood = result.spec.environment.mood;
  if (patch.weather !== undefined) state.weather = result.spec.environment.weather ?? 'clear';
  if (patch.windSpeedKmh !== undefined) {
    state.windSpeedKmh = result.spec.environment.windSpeedKmh ?? 0;
  }
  return { spec: result.spec, warnings: result.warnings, updatedSpec: true };
}

/**
 * Dispatches initial scene loading once `engine.init()` resolves, honoring any mode or
 * preset switch made by the user while the renderer was still booting.
 */
export async function dispatchEngineReady(params: {
  instance: StudioEngineReadyTarget;
  streetAddon: StudioStreetGridTarget;
  streetSpecs: TinySceneSpec[];
  getState: () => Readonly<StudioMutableState>;
}): Promise<'street' | 'single'> {
  const initial = params.getState();
  if (initial.viewMode === 'street') {
    await params.streetAddon.setGridSpecs(params.streetSpecs, { autoOrbit: true });
    const latest = params.getState();
    if (latest.viewMode === 'street') {
      params.instance.setMood(latest.mood, true);
      params.instance.setWeather(latest.weather, true);
      params.instance.setWindSpeed(latest.windSpeedKmh, true);
    }
    return 'street';
  }

  await params.instance.loadSpec(initial.activeSpec);
  return 'single';
}

/**
 * Invokes `streetAddon.flyBackToStreet()` and only transitions Studio UI back to street overview
 * when the engine actually started and completed the return transition (preventing desync if
 * clicked during the 0.46s fly-in before `parkedStreet` exists).
 */
export async function returnToStreetOverview(params: {
  streetAddon: StudioBackToStreetTarget;
  getState?: () => Readonly<StudioMutableState>;
  onReturned: () => void;
}): Promise<boolean> {
  const returned = await params.streetAddon.flyBackToStreet({ autoOrbit: true });
  if (!returned) return false;
  if (params.getState && params.getState().viewMode !== 'street') return false;
  params.onReturned();
  return true;
}

export function formatSpecJson(spec: TinySceneSpec): string {
  return JSON.stringify(spec, null, 2);
}

export function parseAndValidateSpecJson(
  jsonText: string,
  fallbackSpec?: TinySceneSpec,
): JsonValidationOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to parse JSON';
    return {
      ok: false,
      spec: fallbackSpec ? cloneSceneSpec(fallbackSpec) : null,
      warnings: [`Invalid JSON: ${message}`],
      error: message,
    };
  }

  const result = validateSpec(parsed);
  return {
    ok: true,
    spec: result.spec,
    warnings: result.warnings,
    error: null,
  };
}
