import {
  CURRENT_SCHEMA_VERSION,
  PLINTH_SIZE,
  type TinySceneSpec,
} from '@tinyverse/schema';
import { svgToDataUri } from './parts/index';

function makeCupWrapSvg(opts: {
  bg: string;
  band: string;
  accent: string;
  ink: string;
  title: string;
  subtitle: string;
  emblem: 'mug' | 'blossom' | 'leaf' | 'cheese' | 'lemon' | 'wave';
}): string {
  const { bg, band, accent, ink, title, subtitle, emblem } = opts;
  const motif =
    emblem === 'blossom'
      ? `<circle cx="512" cy="146" r="24" fill="${accent}" stroke="${ink}" stroke-width="6"/><circle cx="484" cy="134" r="18" fill="${accent}" stroke="${ink}" stroke-width="5"/><circle cx="540" cy="134" r="18" fill="${accent}" stroke="${ink}" stroke-width="5"/><circle cx="512" cy="138" r="9" fill="#FFF8DC"/>`
      : emblem === 'leaf'
        ? `<path d="M512 108 C548 118 552 158 512 178 C472 158 476 118 512 108 Z" fill="${accent}" stroke="${ink}" stroke-width="6"/><path d="M512 122 L512 168" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`
        : emblem === 'cheese'
          ? `<polygon points="468,172 556,172 536,118 478,136" fill="${accent}" stroke="${ink}" stroke-width="6" stroke-linejoin="round"/><circle cx="502" cy="154" r="7" fill="${bg}" stroke="${ink}" stroke-width="4"/><circle cx="528" cy="146" r="6" fill="${bg}" stroke="${ink}" stroke-width="4"/>`
          : emblem === 'lemon'
            ? `<circle cx="512" cy="144" r="34" fill="#FFE45E" stroke="${ink}" stroke-width="6"/><circle cx="512" cy="144" r="22" fill="#FFF9C4" stroke="${ink}" stroke-width="4"/><path d="M512 122 L512 166 M490 144 L534 144" stroke="${ink}" stroke-width="4"/>`
            : emblem === 'wave'
              ? `<path d="M460 150 Q486 118 512 150 T564 150" fill="none" stroke="#FFFDF8" stroke-width="10" stroke-linecap="round"/><path d="M460 166 Q486 134 512 166 T564 166" fill="none" stroke="${accent}" stroke-width="7" stroke-linecap="round"/>`
              : `<rect x="480" y="122" width="64" height="48" rx="10" fill="${accent}" stroke="${ink}" stroke-width="6"/><path d="M544 134 Q564 134 564 148 Q564 160 544 160" fill="none" stroke="${ink}" stroke-width="6"/><path d="M498 112 Q502 98 498 88 M524 112 Q528 98 524 88" fill="none" stroke="${ink}" stroke-width="5" stroke-linecap="round"/>`;

  return svgToDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="512" viewBox="0 0 1024 512">
      <rect width="1024" height="512" fill="${bg}"/>
      <rect x="0" y="294" width="1024" height="18" fill="${band}" opacity="0.28"/>
      <rect x="348" y="64" width="328" height="218" rx="28" fill="#FFFDF8" fill-opacity="0.9" stroke="${ink}" stroke-width="8"/>
      ${motif}
      <text x="512" y="220" text-anchor="middle" font-family="system-ui, sans-serif" font-size="38" font-weight="800" fill="${ink}">${title}</text>
      <text x="512" y="256" text-anchor="middle" font-family="system-ui, sans-serif" font-size="22" font-weight="600" fill="${band}">${subtitle}</text>
    </svg>
  `);
}

function makeFoilSealSvg(bg: string, accent: string, ink: string, label: string): string {
  return svgToDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
      <rect width="512" height="512" fill="${bg}"/>
      <circle cx="256" cy="256" r="208" fill="#FFF9E6" stroke="${ink}" stroke-width="14"/>
      <circle cx="256" cy="256" r="172" fill="${accent}" opacity="0.22"/>
      <circle cx="256" cy="220" r="68" fill="#FFE45E" stroke="${ink}" stroke-width="10"/>
      <circle cx="256" cy="220" r="44" fill="#FFFDF2" stroke="${ink}" stroke-width="6"/>
      <path d="M256 176 L256 264 M212 220 L300 220" stroke="${ink}" stroke-width="6"/>
      <text x="256" y="362" text-anchor="middle" font-family="system-ui, sans-serif" font-size="44" font-weight="900" fill="${ink}">${label}</text>
    </svg>
  `);
}

