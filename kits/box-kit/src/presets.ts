import {
  CURRENT_SCHEMA_VERSION,
  PLINTH_SIZE,
  isoTuple,
  type SlotTransform,
  type TinySceneSpec,
} from '@tinyverse/schema';

function svgToDataUri(svg: string): string {
  const compact = svg.replace(/\s+/g, ' ').trim();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(compact)}`;
}

function makeBoxWrapSvg(opts: {
  bg: string;
  stripe: string;
  accent: string;
  ink: string;
  title: string;
  subtitle: string;
  motif: 'cake' | 'blind' | 'gift';
}): string {
  const { bg, stripe, accent, ink, title, subtitle, motif } = opts;
  const badgeSvg =
    motif === 'cake'
      ? `<circle cx="512" cy="148" r="28" fill="${accent}" stroke="${ink}" stroke-width="6"/><path d="M494 148 Q512 124 530 148" fill="#FFFDF8" stroke="${ink}" stroke-width="5"/><circle cx="512" cy="126" r="8" fill="#E53935" stroke="${ink}" stroke-width="4"/>`
      : motif === 'blind'
        ? `<polygon points="512,110 524,136 552,140 532,160 536,188 512,174 488,188 492,160 472,140 500,136" fill="${accent}" stroke="${ink}" stroke-width="6" stroke-linejoin="round"/>`
        : `<rect x="480" y="122" width="64" height="54" rx="8" fill="${accent}" stroke="${ink}" stroke-width="6"/><rect x="506" y="122" width="12" height="54" fill="#FFFDF8"/><rect x="480" y="143" width="64" height="12" fill="#FFFDF8"/>`;

  return svgToDataUri(`
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="512" viewBox="0 0 1024 512">
      <rect width="1024" height="512" fill="${bg}"/>
      <rect x="0" y="0" width="1024" height="44" fill="${stripe}" opacity="0.28"/>
      <rect x="0" y="452" width="1024" height="60" fill="${stripe}" opacity="0.32"/>
      <g opacity="0.16" fill="${stripe}">
        <rect x="48" y="64" width="32" height="360" rx="16"/>
        <rect x="168" y="64" width="32" height="360" rx="16"/>
        <rect x="824" y="64" width="32" height="360" rx="16"/>
        <rect x="944" y="64" width="32" height="360" rx="16"/>
      </g>
      <rect x="332" y="72" width="360" height="256" rx="28" fill="#FFFDF8" fill-opacity="0.94" stroke="${ink}" stroke-width="8"/>
      ${badgeSvg}
      <text x="512" y="242" text-anchor="middle" font-family="system-ui, sans-serif" font-size="38" font-weight="800" fill="${ink}">${title}</text>
      <text x="512" y="286" text-anchor="middle" font-family="system-ui, sans-serif" font-size="24" font-weight="600" fill="${stripe}">${subtitle}</text>
    </svg>
  `);
}

export const BOX_SLOTS: Record<string, Record<string, SlotTransform>> = {
  default: {
    box_top: { position: [0, 0.04, 0], yawDeg: 45, relativeToContainerTop: true },
    lid_edge: { position: [0.09, 0.036, 0.05], yawDeg: 45, relativeToContainerTop: true },
    lid_prop: { position: [-0.08, 0.036, -0.04], yawDeg: 45, relativeToContainerTop: true },
    door_front: { position: isoTuple(0, 0, 0.34), yawDeg: 45 },
    corner_left: { position: isoTuple(-0.33, 0, 0.14), yawDeg: 40 },
    corner_right: { position: isoTuple(0.33, 0, -0.14), yawDeg: 35 },
    corner_front_left: { position: isoTuple(-0.26, 0, 0.3), yawDeg: 45 },
    corner_front_right: { position: isoTuple(0.28, 0, 0.28), yawDeg: 45 },
    rear_left: { position: [-0.32, 0, -0.22], yawDeg: -135 },
    rear_right: { position: [0.22, 0, -0.32], yawDeg: -135 },
  },
};

export const BOX_PRESETS: TinySceneSpec[] = [
  {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'cake_box',
    kit: 'box',
    style: 'toon',
    container: {
      shape: 'rounded_box',
      width: 0.4,
      depth: 0.36,
      height: 0.34,
      bevelRadius: 0.028,
      lidStyle: 'flat',
      windowFront: true,
    },
    topper: {
      type: 'display_window',
      color: '#FFF3E4',
      accessories: ['sprinkles'],
      accessoryColor: '#F7A8C4',
      heightScale: 1.0,
    },
    plinth: {
      style: 'stone_tile',
      size: PLINTH_SIZE,
      color: '#F5E4D0',
      curbColor: '#F2C7D6',
    },
    palette: {
      primary: '#FFF6EB',
      secondary: '#F2C7D6',
      accent: '#E85D75',
      awning: ['#F7A8C4', '#FFFDF8'],
      ink: '#1F1A17',
    },
    surfaces: {
      wrap: {
        maps: {
          albedo: makeBoxWrapSvg({
            bg: '#FFF6EB',
            stripe: '#E07A9A',
            accent: '#F7A8C4',
            ink: '#1F1A17',
            title: 'PATISSERIE',
            subtitle: 'BERRY SHORTCAKE',
            motif: 'cake',
          }),
        },
      },
      signboard: {
        textCanvas: {
          title: 'CAKE BOX',
          subtitle: 'Berry Shortcake',
          date: '2026-12-21',
          note: 'Display-window bakery keepsake box.',
          rating: 5,
          badge: 'SWEET',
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
      boxKind: 'cake_box',
    },
  },
  {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'blind_box',
    kit: 'box',
    style: 'toon',
    container: {
      shape: 'rounded_box',
      width: 0.34,
      depth: 0.28,
      height: 0.44,
      bevelRadius: 0.022,
      lidStyle: 'flat',
    },
    topper: {
      type: 'tuck_flap',
      color: '#2B3A67',
      accessories: ['sprinkles'],
      accessoryColor: '#FFB703',
      heightScale: 1.0,
    },
    plinth: {
      style: 'stone_tile',
      size: PLINTH_SIZE,
      color: '#DDE7F7',
      curbColor: '#4A6FA5',
    },
    palette: {
      primary: '#E8F0FF',
      secondary: '#2B3A67',
      accent: '#FFB703',
      awning: ['#2B3A67', '#FFB703'],
      ink: '#1F1A17',
    },
    surfaces: {
      wrap: {
        maps: {
          albedo: makeBoxWrapSvg({
            bg: '#E8F0FF',
            stripe: '#2B3A67',
            accent: '#FFB703',
            ink: '#1F1A17',
            title: 'STAR SERIES',
            subtitle: 'MYSTERY EDITION',
            motif: 'blind',
          }),
        },
      },
      signboard: {
        textCanvas: {
          title: 'BLIND BOX',
          subtitle: 'Star Series 01',
          date: '2026-12-21',
          note: 'Collector display carton with tuck-flap header.',
          rating: 5,
          badge: 'RARE',
        },
      },
    },
    attachments: [],
    environment: {
      mood: 'sunset',
      weather: 'clear',
      particles: ['leaves'],
    },
    metadata: {
      boxKind: 'blind_box',
    },
  },
  {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'gift_box',
    kit: 'box',
    style: 'toon',
    container: {
      shape: 'rounded_box',
      width: 0.36,
      depth: 0.34,
      height: 0.32,
      bevelRadius: 0.026,
      lidStyle: 'flat',
    },
    topper: {
      type: 'ribbon_bow',
      color: '#F4EDE2',
      accessories: ['flag'],
      accessoryColor: '#D94E4E',
      heightScale: 1.0,
    },
    plinth: {
      style: 'grass_curb',
      size: PLINTH_SIZE,
      color: '#A6D668',
      curbColor: '#8C6239',
    },
    palette: {
      primary: '#FAF3E6',
      secondary: '#D9C2A3',
      accent: '#D94E4E',
      awning: ['#D94E4E', '#FFFDF8'],
      ink: '#1F1A17',
    },
    surfaces: {
      wrap: {
        maps: {
          albedo: makeBoxWrapSvg({
            bg: '#FAF3E6',
            stripe: '#D94E4E',
            accent: '#D94E4E',
            ink: '#1F1A17',
            title: 'FOR YOU',
            subtitle: 'SPECIAL EDITION',
            motif: 'gift',
          }),
        },
      },
      signboard: {
        textCanvas: {
          title: 'GIFT BOX',
          subtitle: 'Ribbon Keepsake',
          date: '2026-12-21',
          note: 'Wrapped satin ribbon box with gift tag.',
          rating: 5,
          badge: 'GIFT',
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
      boxKind: 'gift_box',
    },
  },
];
