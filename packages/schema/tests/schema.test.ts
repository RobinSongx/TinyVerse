import { describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  PLINTH_HEIGHT,
  PLINTH_SIZE,
  createHistoryStack,
  isoToWorld,
  migrateV01ToV02,
  validateSpec,
  worldToIso,
  type AddonPlugin,
  type CategoryKit,
  type DirtyLevel,
  type KitPromptPack,
  type LegacyDioramaSpecV01,
  type StylePlugin,
  type TinySceneSpec,
} from '@tinyverse/schema';

function makeValidFrustumSpec(): TinySceneSpec {
  return {
    schemaVersion: '0.2',
    id: 'drink_matcha_001',
    kit: 'drink',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.22,
      bottomRadius: 0.16,
      height: 0.4,
      translucent: true,
      liquidColor: '#7BA05B',
    },
    surfaces: {
      wrap: {
        maps: {
          albedo: 'kit://drink/matcha-wrap.png',
          normal: 'kit://drink/matcha-normal.png',
          roughness: 'kit://drink/matcha-rough.png',
          metalness: null,
          mask: 'kit://drink/matcha-foil.png',
        },
        tiling: [1, 1],
      },
      lid_top: {
        maps: {
          albedo: null,
        },
        color: '#F5EFE6',
      },
      signboard: {
        textCanvas: {
          title: 'MATCHA HOUSE',
          subtitle: 'Uji Latte',
          date: '2026-12-21',
          note: 'Creamy and crisp',
          rating: 5,
          badge: 'LIMITED',
        },
      },
    },
    attachments: [
      {
        id: 'm_cat',
        kind: 'cutout_25d',
        anchor: { mode: 'slot', slotId: 'lid_edge' },
        source: {
          assetUri: 'data:image/png;base64,AAAA',
          grid: [3, 2],
          cell: [0, 0],
          chromaKey: '#00FF00',
        },
        transform: { scale: 1.1, yawDeg: 45 },
        behavior: { style: 'extruded', action: 'wave' },
      },
      {
        id: 'p_sticker',
        kind: 'cutout_25d',
        anchor: { mode: 'surface', surfaceId: 'wrap', uv: [0.5, 0.4], offsetY: 0.01 },
        source: {
          assetUri: 'https://cdn.tinyverse.dev/sheet.png',
          grid: [3, 2],
          cell: [2, 1],
        },
        transform: { scale: 0.9, yawDeg: 10, pitchDeg: -5 },
        behavior: { style: 'billboard', action: 'none' },
      },
    ],
    layout: 'annex_slide',
    topper: {
      type: 'dome_lid',
      color: '#F5EFE6',
      accessories: ['straw', 'sprinkles'],
      accessoryColor: '#558B2F',
      heightScale: 1.0,
    },
    plinth: {
      style: 'grass_curb',
      size: 1.0,
      color: '#9BC472',
      curbColor: '#D6CEC0',
    },
    palette: {
      primary: '#F2EAE0',
      secondary: '#D9C8B4',
      accent: '#7BA05B',
      awning: ['#FFFFFF', '#7BA05B'],
      ink: '#1F1A17',
    },
    environment: {
      mood: 'day',
      weather: 'clear',
      windSpeedKmh: 6.5,
      windLevel: 2,
      tempC: 21.5,
      city: 'Kyoto',
      capturedAt: '2026-12-21T10:00:00Z',
      particles: ['steam', 'leaves'],
      studioLightPreset: 'soft_daylight',
    },
    metadata: {
      rearEasterEgg: { type: 'takeout_window', text: 'OPEN' },
    },
  };
}

function makeValidRoundedBoxSpec(): TinySceneSpec {
  return {
    schemaVersion: '0.2',
    id: 'box_cake_001',
    kit: 'box',
    style: 'toon',
    container: {
      shape: 'rounded_box',
      width: 0.36,
      depth: 0.32,
      height: 0.34,
      bevelRadius: 0.03,
      lidStyle: 'ribbon',
      windowFront: true,
    },
    surfaces: {
      wrap: {
        color: '#FFF4E6',
        maps: {
          albedo: 'kit://box/bakery-wrap.png',
        },
      },
    },
    attachments: [
      {
        id: 'bow_top',
        kind: 'procedural_3d',
        anchor: { mode: 'slot', slotId: 'lid_prop' },
        source: { partId: 'ribbon_bow' },
        transform: { scale: 1.0 },
      },
    ],
    palette: {
      primary: '#FFF4E6',
      secondary: '#E8D5C4',
      accent: '#D96B78',
      awning: ['#FFFFFF', '#D96B78'],
      ink: '#1F1A17',
    },
    environment: {
      mood: 'sunset',
      weather: 'cloudy',
    },
  };
}

