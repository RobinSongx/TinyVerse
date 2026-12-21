import sharp from 'sharp';
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_INK,
  PLINTH_SIZE,
  validateSpec,
  type AttachmentSpec,
  type ContainerSpec,
  type KitPromptPack,
  type MoodId,
  type PaletteSpec,
  type ParticleKind,
  type PlinthSpec,
  type SurfaceSpec,
  type TinySceneSpec,
  type TopperAccessory,
  type TopperSpec,
  type WeatherId,
} from '@tinyverse/schema';
import type { AiHints, AiScenePlan } from '../types';

export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
export const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const MOODS = new Set<MoodId>(['day', 'sunset', 'night']);
const WEATHERS = new Set<WeatherId>(['clear', 'cloudy', 'rain', 'snow']);
const PARTICLES = new Set<ParticleKind>(['steam', 'sakura', 'leaves', 'fireflies']);
const ACCESSORIES = new Set<TopperAccessory>(['stopper', 'chimney', 'straw', 'flag', 'sprinkles']);
const CHROMA_CANDIDATES: ReadonlyArray<{ hex: string; hue: number }> = [
  { hex: '#FF00FF', hue: 300 },
  { hex: '#00FF00', hue: 120 },
  { hex: '#0033FF', hue: 228 },
];

const DEFAULT_PALETTE: PaletteSpec = {
  primary: '#F2EAE0',
  secondary: '#D4A878',
  accent: '#4DA3D9',
  awning: ['#4DA3D9', '#FFFDF8'],
  ink: DEFAULT_INK,
};

export interface ImageSanitizeOptions {
  mimeType?: string;
  maxBytes?: number;
  minSide?: number;
  maxSide?: number;
  quality?: number;
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function parseHex(hex: string): [number, number, number] {
  const clean = String(hex).replace(/^#/, '').trim();
  const expanded =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    throw new Error(`Invalid hex color: "${hex}"`);
  }
  return [
    parseInt(expanded.slice(0, 2), 16),
    parseInt(expanded.slice(2, 4), 16),
    parseInt(expanded.slice(4, 6), 16),
  ];
}

export function toHex(r: number, g: number, b: number): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0').toUpperCase();
  return `#${c(r)}${c(g)}${c(b)}`;
}

function rgbToHue(r: number, g: number, b: number): { hue: number; sat: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  if (delta < 0.08) return { hue: 0, sat: 0 };
  let h = 0;
  if (max === rn) h = ((gn - bn) / delta) % 6;
  else if (max === gn) h = (bn - rn) / delta + 2;
  else h = (rn - gn) / delta + 4;
  return { hue: (h * 60 + 360) % 360, sat: max === 0 ? 0 : delta / max };
}

function circularHueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Picks a pure chroma-key background color farthest in hue from the scene palette
 * so foreground stickers never collide with the background key.
 */
export function chooseChromaKey(hexPalette: string[]): string {
  const hues: number[] = [];
  for (const hex of hexPalette) {
    if (!HEX_COLOR_RE.test(hex.trim())) continue;
    const [r, g, b] = parseHex(hex);
    const { hue, sat } = rgbToHue(r, g, b);
    if (sat >= 0.12) hues.push(hue);
  }
  if (hues.length === 0) return '#FF00FF';

  let best = CHROMA_CANDIDATES[0].hex;
  let bestDist = -1;
  for (const candidate of CHROMA_CANDIDATES) {
    let minDist = Infinity;
    for (const h of hues) {
      minDist = Math.min(minDist, circularHueDistance(candidate.hue, h));
    }
    if (minDist > bestDist) {
      bestDist = minDist;
      best = candidate.hex;
    }
  }
  return best;
}

export function decodeBase64Image(
  imageBase64: string,
  mimeType?: string,
  maxBytes = MAX_IMAGE_BYTES,
): Buffer {
  if (mimeType !== undefined && !ALLOWED_IMAGE_MIMES.has(mimeType)) {
    throw new Error(`Unsupported image MIME type "${mimeType}"; expected JPEG, PNG, or WebP`);
  }
  const clean = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const buf = Buffer.from(clean, 'base64');
  if (buf.length === 0 || buf.length > maxBytes) {
    throw new Error(`Image byte size (${buf.length}) must be between 1 and ${maxBytes}`);
  }
  return buf;
}

