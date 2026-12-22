import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_INK,
  PLINTH_SIZE,
  type AttachmentAction,
  type AttachmentAnchor,
  type AttachmentBehavior,
  type AttachmentKind,
  type AttachmentSource,
  type AttachmentSpec,
  type AttachmentStyle,
  type AttachmentTransform,
  type BoxLidStyle,
  type ContainerSpec,
  type EnvironmentSpec,
  type InscriptionFontStyle,
  type InscriptionSpec,
  type MoodId,
  type PaletteSpec,
  type ParticleKind,
  type PlinthSpec,
  type PlinthStyle,
  type SignboardSpec,
  type SurfaceMapsSpec,
  type SurfaceSpec,
  type TierShape,
  type TierSpec,
  type TinySceneSpec,
  type TopperAccessory,
  type TopperSpec,
  type WeatherId,
} from './types';

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const MOODS = new Set<MoodId>(['day', 'sunset', 'night']);
const WEATHERS = new Set<WeatherId>(['clear', 'cloudy', 'rain', 'snow']);
const PLINTH_STYLES = new Set<PlinthStyle>(['grass_curb', 'stone_tile']);
const LID_STYLES = new Set<BoxLidStyle>(['flat', 'tuck_flap', 'ribbon']);
const TIER_SHAPES = new Set<TierShape>(['round', 'square', 'heart']);
const INSCRIPTION_PLACEMENTS = new Set<InscriptionSpec['placement']>(['top', 'side']);
const INSCRIPTION_FONT_STYLES = new Set<InscriptionFontStyle>(['handwritten', 'serif', 'cute']);
const MAX_INSCRIPTION_LENGTH = 24;
const MAX_INSCRIPTION_OFFSET = 0.55;
const MIN_INSCRIPTION_SCALE = 0.6;
const MAX_INSCRIPTION_SCALE = 1.6;
const MAX_INSCRIPTION_ROTATION_DEG = 90;
const ACCESSORIES = new Set<TopperAccessory>(['stopper', 'chimney', 'straw', 'flag', 'sprinkles']);
const PARTICLES = new Set<ParticleKind>(['steam', 'sakura', 'leaves', 'fireflies']);
const ATTACHMENT_KINDS = new Set<AttachmentKind>(['cutout_25d', 'procedural_3d', 'glb_mesh']);
const ATTACHMENT_STYLES = new Set<AttachmentStyle>(['extruded', 'billboard']);
const ATTACHMENT_ACTIONS = new Set<AttachmentAction>(['none', 'bounce', 'slide', 'wave']);
const SURFACE_MAP_KEYS: Array<keyof SurfaceMapsSpec> = [
  'albedo',
  'normal',
  'roughness',
  'metalness',
  'mask',
];

const DEFAULT_PALETTE: PaletteSpec = {
  primary: '#F2EAE0',
  secondary: '#D9C8B4',
  accent: '#4DA3D9',
  awning: ['#FFFFFF', '#4DA3D9'],
  ink: DEFAULT_INK,
};

export interface ValidationResult {
  spec: TinySceneSpec;
  warnings: string[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clampWithWarning(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
  label: string,
  warnings: string[],
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    warnings.push(`${label} missing/invalid, using default ${fallback}`);
    return fallback;
  }
  if (value < min || value > max) {
    const clamped = Math.min(max, Math.max(min, value));
    warnings.push(`${label} (${value}) clamped to [${min}, ${max}] -> ${clamped}`);
    return clamped;
  }
  return value;
}

function pickNonEmptyString(
  value: unknown,
  fallback: string,
  label: string,
  warnings: string[],
): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  warnings.push(`${label} missing/invalid, using default "${fallback}"`);
  return fallback;
}

function pickEnum<T extends string>(
  value: unknown,
  allowed: Set<T>,
  fallback: T,
  label: string,
  warnings: string[],
): T {
  if (typeof value === 'string' && allowed.has(value as T)) {
    return value as T;
  }
  warnings.push(`${label} (${String(value)}) invalid, using "${fallback}"`);
  return fallback;
}

function sanitizeHex(
  value: unknown,
  fallback: string,
  label: string,
  warnings: string[],
): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (HEX_COLOR_RE.test(trimmed)) {
      return trimmed;
    }
  }
  warnings.push(`${label} (${String(value)}) is not a valid hex color, using "${fallback}"`);
  return fallback;
}

