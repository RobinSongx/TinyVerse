import {
  validateSpec,
  type AttachmentSpec,
  type CameraPresetId,
  type ContainerSpec,
  type HistoryStack,
  type InscriptionFontStyle,
  type InscriptionSpec,
  type MoodId,
  type PaletteSpec,
  type SignboardSpec,
  type StudioLightPresetId,
  type TierShape,
  type TinySceneSpec,
  type WeatherId,
} from '@tinyverse/schema';
import { boxKit } from '@tinyverse/kit-box';
import { CAKE_TOPPER_IDS, cakeKit } from '@tinyverse/kit-cake';
import { drinkKit } from '@tinyverse/kit-drink';

export type StudioKitId = 'drink' | 'box' | 'cake';
export type StudioViewMode = StudioKitId | 'street';
export type StudioRenderStyleId = 'toon' | 'studio';
export type EmbedMode = 'viewer' | 'editor' | 'street';
export type CakeTierPresetId = '4in' | '6in' | '8in' | '6in_tall' | '2tier_4_6';
export type CakePipingId = 'korean_minimal' | 'vintage_lambeth' | 'drip_ribbon';

export const STUDIO_KITS = {
  drink: drinkKit,
  box: boxKit,
  cake: cakeKit,
} as const;

export const STUDIO_KIT_LIST = [drinkKit, boxKit, cakeKit] as const;

export const STUDIO_STYLES: ReadonlyArray<{ id: StudioRenderStyleId; label: string }> = [
  { id: 'toon', label: 'Toon' },
  { id: 'studio', label: 'Studio PBR' },
];

export const STUDIO_LIGHT_PRESET_OPTIONS: ReadonlyArray<{
  id: StudioLightPresetId;
  label: string;
}> = [
  { id: 'patisserie_warm', label: 'Patisserie Warm' },
  { id: 'minimal_bright', label: 'Minimal Bright' },
  { id: 'editorial_moody', label: 'Editorial Moody' },
];

export const CAMERA_PRESET_OPTIONS: ReadonlyArray<{ id: CameraPresetId; label: string }> = [
  { id: 'hero_45', label: 'Hero 45°' },
  { id: 'front', label: 'Front' },
  { id: 'top', label: 'Top' },
  { id: 'back', label: 'Back' },
];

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

export interface CakeTierPresetOption {
  id: CakeTierPresetId;
  label: string;
  tiers: Array<{ radius: number; height: number }>;
}

export const CAKE_TIER_PRESETS: ReadonlyArray<CakeTierPresetOption> = [
  { id: '4in', label: '4"', tiers: [{ radius: 0.16, height: 0.14 }] },
  { id: '6in', label: '6"', tiers: [{ radius: 0.24, height: 0.16 }] },
  { id: '8in', label: '8"', tiers: [{ radius: 0.32, height: 0.16 }] },
  { id: '6in_tall', label: '6" Tall', tiers: [{ radius: 0.24, height: 0.24 }] },
  {
    id: '2tier_4_6',
    label: '4"+6" 2-Tier',
    tiers: [
      { radius: 0.28, height: 0.15 },
      { radius: 0.18, height: 0.14 },
    ],
  },
];

export const CAKE_SHAPE_OPTIONS: ReadonlyArray<{ id: TierShape; label: string }> = [
  { id: 'round', label: 'Round' },
  { id: 'square', label: 'Square' },
  { id: 'heart', label: 'Heart' },
];

export const CAKE_PIPING_OPTIONS: ReadonlyArray<{ id: CakePipingId; label: string }> = [
  { id: 'korean_minimal', label: 'Minimal' },
  { id: 'vintage_lambeth', label: 'Lambeth' },
  { id: 'drip_ribbon', label: 'Drip' },
];

export const INSCRIPTION_PLACEMENT_OPTIONS: ReadonlyArray<{
  id: InscriptionSpec['placement'];
  label: string;
}> = [
  { id: 'top', label: 'Top' },
  { id: 'side', label: 'Side' },
];

export const INSCRIPTION_FONT_OPTIONS: ReadonlyArray<{
  id: InscriptionFontStyle;
  label: string;
}> = [
  { id: 'handwritten', label: 'Handwritten' },
  { id: 'serif', label: 'Serif' },
  { id: 'cute', label: 'Cute' },
];

const PART_LABELS: Record<string, string> = {
  sign_hbd_gold: 'Gold HBD Sign',
  sign_cloud: 'Cloud Sign',
  sign_acrylic_heart: 'Acrylic Heart',
  candle_spiral: 'Spiral Candle',
  candle_minimal: 'Minimal Candle',
  candle_number: 'Number Candle',
  bow_satin: 'Satin Bow',
  fruit_strawberry: 'Strawberry',
  fruit_blueberry: 'Blueberry',
  macaron: 'Macaron',
  flower_daisy: 'Daisy Flower',
  pearl_chain: 'Pearl Chain',
  mini_crown: 'Mini Crown',
  potted_plant: 'Potted Plant',
  bush_cluster: 'Bush Cluster',
  cafe_table: 'Cafe Table',
};