/**
 * Auto-rotates via EXIF, bounds image dimensions to safe VLM/image-gen limits,
 * and re-encodes to stripped JPEG so downstream providers receive clean bytes.
 */
export async function sanitizeInputImage(
  rawBuffer: Buffer,
  options: ImageSanitizeOptions = {},
): Promise<Buffer> {
  const {
    mimeType,
    maxBytes = MAX_IMAGE_BYTES,
    minSide = 256,
    maxSide = 1536,
    quality = 88,
  } = options;

  if (mimeType !== undefined && !ALLOWED_IMAGE_MIMES.has(mimeType)) {
    throw new Error(`Unsupported image MIME type "${mimeType}"; expected JPEG, PNG, or WebP`);
  }
  if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
    throw new Error('Input image buffer is empty');
  }
  if (rawBuffer.length > maxBytes) {
    throw new Error(`Image exceeds maximum allowed size of ${maxBytes} bytes`);
  }

  const rotated = await sharp(rawBuffer).rotate().toBuffer({ resolveWithObject: true });
  let pipe = sharp(rotated.data);
  const w = rotated.info.width ?? 0;
  const h = rotated.info.height ?? 0;
  if (w > 0 && h > 0) {
    let targetW = w;
    let targetH = h;
    const shortest = Math.min(targetW, targetH);
    if (shortest < minSide) {
      const upScale = Math.ceil(minSide / shortest);
      targetW = Math.round(targetW * upScale);
      targetH = Math.round(targetH * upScale);
    }
    const longest = Math.max(targetW, targetH);
    if (longest > maxSide) {
      const downScale = maxSide / longest;
      targetW = Math.max(1, Math.round(targetW * downScale));
      targetH = Math.max(1, Math.round(targetH * downScale));
    }
    if (targetW !== w || targetH !== h) {
      pipe = pipe.resize(targetW, targetH, { fit: 'fill' });
    }
  }
  return pipe.jpeg({ quality }).toBuffer();
}

export function stripJsonCodeFence(text: string): string {
  return String(text)
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
}

function extractBalancedJsonSpan(text: string): string | null {
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

/**
 * Tolerantly parses raw LLM JSON (including prose-wrapped or fenced output) into a normalized
 * `AiScenePlan`. Never throws; falls back to defaults and surfaces parse warnings on `plan.warnings`.
 */
export function safeParseScenePlanJson(rawText: string, hints: AiHints = {}): AiScenePlan {
  const warnings: string[] = [];
  const text = String(rawText ?? '').trim();
  const candidates: string[] = [];

  if (text.length > 0) {
    candidates.push(stripJsonCodeFence(text));
    const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
    let match: RegExpExecArray | null = fenceRe.exec(text);
    while (match !== null) {
      if (match[1]?.trim()) candidates.push(match[1].trim());
      match = fenceRe.exec(text);
    }
    const balanced = extractBalancedJsonSpan(text);
    if (balanced) candidates.push(balanced);
  }

  let parsed: unknown = null;
  let lastError: string | null = null;
  let foundObject = false;

  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (isRecord(value)) {
        parsed = value;
        foundObject = true;
        break;
      }
      lastError = 'parsed JSON value was not an object';
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  if (!foundObject) {
    warnings.push(
      `VLM JSON parse failed, falling back to default scene plan${lastError ? `: ${lastError}` : ''}`,
    );
    parsed = {};
  }

  const plan = normalizeScenePlan(parsed, hints);
  return warnings.length > 0 ? { ...plan, warnings } : plan;
}

function clampText(raw: unknown, fallback: string, maxLen: number): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0) return fallback;
  if (trimmed.length <= maxLen) return trimmed;
  const sliced = trimmed.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace >= Math.floor(maxLen * 0.5) ? sliced.slice(0, lastSpace) : sliced).trim();
}

