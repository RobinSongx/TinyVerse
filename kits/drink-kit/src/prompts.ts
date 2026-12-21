import type { KitPromptPack } from '@tinyverse/schema';

export const DRINK_PROMPTS: KitPromptPack = {
  vlmSystemPrompt: [
    'Analyze the attached drink/cup photo and return a single JSON object (no markdown fences) describing a cute 3D isometric miniature diorama.',
    'STRICT COPYRIGHT RULE: Preserve real cup branding, logos, graffiti, and side order stickers as photographed, but NEVER request copyrighted third-party mascots. Always describe original cute tiny animals or chibi baristas.',
    'Choose ONLY from these allowed enum values:',
    '- layout: "annex_slide" | "curved_stair_flat" | "curved_stair_cream"',
    '- topperType: "flat_lid" | "foil_seal" | "cream_mountain" | "rooftop_patio" | "dome_lid"',
    '- plinthStyle: "grass_curb" | "stone_tile"',
    '- accessories: subset of ["stopper","chimney","straw","flag","sprinkles"]',
    '- particles: subset of ["steam","sakura","leaves"]',
    'PHYSICAL COHERENCE RULES:',
    '- If the drink is iced/cold or uses dome_lid/foil_seal: set accessories to ["straw"] and NEVER include "steam" in particles.',
    '- Keep row-2 props strictly matched to actual drink ingredients (coffee beans, pastry, fruit wedges).',
  ].join('\n'),
  wrapPromptTemplate: [
    'Create a flat, unwrapped 2D cylindrical cup sleeve/label texture (wide 2:1 landscape) matching {{title}}.',
    'Style: cozy Japanese-Korean hand-drawn storybook cartoon illustration, bold uniform warm-charcoal ink (#1F1A17), crisp flat cel-shaded colors.',
    'Visual details: {{description}}.',
    'CRITICAL LAYOUT: Completely flat 2D rectangle (no 3D perspective, no shadows, no lid, no windows/doors/characters). Keep front logo and text inside x=34%..66%, y=12%..56%, leaving bottom 44% and far-left/right 20% clean uniform base color {{primary}}.',
  ].join(' '),
  stickerSheetPromptTemplate: [
    'Generate a clean 3x2 sticker sheet (square 1:1, 3 columns x 2 rows = 6 equal rectangular cells) on a completely flat uniform {{chromaKey}} background.',
    'NO gradients, NO shadows, NO grid lines, NO borders. Leave at least 14% empty padding around every item. NEVER use {{chromaKey}} inside any item.',
    'Style: ultra-cute chunky hand-drawn cartoon illustration, bold warm-charcoal ink (#1F1A17), flat 2-tone cel shading, original characters only.',
    'Items: {{items}}.',
  ].join(' '),
  photoRenderPromptTemplate: [
    'Photorealistic macro studio photograph of the isometric miniature drink-shop diorama built around {{title}}, resting on a clean tabletop plinth.',
    'Soft directional daylight, shallow depth of field, tactile matte clay/paper craft textures, authentic glass dome and warm interior cafe lighting.',
  ].join(' '),
  negativePrompt: 'copyrighted mascot, blurry, watermark, floor shadow, white sticker border, grid lines, 3d perspective distortion on wrap',
  styleKeywords: ['cozy storybook cafe', 'cel-shaded toon', 'warm charcoal ink', 'miniature isometric diorama'],
};
