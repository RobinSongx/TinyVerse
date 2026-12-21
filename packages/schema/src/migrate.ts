import {
  CURRENT_SCHEMA_VERSION,
  type AttachmentSpec,
  type ContainerSpec,
  type EnvironmentSpec,
  type LegacyDioramaSpecV01,
  type SurfaceSpec,
  type TinySceneSpec,
} from './types';

function cloneContainer(container: LegacyDioramaSpecV01['container']): ContainerSpec {
  if (container.shape === 'rounded_box') {
    return {
      shape: 'rounded_box',
      width: container.width,
      depth: container.depth,
      height: container.height,
      bevelRadius: container.bevelRadius,
    };
  }
  return {
    shape: 'frustum',
    topRadius: container.topRadius,
    bottomRadius: container.bottomRadius,
    height: container.height,
    translucent: container.translucent,
    ...(container.liquidColor !== undefined ? { liquidColor: container.liquidColor } : {}),
  };
}

/**
 * Losslessly migrates a DrinkDiora v0.1 `DioramaSpec` into a v0.2 `TinySceneSpec`.
 */
export function migrateV01ToV02(v01: LegacyDioramaSpecV01): TinySceneSpec {
  const surfaces: Record<string, SurfaceSpec> = {
    wrap: {
      maps: { albedo: v01.atlas.cupWrap },
    },
    lid_top: {
      maps: { albedo: v01.atlas.lidTop },
    },
    signboard: {
      textCanvas: {
        title: v01.signboard.title,
        subtitle: v01.signboard.subtitle,
        date: v01.signboard.date,
        note: v01.signboard.note,
        rating: v01.signboard.rating,
        ...(v01.signboard.badge !== undefined ? { badge: v01.signboard.badge } : {}),
      },
    },
  };

  const grid: [number, number] = [v01.atlas.grid[0], v01.atlas.grid[1]];
  const sharedSourceBase = {
    ...(v01.atlas.stickerSheet !== null ? { assetUri: v01.atlas.stickerSheet } : {}),
    grid,
    ...(v01.atlas.chromaKey !== undefined ? { chromaKey: v01.atlas.chromaKey } : {}),
  };

  const attachments: AttachmentSpec[] = [];
  const usedIds = new Set<string>();
  const reserveId = (rawId: string): string => {
    if (!usedIds.has(rawId)) {
      usedIds.add(rawId);
      return rawId;
    }
    let suffix = 2;
    while (usedIds.has(`${rawId}_${suffix}`)) {
      suffix += 1;
    }
    const unique = `${rawId}_${suffix}`;
    usedIds.add(unique);
    return unique;
  };

  for (const mascot of v01.mascots) {
    attachments.push({
      id: reserveId(mascot.id),
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: mascot.slot },
      source: {
        ...sharedSourceBase,
        grid: [grid[0], grid[1]],
        cell: [mascot.cell[0], mascot.cell[1]],
      },
      ...(mascot.scale !== undefined ? { transform: { scale: mascot.scale } } : {}),
      behavior: {
        style: 'extruded',
        action: mascot.action,
      },
    });
  }

  for (const prop of v01.props) {
    const hasTransform = prop.scale !== undefined || prop.yawDeg !== undefined;
    attachments.push({
      id: reserveId(prop.id),
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: prop.slot },
      source: {
        ...sharedSourceBase,
        grid: [grid[0], grid[1]],
        cell: [prop.cell[0], prop.cell[1]],
      },
      ...(hasTransform
        ? {
            transform: {
              ...(prop.scale !== undefined ? { scale: prop.scale } : {}),
              ...(prop.yawDeg !== undefined ? { yawDeg: prop.yawDeg } : {}),
            },
          }
        : {}),
      behavior: {
        style: prop.style,
        action: 'none',
      },
    });
  }

  const environment: EnvironmentSpec = {
    mood: v01.defaultMood,
    ...(v01.weather !== undefined ? { weather: v01.weather } : {}),
    particles: [...v01.particles],
    ...(v01.location?.city !== undefined ? { city: v01.location.city } : {}),
    ...(v01.location?.tempC !== undefined ? { tempC: v01.location.tempC } : {}),
    ...(v01.location?.windSpeedKmh !== undefined
      ? { windSpeedKmh: v01.location.windSpeedKmh }
      : {}),
    ...(v01.location?.windLevel !== undefined ? { windLevel: v01.location.windLevel } : {}),
    ...(v01.location?.capturedAt !== undefined ? { capturedAt: v01.location.capturedAt } : {}),
  };

  const metadata: Record<string, unknown> = {
    category: v01.category,
    rearEasterEgg: {
      type: v01.rearEasterEgg.type,
      ...(v01.rearEasterEgg.text !== undefined ? { text: v01.rearEasterEgg.text } : {}),
    },
    ...(v01.atlas.stickerSheet !== null
      ? {
          stickerAtlas: {
            assetUri: v01.atlas.stickerSheet,
            grid: [grid[0], grid[1]],
            ...(v01.atlas.chromaKey !== undefined ? { chromaKey: v01.atlas.chromaKey } : {}),
          },
        }
      : {}),
  };

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: v01.id,
    kit: 'drink',
    style: 'toon',
    container: cloneContainer(v01.container),
    surfaces,
    attachments,
    layout: v01.layout,
    topper: {
      type: v01.topper.type,
      color: v01.topper.color,
      accessories: [...v01.topper.accessories],
      ...(v01.topper.accessoryColor !== undefined
        ? { accessoryColor: v01.topper.accessoryColor }
        : {}),
      ...(v01.topper.heightScale !== undefined ? { heightScale: v01.topper.heightScale } : {}),
    },
    plinth: {
      style: v01.plinth.style,
      size: v01.plinth.size,
      ...(v01.plinth.color !== undefined ? { color: v01.plinth.color } : {}),
      ...(v01.plinth.curbColor !== undefined ? { curbColor: v01.plinth.curbColor } : {}),
    },
    palette: {
      primary: v01.palette.primary,
      secondary: v01.palette.secondary,
      accent: v01.palette.accent,
      awning: [v01.palette.awning[0], v01.palette.awning[1]],
      ink: v01.palette.ink,
    },
    environment,
    metadata,
  };
}