function pickHex(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && HEX_COLOR_RE.test(raw.trim())) {
    const [r, g, b] = parseHex(raw);
    return toHex(r, g, b);
  }
  return fallback;
}

function normalizeContainer(raw: unknown, kit: string): ContainerSpec {
  if (isRecord(raw)) {
    if (raw.shape === 'rounded_box') {
      return {
        shape: 'rounded_box',
        width: typeof raw.width === 'number' ? raw.width : 0.34,
        depth: typeof raw.depth === 'number' ? raw.depth : 0.3,
        height: typeof raw.height === 'number' ? raw.height : 0.38,
        bevelRadius: typeof raw.bevelRadius === 'number' ? raw.bevelRadius : 0.025,
      };
    }
    if (raw.shape === 'parametric_tiers' && Array.isArray(raw.tiers)) {
      return {
        shape: 'parametric_tiers',
        tiers: raw.tiers
          .filter(isRecord)
          .slice(0, 6)
          .map((t) => ({
            radius: typeof t.radius === 'number' ? t.radius : 0.22,
            height: typeof t.height === 'number' ? t.height : 0.16,
          })),
      };
    }
    if (raw.shape === 'frustum') {
      return {
        shape: 'frustum',
        topRadius: typeof raw.topRadius === 'number' ? raw.topRadius : 0.22,
        bottomRadius: typeof raw.bottomRadius === 'number' ? raw.bottomRadius : 0.16,
        height: typeof raw.height === 'number' ? raw.height : 0.4,
        translucent: Boolean(raw.translucent),
        ...(typeof raw.liquidColor === 'string' && HEX_COLOR_RE.test(raw.liquidColor)
          ? { liquidColor: raw.liquidColor }
          : {}),
      };
    }
  }
  if (kit === 'box') {
    return {
      shape: 'rounded_box',
      width: 0.34,
      depth: 0.3,
      height: 0.38,
      bevelRadius: 0.025,
      lidStyle: 'flat',
    };
  }
  return {
    shape: 'frustum',
    topRadius: 0.22,
    bottomRadius: 0.16,
    height: 0.4,
    translucent: false,
  };
}