function sanitizeOptionalHex(
  value: unknown,
  label: string,
  warnings: string[],
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (HEX_COLOR_RE.test(trimmed)) {
      return trimmed;
    }
  }
  warnings.push(`${label} (${String(value)}) is not a valid hex color, omitting`);
  return undefined;
}

function sanitizeContainer(raw: unknown, warnings: string[]): ContainerSpec {
  if (!isRecord(raw)) {
    warnings.push('container missing/invalid, using default frustum');
    return {
      shape: 'frustum',
      topRadius: 0.22,
      bottomRadius: 0.16,
      height: 0.4,
      translucent: false,
    };
  }

  if (raw.shape === 'rounded_box') {
    const lidStyle =
      raw.lidStyle === undefined
        ? undefined
        : typeof raw.lidStyle === 'string' && LID_STYLES.has(raw.lidStyle as BoxLidStyle)
          ? (raw.lidStyle as BoxLidStyle)
          : (warnings.push(
              `container.lidStyle (${String(raw.lidStyle)}) invalid, omitting`,
            ),
            undefined);

    let windowFront: boolean | undefined;
    if (raw.windowFront !== undefined) {
      if (typeof raw.windowFront === 'boolean') {
        windowFront = raw.windowFront;
      } else {
        warnings.push(`container.windowFront (${String(raw.windowFront)}) invalid, omitting`);
      }
    }

    return {
      shape: 'rounded_box',
      width: clampWithWarning(raw.width, 0.18, 0.44, 0.34, 'container.width', warnings),
      depth: clampWithWarning(raw.depth, 0.18, 0.44, 0.3, 'container.depth', warnings),
      height: clampWithWarning(raw.height, 0.24, 0.54, 0.38, 'container.height', warnings),
      bevelRadius: clampWithWarning(
        raw.bevelRadius,
        0.005,
        0.06,
        0.025,
        'container.bevelRadius',
        warnings,
      ),
      ...(lidStyle !== undefined ? { lidStyle } : {}),
      ...(windowFront !== undefined ? { windowFront } : {}),
    };
  }

  if (raw.shape === 'parametric_tiers') {
    const rawTiers = Array.isArray(raw.tiers) ? raw.tiers : [];
    const tiers: TierSpec[] = [];
    const maxTiers = 6;
    if (rawTiers.length > maxTiers) {
      warnings.push(`container.tiers length (${rawTiers.length}) capped to ${maxTiers}`);
    }
    for (let i = 0; i < Math.min(rawTiers.length, maxTiers); i += 1) {
      const entry = rawTiers[i];
      if (!isRecord(entry)) {
        warnings.push(`container.tiers[${i}] invalid, skipping`);
        continue;
      }
      const shape =
        entry.shape === undefined
          ? undefined
          : typeof entry.shape === 'string' && TIER_SHAPES.has(entry.shape as TierShape)
            ? (entry.shape as TierShape)
            : (warnings.push(
                `container.tiers[${i}].shape (${String(entry.shape)}) invalid, omitting`,
              ),
              undefined);
      const color = sanitizeOptionalHex(entry.color, `container.tiers[${i}].color`, warnings);
      let gradient: boolean | undefined;
      if (entry.gradient !== undefined) {
        if (typeof entry.gradient === 'boolean') {
          gradient = entry.gradient;
        } else {
          warnings.push(
            `container.tiers[${i}].gradient (${String(entry.gradient)}) invalid, omitting`,
          );
        }
      }
      const secondaryColor = sanitizeOptionalHex(
        entry.secondaryColor,
        `container.tiers[${i}].secondaryColor`,
        warnings,
      );
      const roughness =
        entry.roughness !== undefined
          ? clampWithWarning(entry.roughness, 0, 1, 0.78, `container.tiers[${i}].roughness`, warnings)
          : undefined;
      const sheen =
        entry.sheen !== undefined
          ? clampWithWarning(entry.sheen, 0, 1, 0.25, `container.tiers[${i}].sheen`, warnings)
          : undefined;
      tiers.push({
        radius: clampWithWarning(entry.radius, 0.06, 0.42, 0.22, `container.tiers[${i}].radius`, warnings),
        height: clampWithWarning(entry.height, 0.05, 0.35, 0.16, `container.tiers[${i}].height`, warnings),
        ...(shape !== undefined ? { shape } : {}),
        ...(color !== undefined ? { color } : {}),
        ...(gradient !== undefined ? { gradient } : {}),
        ...(secondaryColor !== undefined ? { secondaryColor } : {}),
        ...(roughness !== undefined ? { roughness } : {}),
        ...(sheen !== undefined ? { sheen } : {}),
      });
    }
    if (tiers.length === 0) {
      warnings.push('container.tiers empty/invalid, using default single tier');
      tiers.push({ radius: 0.22, height: 0.16, shape: 'round' });
    }
    const boardColor = sanitizeOptionalHex(raw.boardColor, 'container.boardColor', warnings);
    return {
      shape: 'parametric_tiers',
      tiers,
      ...(boardColor !== undefined ? { boardColor } : {}),
    };
  }

  if (raw.shape === 'custom_glb') {
    if (typeof raw.uri === 'string' && raw.uri.trim().length > 0) {
      const scale =
        raw.scale !== undefined
          ? clampWithWarning(raw.scale, 0.1, 10, 1.0, 'container.scale', warnings)
          : undefined;
      const targetHeight =
        raw.targetHeight !== undefined
          ? clampWithWarning(raw.targetHeight, 0.1, 1.2, 0.4, 'container.targetHeight', warnings)
          : undefined;
      return {
        shape: 'custom_glb',
        uri: raw.uri.trim(),
        ...(scale !== undefined ? { scale } : {}),
        ...(targetHeight !== undefined ? { targetHeight } : {}),
      };
    }
    warnings.push('container.uri missing for custom_glb, falling back to default frustum');
  } else if (raw.shape !== 'frustum') {
    warnings.push(`container.shape (${String(raw.shape)}) invalid, using "frustum"`);
  }

  let translucent = false;
  if (typeof raw.translucent === 'boolean') {
    translucent = raw.translucent;
  } else if (raw.translucent !== undefined) {
    warnings.push(`container.translucent (${String(raw.translucent)}) invalid, using false`);
  } else if (raw.shape === 'frustum') {
    warnings.push('container.translucent missing, using false');
  }

  const liquidColor = sanitizeOptionalHex(raw.liquidColor, 'container.liquidColor', warnings);
  return {
    shape: 'frustum',
    topRadius: clampWithWarning(raw.topRadius, 0.14, 0.28, 0.22, 'container.topRadius', warnings),
    bottomRadius: clampWithWarning(
      raw.bottomRadius,
      0.1,
      0.24,
      0.16,
      'container.bottomRadius',
      warnings,
    ),
    height: clampWithWarning(raw.height, 0.28, 0.54, 0.4, 'container.height', warnings),
    translucent,
    ...(liquidColor !== undefined ? { liquidColor } : {}),
  };
}