export const DRINK_PRESETS: TinySceneSpec[] = [
  {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'tpl-doodle-americano',
    kit: 'drink',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.22,
      bottomRadius: 0.16,
      height: 0.5,
      translucent: false,
    },
    topper: {
      type: 'flat_lid',
      color: '#FAF5EC',
      accessories: ['chimney'],
      accessoryColor: '#8C7D70',
    },
    layout: 'annex_slide',
    plinth: {
      style: 'grass_curb',
      size: PLINTH_SIZE,
      color: '#A6D668',
      curbColor: '#7B5B3E',
    },
    palette: {
      primary: '#EFE7DB',
      secondary: '#C6A27E',
      accent: '#4DA3D9',
      awning: ['#FAF5EC', '#3C322C'],
      ink: '#1F1A17',
    },
    surfaces: {
      wrap: {
        maps: {
          albedo: makeCupWrapSvg({
            bg: '#EFE7DB',
            band: '#3C322C',
            accent: '#4DA3D9',
            ink: '#1F1A17',
            title: 'GOOD MOOD',
            subtitle: 'HOT AMERICANO',
            emblem: 'mug',
          }),
        },
      },
      signboard: {
        textCanvas: {
          title: 'GOOD MOOD',
          subtitle: 'Hot Americano',
          date: '2026-12-17',
          note: 'Hand-drawn kraft hot Americano.',
          rating: 5,
          badge: 'HOT',
        },
      },
    },
    attachments: [
      {
        id: 'patio_plant',
        kind: 'procedural_3d',
        anchor: { mode: 'slot', slotId: 'corner_left' },
        source: { partId: 'potted_plant' },
        transform: { scale: 1.05 },
      },
    ],
    environment: {
      mood: 'day',
      weather: 'clear',
      particles: ['steam'],
    },
    metadata: {
      category: 'coffee',
      rearEasterEgg: { type: 'takeout_window', text: 'GOOD MOOD' },
    },
  },
  {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'tpl-sakura-matcha',
    kit: 'drink',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.22,
      bottomRadius: 0.16,
      height: 0.45,
      translucent: true,
      liquidColor: '#A5D283',
    },
    topper: {
      type: 'cream_mountain',
      color: '#F7A8C4',
      accessories: ['sprinkles'],
      accessoryColor: '#98C973',
      heightScale: 1.12,
    },
    layout: 'curved_stair_cream',
    plinth: {
      style: 'stone_tile',
      size: PLINTH_SIZE,
      color: '#F2CFA3',
      curbColor: '#F8DCE6',
    },
    palette: {
      primary: '#A5D283',
      secondary: '#F9D6B0',
      accent: '#F7A8C4',
      awning: ['#F7A8C4', '#FFFDF8'],
      ink: '#1F1A17',
    },
    surfaces: {
      wrap: {
        maps: {
          albedo: makeCupWrapSvg({
            bg: '#A5D283',
            band: '#4C7A34',
            accent: '#F7A8C4',
            ink: '#1F1A17',
            title: 'FOREST TEA',
            subtitle: 'SAKURA MATCHA',
            emblem: 'blossom',
          }),
        },
      },
      signboard: {
        textCanvas: {
          title: 'FOREST TEA',
          subtitle: 'Sakura Matcha',
          date: '2026-12-17',
          note: 'Matcha cloud topped with sakura cream mountain.',
          rating: 5,
          badge: 'A042',
        },
      },
    },
    attachments: [],
    environment: {
      mood: 'day',
      weather: 'clear',
      particles: ['sakura'],
    },
    metadata: {
      category: 'tea',
      rearEasterEgg: { type: 'note_wall', text: 'MATCHA DAY' },
    },
  },
  {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'tpl-olive-americano',
    kit: 'drink',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.22,
      bottomRadius: 0.16,
      height: 0.5,
      translucent: false,
    },
    topper: {
      type: 'flat_lid',
      color: '#FAF4E8',
      accessories: ['stopper'],
      accessoryColor: '#D94E3B',
    },
    layout: 'curved_stair_flat',
    plinth: {
      style: 'stone_tile',
      size: PLINTH_SIZE,
      color: '#EED2A8',
      curbColor: '#C99F6E',
    },
    palette: {
      primary: '#4A5D23',
      secondary: '#D9B382',
      accent: '#D94E3B',
      awning: ['#4A5D23', '#FAF5EC'],
      ink: '#1F1A17',
    },
    surfaces: {
      wrap: {
        maps: {
          albedo: makeCupWrapSvg({
            bg: '#4A5D23',
            band: '#2B3614',
            accent: '#78A84C',
            ink: '#1F1A17',
            title: 'PINE & BEAN',
            subtitle: 'YUNNAN ROAST',
            emblem: 'leaf',
          }),
        },
      },
      signboard: {
        textCanvas: {
          title: 'PINE & BEAN',
          subtitle: 'Yunnan Roast',
          date: '2026-12-19',
          note: 'Highland estate roast with nutty cocoa finish.',
          rating: 5,
          badge: 'SOE',
        },
      },
    },
    attachments: [],
    environment: {
      mood: 'day',
      weather: 'clear',
      particles: ['steam'],
    },
    metadata: {
      category: 'coffee',
      rearEasterEgg: { type: 'takeout_window', text: 'YUNNAN ROAST' },
    },
  },
  {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'tpl-savory-cheese',
    kit: 'drink',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.22,
      bottomRadius: 0.16,
      height: 0.5,
      translucent: false,
    },
    topper: {
      type: 'rooftop_patio',
      color: '#FAF5EC',
      accessories: ['flag'],
      accessoryColor: '#F5C443',
    },
    layout: 'curved_stair_flat',
    plinth: {
      style: 'stone_tile',
      size: PLINTH_SIZE,
      color: '#F1DFC2',
      curbColor: '#CFAF82',
    },
    palette: {
      primary: '#F7F0E2',
      secondary: '#D9B382',
      accent: '#F5C443',
      awning: ['#F5C443', '#FFFDF8'],
      ink: '#1F1A17',
    },
    surfaces: {
      wrap: {
        maps: {
          albedo: makeCupWrapSvg({
            bg: '#F7F0E2',
            band: '#9C7338',
            accent: '#F5C443',
            ink: '#1F1A17',
            title: 'MELT LAB',
            subtitle: 'SAVORY CHEESE',
            emblem: 'cheese',
          }),
        },
      },
      signboard: {
        textCanvas: {
          title: 'MELT LAB',
          subtitle: 'Savory Cheese',
          date: '2026-12-19',
          note: 'Sea-salt cheese latte with a rooftop terrace.',
          rating: 5,
          badge: 'CHEESE',
        },
      },
    },
    attachments: [],
    environment: {
      mood: 'day',
      weather: 'clear',
      particles: ['leaves'],
    },
    metadata: {
      category: 'coffee',
      rearEasterEgg: { type: 'note_wall', text: 'CHEESE DAY' },
    },
  },
  {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'tpl-sunny-lemon',
    kit: 'drink',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.215,
      bottomRadius: 0.155,
      height: 0.54,
      translucent: true,
      liquidColor: '#FFF08A',
    },
    topper: {
      type: 'foil_seal',
      color: '#E53935',
      accessories: ['straw'],
      accessoryColor: '#E53935',
    },
    layout: 'annex_slide',
    plinth: {
      style: 'grass_curb',
      size: PLINTH_SIZE,
      color: '#A8DC6B',
      curbColor: '#D4B083',
    },
    palette: {
      primary: '#FFF4A8',
      secondary: '#E6B87A',
      accent: '#E53935',
      awning: ['#E53935', '#FFFDF8'],
      ink: '#1F1A17',
    },
    surfaces: {
      wrap: {
        maps: {
          albedo: makeCupWrapSvg({
            bg: '#FFF4A8',
            band: '#C62828',
            accent: '#E53935',
            ink: '#1F1A17',
            title: 'SUNNY POP',
            subtitle: 'LEMON WATER',
            emblem: 'lemon',
          }),
        },
      },
      lid_top: {
        maps: {
          albedo: makeFoilSealSvg('#E53935', '#FFE45E', '#1F1A17', 'FRESH POP'),
        },
      },
      signboard: {
        textCanvas: {
          title: 'SUNNY POP',
          subtitle: 'Lemon Water',
          date: '2026-12-19',
          note: 'Fresh iced lemon tea under a crimson foil seal.',
          rating: 5,
          badge: 'ICED',
        },
      },
    },
    attachments: [],
    environment: {
      mood: 'day',
      weather: 'clear',
      particles: ['leaves'],
    },
    metadata: {
      category: 'drink',
      rearEasterEgg: { type: 'sticker', text: 'FRESH LEMON' },
    },
  },
  {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'tpl-cobalt-americano',
    kit: 'drink',
    style: 'toon',
    container: {
      shape: 'frustum',
      topRadius: 0.22,
      bottomRadius: 0.16,
      height: 0.5,
      translucent: false,
    },
    topper: {
      type: 'flat_lid',
      color: '#FAF6EE',
      accessories: ['stopper'],
      accessoryColor: '#1E64D8',
    },
    layout: 'curved_stair_flat',
    plinth: {
      style: 'stone_tile',
      size: PLINTH_SIZE,
      color: '#EFE2CE',
      curbColor: '#CBB292',
    },
    palette: {
      primary: '#0E3B8C',
      secondary: '#D9B382',
      accent: '#2D6CDF',
      awning: ['#174EA6', '#FFFDF8'],
      ink: '#1F1A17',
    },
    surfaces: {
      wrap: {
        maps: {
          albedo: makeCupWrapSvg({
            bg: '#0E3B8C',
            band: '#08265C',
            accent: '#59A0FF',
            ink: '#1F1A17',
            title: 'BLUEWAVE',
            subtitle: 'ETHIOPIA SOE',
            emblem: 'wave',
          }),
        },
      },
      signboard: {
        textCanvas: {
          title: 'BLUEWAVE',
          subtitle: 'Ethiopia SOE',
          date: '2026-12-19',
          note: 'Pour-over citrus blossom notes in cobalt blue.',
          rating: 5,
          badge: 'SOE',
        },
      },
    },
    attachments: [],
    environment: {
      mood: 'day',
      weather: 'clear',
      particles: ['steam'],
    },
    metadata: {
      category: 'coffee',
      rearEasterEgg: { type: 'takeout_window', text: 'ETHIOPIA SOE' },
    },
  },
];