export function normalizeScenePlan(raw: unknown, hints: AiHints = {}): AiScenePlan {
  const rec = isRecord(raw) ? raw : {};
  const kit =
    hints.kit?.trim() ||
    (typeof rec.kit === 'string' && rec.kit.trim()) ||
    'drink';
  const style =
    hints.style?.trim() ||
    (typeof rec.style === 'string' && rec.style.trim()) ||
    'toon';
  const title = clampText(hints.title ?? rec.title, kit === 'box' ? 'GIFT BOX' : 'TINY SHOP', 18);
  const subtitle = clampText(hints.subtitle ?? rec.subtitle, 'Daily Edition', 22);
  const badge = clampText(hints.badge ?? rec.badge, 'NEW', 8);
  const note = clampText(hints.note ?? rec.note, '', 48);
  const date = clampText(hints.date ?? rec.date, '2026-12-21', 16);

  const rawPalette = isRecord(rec.palette) ? rec.palette : {};
  const primary = pickHex(rawPalette.primary, DEFAULT_PALETTE.primary);
  const secondary = pickHex(rawPalette.secondary, DEFAULT_PALETTE.secondary);
  const accent = pickHex(rawPalette.accent, DEFAULT_PALETTE.accent);
  const awning: [string, string] =
    Array.isArray(rawPalette.awning) && rawPalette.awning.length === 2
      ? [
          pickHex(rawPalette.awning[0], accent),
          pickHex(rawPalette.awning[1], '#FFFDF8'),
        ]
      : [accent, '#FFFDF8'];
  const ink = pickHex(rawPalette.ink, DEFAULT_INK);

  const palette: PaletteSpec = { primary, secondary, accent, awning, ink };

  const rawTopper = isRecord(rec.topper) ? rec.topper : undefined;
  const topperType =
    hints.topperType?.trim() ||
    (typeof rec.topperType === 'string' && rec.topperType.trim()) ||
    (typeof rawTopper?.type === 'string' && rawTopper.type.trim()) ||
    'flat_lid';

  const rawAccessories = Array.isArray(rec.accessories)
    ? rec.accessories
    : Array.isArray(rawTopper?.accessories)
      ? rawTopper.accessories
      : [];
  let accessories = rawAccessories.filter(
    (a): a is TopperAccessory => typeof a === 'string' && ACCESSORIES.has(a as TopperAccessory),
  );

  let particles = Array.isArray(rec.particles)
    ? rec.particles.filter((p): p is ParticleKind => typeof p === 'string' && PARTICLES.has(p as ParticleKind))
    : [];

  // Prevent hot steam/stopper artifacts on cold dome-lid cups
  if (topperType === 'dome_lid') {
    accessories = ['straw'];
    particles = particles.filter((p) => p !== 'steam');
  }

  const topper: TopperSpec = {
    type: topperType,
    color: pickHex(rec.topperColor ?? rawTopper?.color, secondary),
    accessories,
  };

  const plinth: PlinthSpec = {
    style: isRecord(rec.plinth) && rec.plinth.style === 'stone_tile' ? 'stone_tile' : 'grass_curb',
    size: PLINTH_SIZE,
  };

  const layout =
    hints.layout?.trim() ||
    (typeof rec.layout === 'string' && rec.layout.trim()) ||
    (kit === 'box' ? 'front_window' : 'curved_stair_flat');

  const mood: MoodId =
    hints.mood && MOODS.has(hints.mood)
      ? hints.mood
      : typeof rec.mood === 'string' && MOODS.has(rec.mood as MoodId)
        ? (rec.mood as MoodId)
        : 'day';

  const weather: WeatherId | undefined =
    hints.weather && WEATHERS.has(hints.weather)
      ? hints.weather
      : typeof rec.weather === 'string' && WEATHERS.has(rec.weather as WeatherId)
        ? (rec.weather as WeatherId)
        : undefined;

  const chromaKey =
    hints.chromaKey && HEX_COLOR_RE.test(hints.chromaKey)
      ? hints.chromaKey
      : chooseChromaKey([primary, secondary, accent]);

  const container = normalizeContainer(rec.container, kit);

  return {
    kit,
    style,
    title,
    subtitle,
    badge,
    note,
    date,
    layout,
    container,
    topper,
    plinth,
    palette,
    particles,
    mood,
    ...(weather !== undefined ? { weather } : {}),
    ...(hints.windSpeedKmh !== undefined ? { windSpeedKmh: hints.windSpeedKmh } : {}),
    ...(hints.city !== undefined ? { city: hints.city } : {}),
    chromaKey,
    ...(hints.promptPack ? { promptPack: hints.promptPack } : {}),
    ...(isRecord(rec.metadata) ? { metadata: { ...rec.metadata } } : {}),
  };
}

export interface AssembleAssetUrls {
  wrapUrl?: string | null;
  stickerSheetUrl?: string | null;
  topperUrl?: string | null;
}

export function buildDefaultAttachments(
  sheetUri: string | null | undefined,
  chromaKey: string,
): AttachmentSpec[] {
  const srcBase = {
    ...(sheetUri ? { assetUri: sheetUri } : {}),
    grid: [3, 2] as [number, number],
    chromaKey,
  };
  return [
    {
      id: 'mascot_front',
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: 'door_front' },
      source: { ...srcBase, cell: [0, 0] },
      behavior: { style: 'extruded', action: 'bounce' },
    },
    {
      id: 'mascot_upper',
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: 'balcony_upper' },
      source: { ...srcBase, cell: [1, 0] },
      behavior: { style: 'extruded', action: 'wave' },
    },
    {
      id: 'prop_left',
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: 'corner_left' },
      source: { ...srcBase, cell: [0, 1] },
      behavior: { style: 'billboard', action: 'none' },
    },
    {
      id: 'prop_right',
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: 'corner_right' },
      source: { ...srcBase, cell: [1, 1] },
      behavior: { style: 'billboard', action: 'none' },
    },
  ];
}