function sanitizeSignboard(raw: unknown, label: string, warnings: string[]): SignboardSpec {
  const rec = isRecord(raw) ? raw : {};
  if (!isRecord(raw)) {
    warnings.push(`${label} invalid, using defaults`);
  }
  const title =
    typeof rec.title === 'string' && rec.title.trim().length > 0
      ? rec.title.trim()
      : (warnings.push(`${label}.title missing/invalid, using default "MINI SHOP"`), 'MINI SHOP');
  const subtitle =
    typeof rec.subtitle === 'string'
      ? rec.subtitle
      : (warnings.push(`${label}.subtitle missing/invalid, using ""`), '');
  const date =
    typeof rec.date === 'string' && rec.date.trim().length > 0
      ? rec.date.trim()
      : (warnings.push(`${label}.date missing/invalid, using default "2026-12-21"`), '2026-12-21');
  const note =
    typeof rec.note === 'string'
      ? rec.note
      : (warnings.push(`${label}.note missing/invalid, using ""`), '');
  const rating = Math.round(
    clampWithWarning(rec.rating, 1, 5, 5, `${label}.rating`, warnings),
  ) as 1 | 2 | 3 | 4 | 5;
  const badge =
    rec.badge === undefined
      ? undefined
      : typeof rec.badge === 'string'
        ? rec.badge
        : (warnings.push(`${label}.badge invalid, omitting`), undefined);

  return {
    title,
    subtitle,
    date,
    note,
    rating,
    ...(badge !== undefined ? { badge } : {}),
  };
}