const DEFAULT_PART_COLORS: Record<string, string> = {
  candle_spiral: '#E8B4BC',
  candle_minimal: '#FBF4E8',
  candle_number: '#DFBC70',
  bow_satin: '#E8B4BC',
  macaron: '#E6B8C2',
  flower_daisy: '#FFFDF7',
  pearl_chain: '#FAF4EA',
  mini_crown: '#DFBC70',
};

export interface KitPartOption {
  id: string;
  label: string;
}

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
  studioLightPreset?: StudioLightPresetId;
  palette?: Partial<PaletteSpec>;
  signboard?: Partial<SignboardSpec>;
}

export interface CakePatch {
  tierPreset?: CakeTierPresetId;
  shape?: TierShape;
  primaryColor?: string;
  secondaryColor?: string;
  gradient?: boolean;
  roughness?: number;
  sheen?: number;
  pipingType?: CakePipingId;
  pipingColor?: string;
  inscription?: Partial<InscriptionSpec> | null;
}

export interface AttachmentEditPatch {
  scale?: number;
  yawDeg?: number;
  color?: string;
  text?: string;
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

export function resolveKitSymbol(kitId: string): string {
  if (kitId === 'box') return 'boxKit';
  if (kitId === 'drink') return 'drinkKit';
  if (kitId === 'cake') return 'cakeKit';
  return 'customKit';
}

/**
 * Reconciles the local inscription text input draft with sanitized spec text so trailing
 * spaces are preserved while typing multi-word inscriptions, while Undo/Redo, sanitization,
 * and preset switches still resync the input cleanly.
 */
export function resolveInscriptionDraft(
  currentDraft: string,
  nextSpecText: string,
  specChanged: boolean,
): string {
  if (specChanged) return nextSpecText;
  if (nextSpecText !== currentDraft.trim()) return nextSpecText;
  return currentDraft;
}

const DEFAULT_SIGNBOARD: SignboardSpec = {
  title: 'MINI SHOP',
  subtitle: '',
  date: '2026-12-21',
  note: '',
  rating: 5,
};

const DEFAULT_INSCRIPTION: InscriptionSpec = {
  text: '',
  placement: 'top',
  color: '#3A2B28',
  fontStyle: 'handwritten',
};

export function cloneSceneSpec(spec: TinySceneSpec): TinySceneSpec {
  return JSON.parse(JSON.stringify(spec)) as TinySceneSpec;
}

export function getPresetLabel(spec: TinySceneSpec): string {
  const title = spec.surfaces.signboard?.textCanvas?.title?.trim();
  const subtitle = spec.surfaces.signboard?.textCanvas?.subtitle?.trim();
  if (title && subtitle) return `${title} · ${subtitle}`;
  if (title) return title;
  const metaLabel = spec.metadata?.label;
  if (typeof metaLabel === 'string' && metaLabel.trim().length > 0) {
    return metaLabel.trim();
  }
  return spec.id
    .replace(/^(?:tpl|cake)-/, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getStudioPresets(kitId?: StudioKitId): PresetEntry[] {
  const kitIds: StudioKitId[] = kitId ? [kitId] : ['drink', 'box', 'cake'];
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
 * Interleaves presets across composable 1x1 plinth kits (drink + box) for the 3x3 street grid.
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
  if (patch.studioLightPreset !== undefined) {
    next.environment.studioLightPreset = patch.studioLightPreset;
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
 * Switches between Toon and Studio PBR styles while preserving container, attachments, and surfaces.
 */
export function applyStylePatch(
  baseSpec: TinySceneSpec,
  nextStyle: StudioRenderStyleId,
  studioLightPreset?: StudioLightPresetId,
): { spec: TinySceneSpec; warnings: string[] } {
  const next = cloneSceneSpec(baseSpec);
  next.style = nextStyle;
  if (nextStyle === 'studio') {
    next.environment.studioLightPreset =
      studioLightPreset ?? next.environment.studioLightPreset ?? 'patisserie_warm';
  }
  return validateSpec(next);
}

export function matchCakeTierPresetId(container: ContainerSpec): CakeTierPresetId | null {
  if (container.shape !== 'parametric_tiers') return null;
  for (const preset of CAKE_TIER_PRESETS) {
    if (preset.tiers.length !== container.tiers.length) continue;
    const matched = preset.tiers.every(
      (tier, idx) =>
        Math.abs(container.tiers[idx].radius - tier.radius) < 0.005 &&
        Math.abs(container.tiers[idx].height - tier.height) < 0.005,
    );
    if (matched) return preset.id;
  }
  return null;
}

/**
 * Applies parametric cake tier layout, shape, frosting, piping, and inscription edits cleanly.
 */
export function applyCakePatch(
  baseSpec: TinySceneSpec,
  patch: CakePatch,
): { spec: TinySceneSpec; warnings: string[] } {
  const next = cloneSceneSpec(baseSpec);
  if (next.container.shape !== 'parametric_tiers') {
    return validateSpec(next);
  }

  const templateTier = next.container.tiers[0] ?? {
    radius: 0.24,
    height: 0.16,
    shape: 'round' as TierShape,
    color: next.palette.primary,
    gradient: false,
    secondaryColor: next.palette.secondary,
    roughness: 0.78,
    sheen: 0.35,
  };

  if (patch.tierPreset !== undefined) {
    const chosen = CAKE_TIER_PRESETS.find((item) => item.id === patch.tierPreset);
    if (chosen) {
      next.container.tiers = chosen.tiers.map((dim) => ({
        ...templateTier,
        radius: dim.radius,
        height: dim.height,
      }));
      const maxTopIndex = Math.max(0, chosen.tiers.length - 1);
      next.attachments = next.attachments.map((att) => {
        if (att.anchor.mode !== 'surface') return att;
        const m = /^tier_(\d+)$/.exec(att.anchor.surfaceId);
        if (!m) return att;
        const idx = Number(m[1]);
        if (idx <= maxTopIndex) return att;
        return {
          ...att,
          anchor: {
            ...att.anchor,
            surfaceId: `tier_${maxTopIndex}`,
          },
        };
      });
    }
  }

  next.container.tiers = next.container.tiers.map((tier) => ({
    ...tier,
    ...(patch.shape !== undefined ? { shape: patch.shape } : {}),
    ...(patch.primaryColor !== undefined ? { color: patch.primaryColor } : {}),
    ...(patch.secondaryColor !== undefined ? { secondaryColor: patch.secondaryColor } : {}),
    ...(patch.gradient !== undefined ? { gradient: patch.gradient } : {}),
    ...(patch.roughness !== undefined ? { roughness: patch.roughness } : {}),
    ...(patch.sheen !== undefined ? { sheen: patch.sheen } : {}),
  }));

  if (patch.primaryColor !== undefined) {
    next.palette = {
      ...next.palette,
      primary: patch.primaryColor,
      awning: [patch.primaryColor, next.palette.awning[1]],
    };
  }
  if (patch.secondaryColor !== undefined) {
    next.palette = {
      ...next.palette,
      secondary: patch.secondaryColor,
      awning: [next.palette.awning[0], patch.secondaryColor],
    };
  }

  if (patch.pipingType !== undefined || patch.pipingColor !== undefined) {
    next.topper = {
      type: patch.pipingType ?? next.topper?.type ?? 'korean_minimal',
      color: patch.pipingColor ?? next.topper?.color ?? next.palette.accent,
      accessories: next.topper?.accessories ?? [],
      ...(next.topper?.accessoryColor !== undefined
        ? { accessoryColor: next.topper.accessoryColor }
        : {}),
      ...(next.topper?.heightScale !== undefined
        ? { heightScale: next.topper.heightScale }
        : {}),
    };
    if (patch.pipingColor !== undefined) {
      next.palette = {
        ...next.palette,
        accent: patch.pipingColor,
      };
    }
  }

  if (patch.inscription !== undefined) {
    if (patch.inscription === null) {
      const restSurfaces = { ...next.surfaces };
      delete restSurfaces.inscription;
      next.surfaces = restSurfaces;
    } else {
      const current = next.surfaces.inscription?.inscription ?? DEFAULT_INSCRIPTION;
      next.surfaces = {
        ...next.surfaces,
        inscription: {
          ...(next.surfaces.inscription ?? {}),
          inscription: {
            ...current,
            ...patch.inscription,
          },
        },
      };
    }
  }

  return validateSpec(next);
}

function formatPartLabel(partId: string): string {
  if (partId in PART_LABELS) return PART_LABELS[partId];
  return partId
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function getKitPartCatalog(kitId: string): KitPartOption[] {
  if (kitId === 'cake') {
    return CAKE_TOPPER_IDS.map((id) => ({ id, label: formatPartLabel(id) }));
  }
  const kit = STUDIO_KITS[kitId as StudioKitId];
  if (!kit?.parts) return [];
  return Object.keys(kit.parts).map((id) => ({ id, label: formatPartLabel(id) }));
}

function nextAttachmentId(existing: AttachmentSpec[], partId: string): string {
  const used = new Set(existing.map((a) => a.id));
  let index = 1;
  while (used.has(`part_${partId}_${index}`)) {
    index += 1;
  }
  return `part_${partId}_${index}`;
}

function pickAvailableSlot(spec: TinySceneSpec): string {
  const layoutSlots =
    spec.kit === 'drink' && spec.layout
      ? Object.keys(drinkKit.slots?.[spec.layout] ?? {})
      : [];
  const usedSlots = new Set(
    spec.attachments
      .filter((a) => a.anchor.mode === 'slot')
      .map((a) => (a.anchor.mode === 'slot' ? a.anchor.slotId : '')),
  );
  const unused = layoutSlots.find((slotId) => !usedSlots.has(slotId));
  return unused ?? layoutSlots[0] ?? 'corner_left';
}

export function addAttachmentToSpec(
  baseSpec: TinySceneSpec,
  partId: string,
): { spec: TinySceneSpec; warnings: string[]; addedId: string } {
  const next = cloneSceneSpec(baseSpec);
  const id = nextAttachmentId(next.attachments, partId);
  const count = next.attachments.length;
  const offsetAngle = count * 1.15;

  const anchor: AttachmentSpec['anchor'] =
    next.container.shape === 'parametric_tiers'
      ? {
          mode: 'surface',
          surfaceId: 'tier_0',
          uv: [
            Number((0.5 + Math.cos(offsetAngle) * 0.14).toFixed(3)),
            Number((0.5 + Math.sin(offsetAngle) * 0.14).toFixed(3)),
          ],
        }
      : {
          mode: 'slot',
          slotId: pickAvailableSlot(next),
        };

  const defaultColor = DEFAULT_PART_COLORS[partId];
  const attachment: AttachmentSpec = {
    id,
    kind: 'procedural_3d',
    anchor,
    source: {
      partId,
      ...(defaultColor !== undefined ? { color: defaultColor } : {}),
      ...(partId === 'candle_number' ? { text: '1' } : {}),
    },
    transform: {
      scale: 1,
      yawDeg: 0,
    },
  };

  next.attachments.push(attachment);
  const validated = validateSpec(next);
  return {
    spec: validated.spec,
    warnings: validated.warnings,
    addedId: id,
  };
}

export function updateAttachmentInSpec(
  baseSpec: TinySceneSpec,
  attachmentId: string,
  patch: AttachmentEditPatch,
): { spec: TinySceneSpec; warnings: string[] } {
  const next = cloneSceneSpec(baseSpec);
  next.attachments = next.attachments.map((att) => {
    if (att.id !== attachmentId) return att;
    const nextSource = { ...att.source };
    if (patch.color !== undefined) {
      nextSource.color = patch.color;
    }
    if (patch.text !== undefined) {
      const trimmed = patch.text.trim();
      if (trimmed.length > 0) {
        nextSource.text = trimmed;
      } else {
        delete nextSource.text;
      }
    }
    const nextTransform = {
      ...(att.transform ?? {}),
      ...(patch.scale !== undefined ? { scale: patch.scale } : {}),
      ...(patch.yawDeg !== undefined ? { yawDeg: patch.yawDeg } : {}),
    };
    return {
      ...att,
      source: nextSource,
      transform: nextTransform,
    };
  });
  return validateSpec(next);
}

export function removeAttachmentFromSpec(
  baseSpec: TinySceneSpec,
  attachmentId: string,
): { spec: TinySceneSpec; warnings: string[] } {
  const next = cloneSceneSpec(baseSpec);
  next.attachments = next.attachments.filter((att) => att.id !== attachmentId);
  return validateSpec(next);
}

export function applyDragToAttachment(
  baseSpec: TinySceneSpec,
  attachmentId: string,
  surfaceId: string,
  uv: [number, number],
): { spec: TinySceneSpec; warnings: string[] } {
  const next = cloneSceneSpec(baseSpec);
  next.attachments = next.attachments.map((att) => {
    if (att.id !== attachmentId) return att;
    const offsetY = att.anchor.mode === 'surface' ? att.anchor.offsetY : undefined;
    return {
      ...att,
      anchor: {
        mode: 'surface',
        surfaceId,
        uv: [Number(uv[0].toFixed(4)), Number(uv[1].toFixed(4))],
        ...(offsetY !== undefined ? { offsetY } : {}),
      },
    };
  });
  return validateSpec(next);
}

/**
 * Pushes a snapshot onto HistoryStack only when it differs from the current entry,
 * guaranteeing one clean undo step per committed edit or drag completion.
 */
export function pushHistoryIfChanged(
  history: HistoryStack<TinySceneSpec>,
  nextSpec: TinySceneSpec,
): boolean {
  if (JSON.stringify(history.current) === JSON.stringify(nextSpec)) {
    return false;
  }
  history.push(nextSpec);
  return true;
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