export function assembleTinySceneSpecWithWarnings(
  plan: AiScenePlan,
  id: string,
  assets: AssembleAssetUrls = {},
  options: {
    wrapSurfaceId?: string;
    topperSurfaceId?: string;
    defaultStickers?: string | null;
    defaultAttachments?: AttachmentSpec[];
  } = {},
): { spec: TinySceneSpec; warnings: string[] } {
  const wrapSurfaceId = options.wrapSurfaceId ?? 'body';
  const topperSurfaceId = options.topperSurfaceId ?? 'topper';
  const wrapAlbedo = assets.wrapUrl ?? null;

  const surfaces: Record<string, SurfaceSpec> = {
    [wrapSurfaceId]: {
      color: plan.palette.primary,
      maps: { albedo: wrapAlbedo },
    },
    signboard: {
      textCanvas: {
        title: plan.title,
        subtitle: plan.subtitle,
        date: plan.date,
        note: plan.note,
        rating: 5,
        badge: plan.badge,
      },
    },
  };

  if (assets.topperUrl) {
    surfaces[topperSurfaceId] = {
      color: plan.topper?.color ?? plan.palette.secondary,
      maps: { albedo: assets.topperUrl },
    };
  }

  const effectiveSheetUri = assets.stickerSheetUrl ?? options.defaultStickers ?? null;
  const attachments: AttachmentSpec[] = options.defaultAttachments
    ? options.defaultAttachments.map((att) => {
        if (att.kind !== 'cutout_25d') return att;
        const assetUri = assets.stickerSheetUrl ?? att.source.assetUri ?? options.defaultStickers ?? undefined;
        return {
          ...att,
          source: {
            ...att.source,
            ...(assetUri ? { assetUri } : {}),
            ...(att.source.chromaKey ? {} : { chromaKey: plan.chromaKey }),
          },
        };
      })
    : buildDefaultAttachments(effectiveSheetUri, plan.chromaKey);

  const rawSpec: TinySceneSpec = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id,
    kit: plan.kit,
    style: plan.style,
    container: plan.container,
    surfaces,
    attachments,
    ...(plan.layout ? { layout: plan.layout } : {}),
    ...(plan.topper ? { topper: plan.topper } : {}),
    ...(plan.plinth ? { plinth: plan.plinth } : {}),
    palette: plan.palette,
    environment: {
      mood: plan.mood,
      ...(plan.weather !== undefined ? { weather: plan.weather } : {}),
      ...(plan.windSpeedKmh !== undefined ? { windSpeedKmh: plan.windSpeedKmh } : {}),
      ...(plan.city !== undefined ? { city: plan.city } : {}),
      ...(plan.particles.length > 0 ? { particles: plan.particles } : {}),
    },
    ...(plan.metadata ? { metadata: plan.metadata } : {}),
  };

  return validateSpec(rawSpec);
}

export function assembleTinySceneSpec(
  plan: AiScenePlan,
  id: string,
  assets: AssembleAssetUrls = {},
  options: {
    wrapSurfaceId?: string;
    topperSurfaceId?: string;
    defaultStickers?: string | null;
    defaultAttachments?: AttachmentSpec[];
  } = {},
): TinySceneSpec {
  return assembleTinySceneSpecWithWarnings(plan, id, assets, options).spec;
}