function sanitizeInscription(raw: unknown, label: string, warnings: string[]): InscriptionSpec {
  const rec = isRecord(raw) ? raw : {};
  if (!isRecord(raw)) {
    warnings.push(`${label} invalid, using defaults`);
  }

  let text = '';
  if (typeof rec.text === 'string') {
    const cleaned = rec.text.replace(/[\r\n]+/g, ' ').trim();
    const chars = Array.from(cleaned);
    if (chars.length > MAX_INSCRIPTION_LENGTH) {
      warnings.push(
        `${label}.text length (${chars.length}) truncated to ${MAX_INSCRIPTION_LENGTH}`,
      );
      text = chars.slice(0, MAX_INSCRIPTION_LENGTH).join('');
    } else {
      text = cleaned;
    }
  } else {
    warnings.push(`${label}.text missing/invalid, using ""`);
  }

  const placement = pickEnum(
    rec.placement,
    INSCRIPTION_PLACEMENTS,
    'top',
    `${label}.placement`,
    warnings,
  );
  const color = sanitizeHex(rec.color, '#4A2C2A', `${label}.color`, warnings);
  const fontStyle = pickEnum(
    rec.fontStyle,
    INSCRIPTION_FONT_STYLES,
    'handwritten',
    `${label}.fontStyle`,
    warnings,
  );

  const offsetX =
    rec.offsetX !== undefined
      ? clampWithWarning(
          rec.offsetX,
          -MAX_INSCRIPTION_OFFSET,
          MAX_INSCRIPTION_OFFSET,
          0,
          `${label}.offsetX`,
          warnings,
        )
      : undefined;
  const offsetY =
    rec.offsetY !== undefined
      ? clampWithWarning(
          rec.offsetY,
          -MAX_INSCRIPTION_OFFSET,
          MAX_INSCRIPTION_OFFSET,
          0,
          `${label}.offsetY`,
          warnings,
        )
      : undefined;
  const scale =
    rec.scale !== undefined
      ? clampWithWarning(
          rec.scale,
          MIN_INSCRIPTION_SCALE,
          MAX_INSCRIPTION_SCALE,
          1,
          `${label}.scale`,
          warnings,
        )
      : undefined;
  const rotationDeg =
    rec.rotationDeg !== undefined
      ? clampWithWarning(
          rec.rotationDeg,
          -MAX_INSCRIPTION_ROTATION_DEG,
          MAX_INSCRIPTION_ROTATION_DEG,
          0,
          `${label}.rotationDeg`,
          warnings,
        )
      : undefined;

  return {
    text,
    placement,
    color,
    fontStyle,
    ...(offsetX !== undefined ? { offsetX } : {}),
    ...(offsetY !== undefined ? { offsetY } : {}),
    ...(scale !== undefined ? { scale } : {}),
    ...(rotationDeg !== undefined ? { rotationDeg } : {}),
  };
}

const UNSAFE_SURFACE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeSurfaces(raw: unknown, warnings: string[]): Record<string, SurfaceSpec> {
  if (!isRecord(raw)) {
    warnings.push('surfaces missing/invalid, using {}');
    return {};
  }
  const out: Record<string, SurfaceSpec> = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (UNSAFE_SURFACE_KEYS.has(key)) {
      warnings.push(`surfaces.${key} is disallowed, skipping`);
      continue;
    }
    if (!isRecord(entry)) {
      warnings.push(`surfaces.${key} invalid, skipping`);
      continue;
    }
    const surface: SurfaceSpec = {};

    if (entry.maps !== undefined) {
      if (!isRecord(entry.maps)) {
        warnings.push(`surfaces.${key}.maps invalid, omitting`);
      } else {
        const maps: SurfaceMapsSpec = {};
        for (const mapKey of SURFACE_MAP_KEYS) {
          const val = entry.maps[mapKey];
          if (val === undefined) continue;
          if (val === null || typeof val === 'string') {
            maps[mapKey] = val;
          } else {
            warnings.push(`surfaces.${key}.maps.${mapKey} invalid, setting null`);
            maps[mapKey] = null;
          }
        }
        surface.maps = maps;
      }
    }

    const color = sanitizeOptionalHex(entry.color, `surfaces.${key}.color`, warnings);
    if (color !== undefined) {
      surface.color = color;
    }

    if (entry.textCanvas !== undefined) {
      surface.textCanvas = sanitizeSignboard(
        entry.textCanvas,
        `surfaces.${key}.textCanvas`,
        warnings,
      );
    }

    if (entry.inscription !== undefined) {
      surface.inscription = sanitizeInscription(
        entry.inscription,
        `surfaces.${key}.inscription`,
        warnings,
      );
    }

    if (entry.tiling !== undefined) {
      if (Array.isArray(entry.tiling) && entry.tiling.length === 2) {
        const u = clampWithWarning(
          entry.tiling[0],
          0.1,
          32,
          1,
          `surfaces.${key}.tiling[0]`,
          warnings,
        );
        const v = clampWithWarning(
          entry.tiling[1],
          0.1,
          32,
          1,
          `surfaces.${key}.tiling[1]`,
          warnings,
        );
        surface.tiling = [u, v];
      } else {
        warnings.push(`surfaces.${key}.tiling invalid, omitting`);
      }
    }

    out[key] = surface;
  }
  return out;
}