describe('@tinyverse/schema v0.2', () => {
  it('exports schema version and plinth constants', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe('0.2');
    expect(PLINTH_SIZE).toBe(1.0);
    expect(PLINTH_HEIGHT).toBe(0.072);
  });

  it('accepts valid v0.2 frustum and rounded_box specs with zero warnings', () => {
    const frustumResult = validateSpec(makeValidFrustumSpec());
    expect(frustumResult.warnings).toEqual([]);
    expect(frustumResult.spec.schemaVersion).toBe('0.2');
    expect(frustumResult.spec.container.shape).toBe('frustum');
    expect(frustumResult.spec.surfaces.wrap.maps?.normal).toBe('kit://drink/matcha-normal.png');
    expect(frustumResult.spec.attachments[1].anchor).toEqual({
      mode: 'surface',
      surfaceId: 'wrap',
      uv: [0.5, 0.4],
      offsetY: 0.01,
    });
    expect(validateSpec(frustumResult.spec).warnings).toEqual([]);

    const boxResult = validateSpec(makeValidRoundedBoxSpec());
    expect(boxResult.warnings).toEqual([]);
    expect(boxResult.spec.container).toEqual({
      shape: 'rounded_box',
      width: 0.36,
      depth: 0.32,
      height: 0.34,
      bevelRadius: 0.03,
      lidStyle: 'ribbon',
      windowFront: true,
    });
    expect(validateSpec(boxResult.spec).warnings).toEqual([]);
  });

  it('tolerates malformed LLM JSON without throwing and returns safe renderable specs with warnings', () => {
    for (const raw of [null, undefined, 'broken', 42, [], {}]) {
      const result = validateSpec(raw);
      expect(result.warnings.length).toBeGreaterThan(0);
      expect(result.spec.schemaVersion).toBe('0.2');
      expect(result.spec.id.length).toBeGreaterThan(0);
      expect(result.spec.kit.length).toBeGreaterThan(0);
      expect(result.spec.style.length).toBeGreaterThan(0);
      expect(result.spec.container.shape).toBe('frustum');
      expect(validateSpec(result.spec).warnings).toEqual([]);
    }

    const nasty = {
      schemaVersion: '9.9',
      id: '   ',
      kit: '',
      style: 123,
      container: {
        shape: 'rounded_box',
        width: -2,
        depth: Infinity,
        height: -5,
        bevelRadius: Number.NaN,
        lidStyle: 'origami',
        windowFront: 'yes',
      },
      surfaces: {
        broken: 'not-an-object',
        wrap: {
          color: 'not-a-hex',
          maps: { albedo: 99, normal: null },
          tiling: [-1, Number.NaN],
        },
        signboard: {
          textCanvas: {
            title: 'Bad Sign',
            subtitle: '',
            date: '2026-12-21',
            note: 'x',
            rating: 99,
          },
        },
      },
      attachments: [
        null,
        {
          id: 'bad_anchor',
          kind: 'cutout_25d',
          anchor: { mode: 'floating' },
          source: {},
        },
        {
          id: 'out_of_grid',
          kind: 'cutout_25d',
          anchor: { mode: 'slot', slotId: 'door_front' },
          source: { grid: [3, 2], cell: [5, 0] },
        },
        {
          id: 'ok_clamped',
          kind: 'magic',
          anchor: { mode: 'surface', surfaceId: 'wrap', uv: [-2, 4], offsetY: 99 },
          source: { chromaKey: 'lime' },
          transform: { scale: 99, yawDeg: Number.NaN, pitchDeg: 500 },
          behavior: { style: 'hologram', action: 'dance' },
        },
        {
          id: 'ok_clamped',
          kind: 'cutout_25d',
          anchor: { mode: 'slot', slotId: 'lid_edge' },
          source: {},
        },
      ],
      topper: {
        type: '',
        color: '#ZZZZZZ',
        accessories: ['straw', 'unicorn', 'straw'],
        accessoryColor: 'gold',
        heightScale: 10,
      },
      plinth: {
        style: 'lava',
        size: 2.5,
        color: 'green',
      },
      palette: {
        primary: 'red',
        secondary: '#12',
        accent: 'rgb(0,0,0)',
        awning: ['white', '#123456'],
        ink: 0x000000,
      },
      environment: {
        mood: 'disco',
        weather: 'meteor',
        windSpeedKmh: -10,
        windLevel: 99,
        tempC: Number.NaN,
        particles: ['steam', 'lasers'],
      },
      metadata: 'not-an-object',
    };

    const res = validateSpec(nasty);
    expect(res.warnings.length).toBeGreaterThan(10);
    expect(res.spec.schemaVersion).toBe('0.2');
    expect(res.spec.container).toMatchObject({
      shape: 'rounded_box',
      width: 0.18,
      height: 0.24,
      bevelRadius: 0.025,
    });
    expect(res.spec.surfaces.signboard.textCanvas?.rating).toBe(5);
    expect(res.spec.environment.mood).toBe('day');
    expect(res.spec.environment.weather).toBe('clear');
    expect(res.spec.palette.primary).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(res.spec.palette.secondary).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(res.spec.palette.accent).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(res.spec.palette.awning[0]).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(res.spec.palette.ink).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(res.spec.plinth?.size).toBe(1.0);
    expect(res.spec.topper?.accessories).toEqual(['straw']);
    expect(res.spec.attachments).toHaveLength(1);
    expect(res.spec.attachments[0].id).toBe('ok_clamped');
    expect(res.spec.attachments[0].anchor).toEqual({
      mode: 'surface',
      surfaceId: 'wrap',
      uv: [0, 1],
      offsetY: 0.5,
    });
    expect(validateSpec(res.spec).warnings).toEqual([]);
  });

  it('losslessly migrates DrinkDiora v0.1 DioramaSpec to valid v0.2 TinySceneSpec', () => {
    const v01: LegacyDioramaSpecV01 = {
      schemaVersion: '0.1',
      id: 'drinkdiora_shibuya_01',
      category: 'coffee',
      container: {
        shape: 'frustum',
        topRadius: 0.23,
        bottomRadius: 0.16,
        height: 0.42,
        translucent: false,
        liquidColor: '#6F4E37',
      },
      topper: {
        type: 'cream_mountain',
        color: '#FFF9F0',
        accessories: ['straw', 'flag'],
        accessoryColor: '#C84B31',
        heightScale: 1.15,
      },
      layout: 'curved_stair_cream',
      plinth: {
        style: 'stone_tile',
        size: 1.0,
        color: '#CFC8BD',
        curbColor: '#9E968A',
      },
      palette: {
        primary: '#F3ECE1',
        secondary: '#C9B79C',
        accent: '#C84B31',
        awning: ['#FFFDF9', '#C84B31'],
        ink: '#1F1A17',
      },
      atlas: {
        cupWrap: 'https://cdn.example.com/cup-wrap.png',
        lidTop: 'https://cdn.example.com/lid-top.png',
        stickerSheet: 'https://cdn.example.com/stickers.png',
        grid: [3, 2],
        chromaKey: '#00FF00',
      },
      mascots: [
        { id: 'barista', cell: [0, 0], slot: 'lid_edge', action: 'wave', scale: 1.1 },
        { id: 'shiba', cell: [1, 0], slot: 'door_front', action: 'bounce' },
      ],
      props: [
        {
          id: 'bike',
          cell: [0, 1],
          slot: 'corner_left',
          style: 'extruded',
          scale: 0.95,
          yawDeg: 35,
        },
        {
          id: 'menu',
          cell: [2, 1],
          slot: 'corner_front_left',
          style: 'billboard',
        },
      ],
      signboard: {
        title: 'ROAST CORNER',
        subtitle: 'Honey Latte',
        date: '2026-12-17',
        note: 'Rainy afternoon pour',
        rating: 4,
        badge: 'SPECIAL',
      },
      particles: ['steam', 'fireflies'],
      defaultMood: 'night',
      weather: 'rain',
      location: {
        city: 'Tokyo',
        tempC: 12.4,
        windSpeedKmh: 18.2,
        windLevel: 3,
        capturedAt: '2026-12-17T18:30:00Z',
      },
      rearEasterEgg: {
        type: 'note_wall',
        text: 'See you tomorrow!',
      },
    };

    const migrated = migrateV01ToV02(v01);
    const validated = validateSpec(migrated);
    expect(validated.warnings).toEqual([]);
    expect(migrated.schemaVersion).toBe('0.2');
    expect(migrated.id).toBe(v01.id);
    expect(migrated.kit).toBe('drink');
    expect(migrated.style).toBe('toon');
    expect(migrated.container).toEqual(v01.container);
    expect(migrated.topper).toEqual(v01.topper);
    expect(migrated.layout).toBe('curved_stair_cream');
    expect(migrated.plinth).toEqual(v01.plinth);
    expect(migrated.palette).toEqual(v01.palette);
    expect(migrated.surfaces.wrap.maps?.albedo).toBe(v01.atlas.cupWrap);
    expect(migrated.surfaces.lid_top.maps?.albedo).toBe(v01.atlas.lidTop);
    expect(migrated.surfaces.signboard.textCanvas).toEqual(v01.signboard);
    expect(migrated.environment).toEqual({
      mood: 'night',
      weather: 'rain',
      particles: ['steam', 'fireflies'],
      city: 'Tokyo',
      tempC: 12.4,
      windSpeedKmh: 18.2,
      windLevel: 3,
      capturedAt: '2026-12-17T18:30:00Z',
    });
    expect(migrated.metadata?.rearEasterEgg).toEqual(v01.rearEasterEgg);
    expect(migrated.metadata?.category).toBe('coffee');
    expect(migrated.attachments).toHaveLength(4);
    expect(migrated.attachments[0]).toEqual({
      id: 'barista',
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: 'lid_edge' },
      source: {
        assetUri: 'https://cdn.example.com/stickers.png',
        grid: [3, 2],
        cell: [0, 0],
        chromaKey: '#00FF00',
      },
      transform: { scale: 1.1 },
      behavior: { style: 'extruded', action: 'wave' },
    });
    expect(migrated.attachments[2]).toEqual({
      id: 'bike',
      kind: 'cutout_25d',
      anchor: { mode: 'slot', slotId: 'corner_left' },
      source: {
        assetUri: 'https://cdn.example.com/stickers.png',
        grid: [3, 2],
        cell: [0, 1],
        chromaKey: '#00FF00',
      },
      transform: { scale: 0.95, yawDeg: 35 },
      behavior: { style: 'extruded', action: 'none' },
    });
    expect(migrated.attachments[3].behavior).toEqual({ style: 'billboard', action: 'none' });
  });

  it('preserves stickerSheet atlas metadata even when v0.1 mascots and props are empty', () => {
    const v01: LegacyDioramaSpecV01 = {
      schemaVersion: '0.1',
      id: 'empty_attachments_01',
      category: 'collectible',
      container: {
        shape: 'rounded_box',
        width: 0.34,
        depth: 0.3,
        height: 0.38,
        bevelRadius: 0.025,
      },
      topper: {
        type: 'flat_lid',
        color: '#FFFFFF',
        accessories: [],
      },
      layout: 'annex_slide',
      plinth: { style: 'grass_curb', size: 1.0 },
      palette: {
        primary: '#FFFFFF',
        secondary: '#DDDDDD',
        accent: '#4DA3D9',
        awning: ['#FFFFFF', '#4DA3D9'],
        ink: '#1F1A17',
      },
      atlas: {
        cupWrap: null,
        lidTop: null,
        stickerSheet: 'data:image/png;base64,SHEET',
        grid: [3, 2],
        chromaKey: '#FF00FF',
      },
      mascots: [],
      props: [],
      signboard: {
        title: 'BOX',
        subtitle: 'Empty',
        date: '2026-12-21',
        note: '',
        rating: 5,
      },
      particles: [],
      defaultMood: 'day',
      rearEasterEgg: { type: 'sticker' },
    };

    const migrated = migrateV01ToV02(v01);
    expect(validateSpec(migrated).warnings).toEqual([]);
    expect(migrated.metadata?.stickerAtlas).toEqual({
      assetUri: 'data:image/png;base64,SHEET',
      grid: [3, 2],
      chromaKey: '#FF00FF',
    });
  });

  it('manages undo/redo, clears redo branch on push, isolates clones, and caps at maxEntries = 40', () => {
    const initial = { step: 0, nested: { label: 'init' } };
    const stack = createHistoryStack(initial, 40);

    // Mutating caller object does not affect internal snapshot.
    initial.nested.label = 'mutated';
    expect(stack.current).toEqual({ step: 0, nested: { label: 'init' } });
    expect(stack.canUndo).toBe(false);
    expect(stack.canRedo).toBe(false);

    stack.push({ step: 1, nested: { label: 'one' } });
    stack.push({ step: 2, nested: { label: 'two' } });
    expect(stack.canUndo).toBe(true);
    expect(stack.canRedo).toBe(false);

    expect(stack.undo().step).toBe(1);
    expect(stack.canUndo).toBe(true);
    expect(stack.canRedo).toBe(true);

    expect(stack.redo().step).toBe(2);
    expect(stack.canRedo).toBe(false);

    // Undo and push new branch -> redo branch cleared.
    expect(stack.undo().step).toBe(1);
    stack.push({ step: 99, nested: { label: 'branch' } });
    expect(stack.canRedo).toBe(false);
    expect(stack.current.step).toBe(99);
    expect(stack.undo().step).toBe(1);
    expect(stack.undo().step).toBe(0);
    expect(stack.canUndo).toBe(false);

    // Cap enforcement at maxEntries = 40 (total retained entries <= 40).
    const capped = createHistoryStack({ n: 0 }, 40);
    for (let i = 1; i <= 45; i += 1) {
      capped.push({ n: i });
    }
    expect(capped.current.n).toBe(45);
    let undoCount = 0;
    while (capped.canUndo) {
      capped.undo();
      undoCount += 1;
    }
    expect(undoCount).toBe(39);
    expect(capped.current.n).toBe(6);
  });

  it('round-trips isoToWorld and worldToIso within 1e-6', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, PLINTH_SIZE],
      [1, 0, PLINTH_SIZE],
      [0, 1, PLINTH_SIZE],
      [-2.5, 3.75, PLINTH_SIZE],
      [1.25, -4.5, 1.36],
      [-0.33, -0.67, 2.0],
    ];

    for (const [gx, gz, pitch] of samples) {
      const world = isoToWorld(gx, gz, pitch);
      const back = worldToIso(world.x, world.z, pitch);
      expect(Math.abs(back.gx - gx)).toBeLessThan(1e-6);
      expect(Math.abs(back.gz - gz)).toBeLessThan(1e-6);
    }

    const defaultWorld = isoToWorld(2, -1);
    const defaultBack = worldToIso(defaultWorld.x, defaultWorld.z);
    expect(Math.abs(defaultBack.gx - 2)).toBeLessThan(1e-6);
    expect(Math.abs(defaultBack.gz - -1)).toBeLessThan(1e-6);
  });

  it('exposes KitPromptPack and plugin contract types cleanly', () => {
    const promptPack: KitPromptPack = {
      vlmSystemPrompt: 'Extract container and palette.',
      wrapPromptTemplate: 'Seamless texture for {title}',
      stickerSheetPromptTemplate: '3x2 sheet on chroma green',
      photoRenderPromptTemplate: 'Studio macro photo of {title}',
      negativePrompt: 'blurry, text watermark',
      styleKeywords: ['miniature', 'cozy'],
    };
    const kit: CategoryKit = {
      id: 'drink',
      name: 'Drink Kit',
      presets: [makeValidFrustumSpec()],
      prompts: promptPack,
    };
    const style: StylePlugin = { id: 'toon' };
    const addon: AddonPlugin = { id: 'street' };
    const dirty: DirtyLevel = 'L2';

    expect(kit.prompts?.styleKeywords).toContain('miniature');
    expect(style.id).toBe('toon');
    expect(addon.id).toBe('street');
    expect(dirty).toBe('L2');
  });

  it('skips prototype-pollution surface keys (__proto__, constructor, prototype) with warnings', () => {
    const raw = JSON.parse(
      '{"surfaces":{"__proto__":{"color":"#ff0000"},"constructor":{"color":"#00ff00"},"prototype":{"color":"#0000ff"},"body":{"color":"#123456"}}}',
    ) as unknown;

    const result = validateSpec(raw);
    expect(Object.getPrototypeOf(result.spec.surfaces)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(result.spec.surfaces, '__proto__')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(result.spec.surfaces, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(result.spec.surfaces, 'prototype')).toBe(false);
    expect(({} as Record<string, unknown>).color).toBeUndefined();
    expect(result.spec.surfaces.body).toEqual({ color: '#123456' });
    expect(result.warnings.some((w) => w.includes('surfaces.__proto__'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('surfaces.constructor'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('surfaces.prototype'))).toBe(true);
  });
});
