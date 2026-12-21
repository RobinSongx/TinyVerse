import sharp from 'sharp';
import {
  appendNegativePrompt,
  buildPhotoRenderPrompt,
  normalizeScenePlan,
  parseHex,
  toHex,
} from '../postprocess/imageSanitizer';
import type { AiHints, AiProvider, AiScenePlan, PhotoRenderRequest, PhotoRenderResult } from '../types';

function escapeXml(str: string): string {
  return String(str).replace(/[<>&'"]/g, (ch) => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    "'": '&apos;',
    '"': '&quot;',
  })[ch] ?? ch);
}

function pickAccentForRgb(r: number, g: number, b: number): string {
  if (b > r + 25 && b > g + 15) return '#F5C443';
  if (g > r + 15 && g > b + 15) return '#E87A5D';
  if (r > g + 25 && r > b + 25) return '#FFD43B';
  return '#4DA3D9';
}

function buildPlanFromStats(r: number, g: number, b: number, hints: AiHints = {}): AiScenePlan {
  const primary = toHex(r, g, b);
  const accent = pickAccentForRgb(r, g, b);
  const isDark = r * 0.299 + g * 0.587 + b * 0.114 < 120;
  const isGreen = g > r + 12 && g > b + 12;

  return normalizeScenePlan(
    {
      kit: hints.kit ?? 'drink',
      style: hints.style ?? 'toon',
      title: hints.title || (hints.kit === 'box' ? 'GIFT BOX' : isGreen ? 'MATCHA' : 'MY CAFE'),
      subtitle: hints.subtitle || (isGreen ? 'Iced Latte' : isDark ? 'Roast Brew' : 'Daily Cup'),
      badge: hints.badge || (isGreen ? 'ICE' : 'NEW'),
      layout: hints.layout,
      topperType: hints.topperType || 'flat_lid',
      palette: {
        primary,
        secondary: '#D4A878',
        accent,
        awning: [accent, '#FFFDF8'],
      },
      particles: isGreen ? ['leaves'] : ['steam'],
    },
    hints,
  );
}

/**
 * Deterministic offline AI provider for zero-key development, CI, and graceful fallbacks.
 * Uses sharp to sample input color statistics and synthesize clean PNG textures & previews.
 */