function isValidGrid(grid: unknown): grid is [number, number] {
  return (
    Array.isArray(grid) &&
    grid.length === 2 &&
    Number.isInteger(grid[0]) &&
    Number.isInteger(grid[1]) &&
    grid[0] >= 1 &&
    grid[1] >= 1
  );
}

function isValidCell(cell: unknown, grid: [number, number] | undefined): cell is [number, number] {
  if (!Array.isArray(cell) || cell.length !== 2) return false;
  const [c, r] = cell;
  if (!Number.isInteger(c) || !Number.isInteger(r) || c < 0 || r < 0) return false;
  if (grid && (c >= grid[0] || r >= grid[1])) return false;
  return true;
}

function sanitizeAttachments(raw: unknown, warnings: string[]): AttachmentSpec[] {
  if (!Array.isArray(raw)) {
    warnings.push('attachments missing/invalid, using []');
    return [];
  }
  const seenIds = new Set<string>();
  const out: AttachmentSpec[] = [];

  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!isRecord(entry)) {
      warnings.push(`attachments[${i}] invalid, skipping`);
      continue;
    }

    const id = pickNonEmptyString(
      entry.id,
      `attachment_${out.length}`,
      `attachments[${i}].id`,
      warnings,
    );
    if (seenIds.has(id)) {
      warnings.push(`Skipping duplicate attachment id "${id}"`);
      continue;
    }

    const rawAnchor = entry.anchor;
    let anchor: AttachmentAnchor | null = null;
    if (isRecord(rawAnchor)) {
      if (
        rawAnchor.mode === 'slot' &&
        typeof rawAnchor.slotId === 'string' &&
        rawAnchor.slotId.trim().length > 0
      ) {
        anchor = { mode: 'slot', slotId: rawAnchor.slotId.trim() };
      } else if (
        rawAnchor.mode === 'surface' &&
        typeof rawAnchor.surfaceId === 'string' &&
        rawAnchor.surfaceId.trim().length > 0 &&
        Array.isArray(rawAnchor.uv) &&
        rawAnchor.uv.length === 2
      ) {
        const u = clampWithWarning(
          rawAnchor.uv[0],
          0,
          1,
          0.5,
          `attachment.${id}.anchor.uv[0]`,
          warnings,
        );
        const v = clampWithWarning(
          rawAnchor.uv[1],
          0,
          1,
          0.5,
          `attachment.${id}.anchor.uv[1]`,
          warnings,
        );
        const offsetY =
          rawAnchor.offsetY !== undefined
            ? clampWithWarning(
                rawAnchor.offsetY,
                -0.5,
                0.5,
                0,
                `attachment.${id}.anchor.offsetY`,
                warnings,
              )
            : undefined;
        anchor = {
          mode: 'surface',
          surfaceId: rawAnchor.surfaceId.trim(),
          uv: [u, v],
          ...(offsetY !== undefined ? { offsetY } : {}),
        };
      }
    }
    if (!anchor) {
      warnings.push(`Skipping attachment "${id}": missing/invalid anchor`);
      continue;
    }

    const source: AttachmentSource = {};
    if (!isRecord(entry.source)) {
      warnings.push(`attachment.${id}.source missing/invalid, using {}`);
    } else {
      const rawSrc = entry.source;
      if (rawSrc.assetUri !== undefined) {
        if (typeof rawSrc.assetUri === 'string') {
          source.assetUri = rawSrc.assetUri;
        } else {
          warnings.push(`attachment.${id}.source.assetUri invalid, omitting`);
        }
      }
      if (rawSrc.grid !== undefined) {
        if (isValidGrid(rawSrc.grid)) {
          source.grid = [rawSrc.grid[0], rawSrc.grid[1]];
        } else {
          warnings.push(`attachment.${id}.source.grid invalid, using [3, 2]`);
          source.grid = [3, 2];
        }
      }
      if (rawSrc.cell !== undefined) {
        if (!isValidCell(rawSrc.cell, source.grid)) {
          warnings.push(
            `Skipping attachment "${id}": cell ${JSON.stringify(rawSrc.cell)} out of grid ${JSON.stringify(source.grid)}`,
          );
          continue;
        }
        source.cell = [rawSrc.cell[0], rawSrc.cell[1]];
      }
      const chromaKey = sanitizeOptionalHex(
        rawSrc.chromaKey,
        `attachment.${id}.source.chromaKey`,
        warnings,
      );
      if (chromaKey !== undefined) {
        source.chromaKey = chromaKey;
      }
      if (rawSrc.partId !== undefined) {
        if (typeof rawSrc.partId === 'string' && rawSrc.partId.trim().length > 0) {
          source.partId = rawSrc.partId.trim();
        } else {
          warnings.push(`attachment.${id}.source.partId invalid, omitting`);
        }
      }
      const srcColor = sanitizeOptionalHex(
        rawSrc.color,
        `attachment.${id}.source.color`,
        warnings,
      );
      if (srcColor !== undefined) {
        source.color = srcColor;
      }
      if (rawSrc.text !== undefined) {
        if (typeof rawSrc.text === 'string') {
          const trimmed = rawSrc.text.trim();
          if (trimmed.length > 0) {
            source.text = trimmed;
          } else {
            warnings.push(`attachment.${id}.source.text empty, omitting`);
          }
        } else {
          warnings.push(`attachment.${id}.source.text invalid, omitting`);
        }
      }
    }

    const kind = pickEnum(entry.kind, ATTACHMENT_KINDS, 'cutout_25d', `attachment.${id}.kind`, warnings);

    let transform: AttachmentTransform | undefined;
    if (entry.transform !== undefined) {
      if (!isRecord(entry.transform)) {
        warnings.push(`attachment.${id}.transform invalid, omitting`);
      } else {
        const nextTransform: AttachmentTransform = {};
        if (entry.transform.scale !== undefined) {
          nextTransform.scale = clampWithWarning(
            entry.transform.scale,
            0.2,
            2.5,
            1.0,
            `attachment.${id}.transform.scale`,
            warnings,
          );
        }
        if (entry.transform.yawDeg !== undefined) {
          if (typeof entry.transform.yawDeg === 'number' && Number.isFinite(entry.transform.yawDeg)) {
            nextTransform.yawDeg = entry.transform.yawDeg;
          } else {
            warnings.push(`attachment.${id}.transform.yawDeg invalid, omitting`);
          }
        }
        if (entry.transform.pitchDeg !== undefined) {
          nextTransform.pitchDeg = clampWithWarning(
            entry.transform.pitchDeg,
            -90,
            90,
            0,
            `attachment.${id}.transform.pitchDeg`,
            warnings,
          );
        }
        if (Object.keys(nextTransform).length > 0) {
          transform = nextTransform;
        }
      }
    }

    let behavior: AttachmentBehavior | undefined;
    if (entry.behavior !== undefined) {
      if (!isRecord(entry.behavior)) {
        warnings.push(`attachment.${id}.behavior invalid, omitting`);
      } else {
        const nextBehavior: AttachmentBehavior = {};
        if (entry.behavior.style !== undefined) {
          if (
            typeof entry.behavior.style === 'string' &&
            ATTACHMENT_STYLES.has(entry.behavior.style as AttachmentStyle)
          ) {
            nextBehavior.style = entry.behavior.style as AttachmentStyle;
          } else {
            warnings.push(
              `attachment.${id}.behavior.style (${String(entry.behavior.style)}) invalid, omitting`,
            );
          }
        }
        if (entry.behavior.action !== undefined) {
          if (
            typeof entry.behavior.action === 'string' &&
            ATTACHMENT_ACTIONS.has(entry.behavior.action as AttachmentAction)
          ) {
            nextBehavior.action = entry.behavior.action as AttachmentAction;
          } else {
            warnings.push(
              `attachment.${id}.behavior.action (${String(entry.behavior.action)}) invalid, omitting`,
            );
          }
        }
        if (Object.keys(nextBehavior).length > 0) {
          behavior = nextBehavior;
        }
      }
    }

    seenIds.add(id);
    out.push({
      id,
      kind,
      anchor,
      source,
      ...(transform !== undefined ? { transform } : {}),
      ...(behavior !== undefined ? { behavior } : {}),
    });
  }

  return out;
}

