import type { KitPromptPack } from '@tinyverse/schema';

export const CAKE_PROMPTS: KitPromptPack = {
  vlmSystemPrompt: [
    'Analyze the attached custom buttercream cake photo or description and return a single JSON object (no markdown fences) matching the TinyVerse v0.2 TinySceneSpec schema for kit "cake" and style "studio".',
    'Choose ONLY from these allowed enum values:',
    '- container.shape: "parametric_tiers"',
    '- tier.shape: "round" | "square" | "heart"',
    '- topper.type (piping style): "korean_minimal" | "vintage_lambeth" | "drip_ribbon"',
    '- attachment source.partId: "sign_hbd_gold" | "sign_cloud" | "sign_acrylic_heart" | "candle_spiral" | "candle_minimal" | "candle_number" | "bow_satin" | "fruit_strawberry" | "fruit_blueberry" | "macaron" | "flower_daisy" | "pearl_chain" | "mini_crown"',
    '- surfaces.inscription.inscription.placement: "top" | "side"',
    '- surfaces.inscription.inscription.fontStyle: "handwritten" | "serif" | "cute"',
    'Use normalized tier dimensions (radius in [0.06, 0.42], height in [0.05, 0.35]) ordered bottom-to-top in container.tiers, while surface anchors address tiers top-down (tier_0 = top tier, tier_1 = lower ledge).',
    'Keep surface UV coordinates cleanly inside the exposed surface (and outside upper tier radius for lower ledges).',
  ].join('\n'),
  wrapPromptTemplate: [
    'Create a soft seamless patisserie frosting texture swatch (wide 2:1 landscape) for {{title}}.',
    'Style: real hand-spatula animal buttercream finish with gentle horizontal smoothing bands and matte-velvet sheen.',
    'Color notes: {{description}} centered around {{primary}} with subtle natural tonal variation.',
    'CRITICAL: Completely flat top-down material swatch (no text, no cake silhouette, no drop shadow, no toppers) suitable for wrapping smoothly around a cylindrical or heart tier.',
  ].join(' '),
  stickerSheetPromptTemplate: [
    'Generate a clean 3x2 sheet of handcrafted patisserie cake toppers (square 1:1, 3 columns x 2 rows = 6 equal cells) on a completely flat uniform {{chromaKey}} background.',
    'NO shadows, NO grid lines, NO borders, at least 14% padding around each miniature decoration. NEVER use {{chromaKey}} inside any object.',
    'Style: soft studio macro patisserie aesthetic with fondant, satin ribbon, fresh berries, champagne gold, and pearl sugar details.',
    'Items: {{items}}.',
  ].join(' '),
  photoRenderPromptTemplate: [
    'Editorial tabletop studio photograph of the exact custom {{title}} buttercream cake shown in the 3D draft, preserving exact tier silhouette, piping style, inscription wording, and topper placement.',
    'Captured on a ceramic or waxed paperboard cake board atop a warm minimalist patisserie studio plinth with soft diffused key lighting, subtle spatula buttercream micro-texture, natural satin sheen on ribbons, glossy clearcoat on chocolate ganache drips and fresh berries, and shallow depth of field.',
  ].join(' '),
  negativePrompt:
    'cartoon outline, plastic toy gloss, warped tiers, floating toppers, garbled inscription text, watermark, cluttered background, harsh flash shadows',
  styleKeywords: [
    'studio patisserie macro',
    'artisan buttercream',
    'soft diffused daylight',
    'parametric cake tiers',
  ],
};