export function createMockProvider(): AiProvider {
  return {
    name: 'mock',

    async analyzePhoto(photoBuffer: Buffer, hints: AiHints = {}): Promise<AiScenePlan> {
      const stats = await sharp(photoBuffer).stats();
      const [rc, gc, bc] = stats.channels;
      return buildPlanFromStats(rc?.mean ?? 230, gc?.mean ?? 218, bc?.mean ?? 202, hints);
    },

    async analyzeInput(input: {
      photoBuffer?: Buffer;
      prompt?: string;
      hints?: AiHints;
    }): Promise<AiScenePlan> {
      if (input.photoBuffer && input.photoBuffer.length > 0) {
        return this.analyzePhoto(input.photoBuffer, {
          ...input.hints,
          ...(input.prompt ? { userPrompt: input.prompt } : {}),
        });
      }
      const p = (input.prompt ?? '').toLowerCase();
      if (p.includes('matcha') || p.includes('green') || p.includes('tea')) {
        return buildPlanFromStats(154, 198, 126, { ...input.hints, userPrompt: input.prompt });
      }
      if (p.includes('berry') || p.includes('pink') || p.includes('sakura')) {
        return buildPlanFromStats(242, 182, 198, { ...input.hints, userPrompt: input.prompt });
      }
      return buildPlanFromStats(230, 214, 196, { ...input.hints, userPrompt: input.prompt });
    },

    async generateSurfaceWrap(plan: AiScenePlan): Promise<Buffer> {
      const { primary, accent, ink } = plan.palette;
      const [r, g, b] = parseHex(primary);
      const textCol = r * 0.299 + g * 0.587 + b * 0.114 < 130 ? '#FFFDF8' : ink;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="512" viewBox="0 0 1024 512">
        <rect width="1024" height="512" fill="${primary}"/>
        <rect x="0" y="0" width="1024" height="18" fill="#FFFFFF" opacity="0.22"/>
        <rect x="0" y="484" width="1024" height="28" fill="#000000" opacity="0.14"/>
        <g transform="translate(512, 192)" text-anchor="middle">
          <rect x="-136" y="-92" width="272" height="164" rx="28" fill="none" stroke="${accent}" stroke-width="14"/>
          <text x="0" y="-8" font-family="Helvetica,Arial,sans-serif" font-size="52" font-weight="900" fill="${textCol}" letter-spacing="2">${escapeXml(plan.title)}</text>
          <text x="0" y="42" font-family="Arial,sans-serif" font-size="24" font-weight="700" fill="${textCol}" opacity="0.85">${escapeXml(plan.subtitle)}</text>
        </g>
        <g transform="translate(656, 130) rotate(3)">
          <rect width="102" height="184" rx="8" fill="#FAF8F2" stroke="${ink}" stroke-width="7"/>
          <text x="51" y="38" text-anchor="middle" font-family="monospace" font-size="22" font-weight="900" fill="${ink}">#001</text>
          <line x1="14" y1="54" x2="88" y2="54" stroke="${ink}" stroke-width="4"/>
          <line x1="14" y1="82" x2="82" y2="82" stroke="${ink}" stroke-width="4"/>
          <line x1="14" y1="106" x2="70" y2="106" stroke="${ink}" stroke-width="4"/>
          <rect x="18" y="132" width="66" height="30" fill="${ink}"/>
        </g>
      </svg>`;
      return sharp(Buffer.from(svg)).resize(1024, 512).png().toBuffer();
    },

    async generateStickerSheet(plan: AiScenePlan): Promise<Buffer> {
      const key = plan.chromaKey;
      const accent = plan.palette.accent;
      const ink = plan.palette.ink;
      const cell = (col: number, row: number, inner: string) =>
        `<g transform="translate(${Math.round(col * 341.33)}, ${row * 512})">${inner}</g>`;
      const bear = (shirt: string, wave: boolean) =>
        `<g transform="translate(170,295)" stroke="${ink}" stroke-width="14" stroke-linejoin="round" stroke-linecap="round">
          <circle cx="-54" cy="-114" r="26" fill="#C98A5B"/><circle cx="54" cy="-114" r="26" fill="#C98A5B"/>
          <ellipse cx="0" cy="46" rx="62" ry="68" fill="${shirt}"/>
          <circle cx="0" cy="-54" r="72" fill="#C98A5B"/>
          <circle cx="-22" cy="-58" r="8" fill="${ink}" stroke="none"/><circle cx="22" cy="-58" r="8" fill="${ink}" stroke="none"/>
          <path d="M -8 -36 Q 0 -28 8 -36" fill="none" stroke="${ink}" stroke-width="7"/>
          <polygon points="-22,20 22,20 16,70 -16,70" fill="#FFFDF8"/>
          ${wave ? '<ellipse cx="74" cy="-6" rx="18" ry="32" transform="rotate(30 74 -6)" fill="#C98A5B"/>' : ''}
        </g>`;
      const cat = `<g transform="translate(170,295)" stroke="${ink}" stroke-width="14" stroke-linejoin="round">
        <polygon points="-64,-92 -46,-148 -14,-110" fill="#FFFDF8"/><polygon points="64,-92 46,-148 14,-110" fill="#FFFDF8"/>
        <ellipse cx="0" cy="46" rx="60" ry="66" fill="${accent}"/>
        <circle cx="0" cy="-52" r="70" fill="#FFFDF8"/>
        <circle cx="-22" cy="-56" r="8" fill="${ink}" stroke="none"/><circle cx="22" cy="-56" r="8" fill="${ink}" stroke="none"/>
        <path d="M -8 -34 Q 0 -26 8 -34" fill="none" stroke="${ink}" stroke-width="7"/>
      </g>`;
      const plant = `<g transform="translate(170,310)" stroke="${ink}" stroke-width="14" stroke-linejoin="round">
        <polygon points="-58,18 58,18 42,108 -42,108" fill="#D97A4A"/>
        <circle cx="-38" cy="-22" r="42" fill="#78C257"/><circle cx="38" cy="-22" r="42" fill="#68B048"/>
        <circle cx="0" cy="-58" r="48" fill="#8CD46A"/>
      </g>`;
      const sack = `<g transform="translate(170,315)" stroke="${ink}" stroke-width="14" stroke-linejoin="round">
        <rect x="-72" y="-56" width="144" height="156" rx="30" fill="#D8AE7E"/>
        <rect x="-56" y="4" width="112" height="40" rx="10" fill="${accent}" stroke-width="8"/>
      </g>`;
      const mug = `<g transform="translate(170,315)" stroke="${ink}" stroke-width="14" stroke-linejoin="round">
        <rect x="-64" y="-44" width="128" height="128" rx="22" fill="#FFFDF8"/>
        <path d="M 64 -16 C 102 -16, 102 52, 64 52" fill="none" stroke="${ink}" stroke-width="14"/>
        <circle cx="0" cy="20" r="24" fill="${accent}" stroke-width="8"/>
      </g>`;

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
        <rect width="1024" height="1024" fill="${key}"/>
        ${cell(0, 0, bear(accent, false))}
        ${cell(1, 0, bear('#F5C443', true))}
        ${cell(2, 0, cat)}
        ${cell(0, 1, plant)}
        ${cell(1, 1, sack)}
        ${cell(2, 1, mug)}
      </svg>`;
      return sharp(Buffer.from(svg)).resize(1024, 1024).png().toBuffer();
    },

    async generateTopperTexture(plan: AiScenePlan): Promise<Buffer> {
      const fill = plan.topper?.color ?? plan.palette.secondary;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
        <rect width="512" height="512" fill="${fill}"/>
        <circle cx="256" cy="256" r="218" fill="none" stroke="#FFFDF8" stroke-width="10" stroke-dasharray="16 12"/>
        <text x="256" y="276" text-anchor="middle" font-family="Arial Black,sans-serif" font-size="56" fill="#FFFDF8">${escapeXml(plan.title)}</text>
      </svg>`;
      return sharp(Buffer.from(svg)).resize(512, 512).png().toBuffer();
    },

    async renderPhotoPreview(request: PhotoRenderRequest): Promise<PhotoRenderResult> {
      // Honor prompt + negativePrompt contract cleanly in offline mode without altering pixels
      void appendNegativePrompt(
        buildPhotoRenderPrompt(request.spec, request.promptPack, request.prompt),
        request.negativePrompt,
      );
      const meta = await sharp(request.imageBuffer).metadata();
      const width = meta.width && meta.width > 0 ? meta.width : 512;
      const height = meta.height && meta.height > 0 ? meta.height : 512;
      const tint = request.spec.environment.mood === 'night'
        ? '#1A2438'
        : request.spec.environment.mood === 'sunset'
          ? '#F6B88A'
          : '#FFF8EE';
      const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
        <defs>
          <radialGradient id="studioGlow" cx="50%" cy="38%" r="65%">
            <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.18"/>
            <stop offset="70%" stop-color="${tint}" stop-opacity="0.06"/>
            <stop offset="100%" stop-color="#1A1614" stop-opacity="0.28"/>
          </radialGradient>
        </defs>
        <rect width="${width}" height="${height}" fill="url(#studioGlow)"/>
      </svg>`;

      const imageBuffer = await sharp(request.imageBuffer)
        .resize(width, height, { fit: 'cover' })
        .composite([{ input: Buffer.from(overlaySvg), blend: 'over' }])
        .png()
        .toBuffer();

      return { imageBuffer, mimeType: 'image/png' };
    },
  };
}