function sanitizeTopper(raw: unknown, warnings: string[]): TopperSpec | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    warnings.push('topper invalid, omitting');
    return undefined;
  }
  const type = pickNonEmptyString(raw.type, 'flat_lid', 'topper.type', warnings);
  const color = sanitizeHex(raw.color, '#F5EFE6', 'topper.color', warnings);
  const rawAccessories = Array.isArray(raw.accessories) ? raw.accessories : [];
  if (!Array.isArray(raw.accessories)) {
    warnings.push('topper.accessories missing/invalid, using []');
  }
  const accessories: TopperAccessory[] = [];
  for (const item of rawAccessories) {
    if (typeof item === 'string' && ACCESSORIES.has(item as TopperAccessory)) {
      if (!accessories.includes(item as TopperAccessory)) {
        accessories.push(item as TopperAccessory);
      }
    } else {
      warnings.push(`Ignoring unknown topper accessory "${String(item)}"`);
    }
  }
  const accessoryColor = sanitizeOptionalHex(
    raw.accessoryColor,
    'topper.accessoryColor',
    warnings,
  );
  const heightScale =
    raw.heightScale !== undefined
      ? clampWithWarning(raw.heightScale, 0.6, 1.5, 1.0, 'topper.heightScale', warnings)
      : undefined;

  return {
    type,
    color,
    accessories,
    ...(accessoryColor !== undefined ? { accessoryColor } : {}),
    ...(heightScale !== undefined ? { heightScale } : {}),
  };
}