export function buildVlmPrompt(hints: AiHints = {}, userPrompt?: string): string {
  const base =
    hints.promptPack?.vlmSystemPrompt ??
    'Analyze the subject photo and/or text description and return a single JSON object describing a charming miniature 3D diorama scene.';
  const hintParts: string[] = [];
  if (hints.kit) hintParts.push(`kit="${hints.kit}"`);
  if (hints.title) hintParts.push(`title="${hints.title}"`);
  if (hints.layout) hintParts.push(`layout="${hints.layout}"`);
  if (hints.topperType) hintParts.push(`topperType="${hints.topperType}"`);
  if (userPrompt) hintParts.push(`description="${userPrompt}"`);
  return [
    base,
    'Return strict JSON with keys: kit, style, title, subtitle, badge, layout, topperType, topperColor, accessories, particles, palette{primary,secondary,accent,awning[2],ink}.',
    hintParts.length > 0 ? `User hints: ${hintParts.join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildWrapPrompt(plan: AiScenePlan): string {
  if (plan.promptPack?.wrapPromptTemplate) {
    return plan.promptPack.wrapPromptTemplate
      .replaceAll('{{title}}', plan.title)
      .replaceAll('{{subtitle}}', plan.subtitle)
      .replaceAll('{{primary}}', plan.palette.primary)
      .replaceAll('{{accent}}', plan.palette.accent);
  }
  return [
    `Flat seamless panoramic wrap texture for a miniature ${plan.kit} diorama.`,
    `Base color ${plan.palette.primary}, accent ${plan.palette.accent}, dark ink ${plan.palette.ink}.`,
    `Center emblem reads "${plan.title}" (${plan.subtitle}).`,
    'Clean cel-shaded illustration style, matching left and right horizontal borders, no perspective distortion, no 3D shadows.',
  ].join(' ');
}

export function buildStickerSheetPrompt(plan: AiScenePlan): string {
  if (plan.promptPack?.stickerSheetPromptTemplate) {
    return plan.promptPack.stickerSheetPromptTemplate
      .replaceAll('{{chromaKey}}', plan.chromaKey)
      .replaceAll('{{accent}}', plan.palette.accent)
      .replaceAll('{{kit}}', plan.kit);
  }
  return [
    `A clean 3x2 grid sticker sheet on a completely flat solid ${plan.chromaKey} chroma-key background.`,
    `Top row: 3 cute miniature mascot characters wearing ${plan.palette.accent} accents.`,
    `Bottom row: 3 small ${plan.kit}-themed decorative props (plant, package, mug/accessory).`,
    `Bold uniform ${plan.palette.ink} outlines, generous margins between every sprite, zero text, zero drop shadows.`,
  ].join(' ');
}

export function buildTopperPrompt(plan: AiScenePlan): string {
  return [
    `Top-down circular graphic seal texture for a miniature ${plan.kit} topper.`,
    `Primary color ${plan.topper?.color ?? plan.palette.secondary}, accent ${plan.palette.accent}.`,
    `Clean centered emblem reading "${plan.title}". Flat vector-like illustration, crisp ink linework.`,
  ].join(' ');
}

export function buildPhotoRenderPrompt(
  spec: TinySceneSpec,
  promptPack?: KitPromptPack,
  overridePrompt?: string,
): string {
  if (overridePrompt && overridePrompt.trim().length > 0) {
    return overridePrompt.trim();
  }
  if (promptPack?.photoRenderPromptTemplate) {
    return promptPack.photoRenderPromptTemplate
      .replaceAll('{{kit}}', spec.kit)
      .replaceAll('{{primary}}', spec.palette.primary)
      .replaceAll('{{accent}}', spec.palette.accent)
      .replaceAll('{{mood}}', spec.environment.mood);
  }
  return [
    `Photorealistic commercial studio photograph matching the exact geometry, angle, and composition of the input 3D miniature ${spec.kit} scene.`,
    `Preserve silhouette, container shape (${spec.container.shape}), color palette (${spec.palette.primary}, ${spec.palette.secondary}, ${spec.palette.accent}), and ${spec.environment.mood} mood lighting.`,
    'Crisp tabletop macro depth of field, softbox rim highlights, tactile matte paper and satin ceramic textures, realistic contact shadows.',
  ].join(' ');
}

export function appendNegativePrompt(prompt: string, negativePrompt?: string): string {
  const neg = negativePrompt?.trim();
  if (!neg) return prompt;
  return `${prompt}\nAvoid: ${neg}`;
}