function sanitizePlinth(raw: unknown, warnings: string[]): PlinthSpec | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    warnings.push('plinth invalid, omitting');
    return undefined;
  }
  if (raw.size !== undefined && raw.size !== PLINTH_SIZE) {
    warnings.push(`plinth.size (${String(raw.size)}) forced to invariant ${PLINTH_SIZE}`);
  }
  const color = sanitizeOptionalHex(raw.color, 'plinth.color', warnings);
  const curbColor = sanitizeOptionalHex(raw.curbColor, 'plinth.curbColor', warnings);
  return {
    style: pickEnum(raw.style, PLINTH_STYLES, 'grass_curb', 'plinth.style', warnings),
    size: PLINTH_SIZE,
    ...(color !== undefined ? { color } : {}),
    ...(curbColor !== undefined ? { curbColor } : {}),
  };
}

function sanitizePalette(raw: unknown, warnings: string[]): PaletteSpec {
  if (!isRecord(raw)) {
    warnings.push('palette missing/invalid, using defaults');
    return {
      ...DEFAULT_PALETTE,
      awning: [DEFAULT_PALETTE.awning[0], DEFAULT_PALETTE.awning[1]],
    };
  }
  let awning: [string, string];
  if (Array.isArray(raw.awning) && raw.awning.length === 2) {
    awning = [
      sanitizeHex(raw.awning[0], DEFAULT_PALETTE.awning[0], 'palette.awning[0]', warnings),
      sanitizeHex(raw.awning[1], DEFAULT_PALETTE.awning[1], 'palette.awning[1]', warnings),
    ];
  } else {
    warnings.push('palette.awning missing/invalid, using default stripes');
    awning = [DEFAULT_PALETTE.awning[0], DEFAULT_PALETTE.awning[1]];
  }
  return {
    primary: sanitizeHex(raw.primary, DEFAULT_PALETTE.primary, 'palette.primary', warnings),
    secondary: sanitizeHex(raw.secondary, DEFAULT_PALETTE.secondary, 'palette.secondary', warnings),
    accent: sanitizeHex(raw.accent, DEFAULT_PALETTE.accent, 'palette.accent', warnings),
    awning,
    ink: sanitizeHex(raw.ink, DEFAULT_PALETTE.ink, 'palette.ink', warnings),
  };
}

function sanitizeEnvironment(raw: unknown, warnings: string[]): EnvironmentSpec {
  if (!isRecord(raw)) {
    warnings.push('environment missing/invalid, using default mood "day"');
    return { mood: 'day' };
  }
  const env: EnvironmentSpec = {
    mood: pickEnum(raw.mood, MOODS, 'day', 'environment.mood', warnings),
  };
  if (raw.weather !== undefined) {
    env.weather = pickEnum(raw.weather, WEATHERS, 'clear', 'environment.weather', warnings);
  }
  if (raw.windSpeedKmh !== undefined) {
    env.windSpeedKmh =
      Math.round(
        clampWithWarning(raw.windSpeedKmh, 0, 150, 0, 'environment.windSpeedKmh', warnings) * 10,
      ) / 10;
  }
  if (raw.windLevel !== undefined) {
    env.windLevel = Math.round(
      clampWithWarning(raw.windLevel, 0, 12, 0, 'environment.windLevel', warnings),
    );
  }
  if (raw.tempC !== undefined) {
    if (typeof raw.tempC === 'number' && Number.isFinite(raw.tempC)) {
      env.tempC = Math.round(raw.tempC * 10) / 10;
    } else {
      warnings.push(`environment.tempC (${String(raw.tempC)}) invalid, omitting`);
    }
  }
  if (raw.city !== undefined) {
    if (typeof raw.city === 'string' && raw.city.trim().length > 0) {
      env.city = raw.city.trim();
    } else {
      warnings.push('environment.city invalid, omitting');
    }
  }
  if (raw.capturedAt !== undefined) {
    if (typeof raw.capturedAt === 'string' && raw.capturedAt.trim().length > 0) {
      env.capturedAt = raw.capturedAt.trim();
    } else {
      warnings.push('environment.capturedAt invalid, omitting');
    }
  }
  if (raw.particles !== undefined) {
    if (Array.isArray(raw.particles)) {
      const particles: ParticleKind[] = [];
      for (const p of raw.particles) {
        if (typeof p === 'string' && PARTICLES.has(p as ParticleKind)) {
          if (!particles.includes(p as ParticleKind)) particles.push(p as ParticleKind);
        } else {
          warnings.push(`Ignoring unknown particle "${String(p)}"`);
        }
      }
      env.particles = particles;
    } else {
      warnings.push('environment.particles invalid, omitting');
    }
  }
  if (raw.studioLightPreset !== undefined) {
    if (typeof raw.studioLightPreset === 'string' && raw.studioLightPreset.trim().length > 0) {
      env.studioLightPreset = raw.studioLightPreset.trim();
    } else {
      warnings.push('environment.studioLightPreset invalid, omitting');
    }
  }
  return env;
}

/**
 * Tolerantly validates and sanitizes arbitrary LLM or persisted JSON into a safe,
 * renderable v0.2 `TinySceneSpec`. Never throws.
 */
export function validateSpec(raw: unknown): ValidationResult {
  const warnings: string[] = [];

  if (!isRecord(raw)) {
    warnings.push('TinySceneSpec must be a plain JSON object; returning safe default spec');
    return {
      spec: {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        id: 'scene_default',
        kit: 'drink',
        style: 'toon',
        container: {
          shape: 'frustum',
          topRadius: 0.22,
          bottomRadius: 0.16,
          height: 0.4,
          translucent: false,
        },
        surfaces: {},
        attachments: [],
        palette: {
          ...DEFAULT_PALETTE,
          awning: [DEFAULT_PALETTE.awning[0], DEFAULT_PALETTE.awning[1]],
        },
        environment: { mood: 'day' },
      },
      warnings,
    };
  }

  if (raw.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    warnings.push(
      `schemaVersion (${String(raw.schemaVersion)}) does not match "${CURRENT_SCHEMA_VERSION}", normalizing`,
    );
  }

  const id = pickNonEmptyString(raw.id, 'scene_default', 'id', warnings);
  const kit = pickNonEmptyString(raw.kit, 'drink', 'kit', warnings);
  const style = pickNonEmptyString(raw.style, 'toon', 'style', warnings);
  const container = sanitizeContainer(raw.container, warnings);
  const surfaces = sanitizeSurfaces(raw.surfaces, warnings);
  const attachments = sanitizeAttachments(raw.attachments, warnings);

  let layout: string | undefined;
  if (raw.layout !== undefined) {
    if (typeof raw.layout === 'string' && raw.layout.trim().length > 0) {
      layout = raw.layout.trim();
    } else {
      warnings.push('layout invalid, omitting');
    }
  }

  const topper = sanitizeTopper(raw.topper, warnings);
  const plinth = sanitizePlinth(raw.plinth, warnings);
  const palette = sanitizePalette(raw.palette, warnings);
  const environment = sanitizeEnvironment(raw.environment, warnings);

  let metadata: Record<string, unknown> | undefined;
  if (raw.metadata !== undefined) {
    if (isRecord(raw.metadata)) {
      metadata = { ...raw.metadata };
    } else {
      warnings.push('metadata invalid, omitting');
    }
  }

  return {
    spec: {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id,
      kit,
      style,
      container,
      surfaces,
      attachments,
      ...(layout !== undefined ? { layout } : {}),
      ...(topper !== undefined ? { topper } : {}),
      ...(plinth !== undefined ? { plinth } : {}),
      palette,
      environment,
      ...(metadata !== undefined ? { metadata } : {}),
    },
    warnings,
  };
}
