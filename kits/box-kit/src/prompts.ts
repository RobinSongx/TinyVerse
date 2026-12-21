import type { KitPromptPack } from '@tinyverse/schema';

export const BOX_PROMPTS: KitPromptPack = {
  vlmSystemPrompt: [
    'Analyze the attached packaging box, gift box, cake box, or blind box photo and return a single JSON object (no markdown fences) describing a cute 3D isometric miniature diorama.',
    'STRICT COPYRIGHT RULE: Preserve original box color schemes, typography layout, and decorative motifs, but NEVER generate copyrighted third-party franchise mascots.',
    'Choose ONLY from these allowed enum values:',
    '- container.shape: "rounded_box"',
    '- topper.type: "ribbon_bow" | "tuck_flap" | "display_window"',
    '- container.lidStyle: "flat" | "tuck_flap" | "ribbon"',
    '- plinth.style: "grass_curb" | "stone_tile"',
    '- accessories: subset of ["flag","sprinkles"]',
    '- particles: subset of ["sakura","leaves","fireflies"]',
    'Match topper type naturally: cake/pastry boxes -> display_window (+ windowFront: true), collector blind boxes -> tuck_flap, presents/keepsakes -> ribbon_bow.',
  ].join('\n'),
  wrapPromptTemplate: [
    'Create a flat unwrapped 2D carton wrap texture (wide 2:1 landscape) for {{title}}.',
    'Style: tactile storybook illustration with bold warm-charcoal ink outlines (#1F1A17) and clean flat cel-shaded colors.',
    'Visual details: {{description}}.',
    'CRITICAL LAYOUT: Completely flat 2D surface (no 3D box perspective, no drop shadow, no bow/flap painted onto the walls). Center main artwork cleanly inside x=34%..66%, y=18%..62% with matching uniform background {{primary}} on far-left/right edges for seamless wrapping.',
  ].join(' '),
  stickerSheetPromptTemplate: [
    'Generate a clean 3x2 cutout sticker sheet (square 1:1, 3 columns x 2 rows = 6 equal cells) on a completely flat uniform {{chromaKey}} background.',
    'NO shadows, NO grid lines, NO borders, at least 14% padding around each original charm or accessory. NEVER use {{chromaKey}} inside any object.',
    'Style: chunky hand-drawn toy-box illustration, bold warm-charcoal ink (#1F1A17), crisp 2-tone cel shading.',
    'Items: {{items}}.',
  ].join(' '),
  photoRenderPromptTemplate: [
    'Photorealistic tabletop studio macro photograph of a crafted miniature beveled paperboard {{title}} box diorama with matte cardboard texture, satin ribbon or acetate display window, and soft diffused lighting.',
  ].join(' '),
  negativePrompt: 'copyrighted character, blurry text, drop shadow, perspective warp, glossy plastic artifacts, watermark',
  styleKeywords: ['miniature packaging', 'beveled paperboard box', 'storybook toon craft', 'collectible display'],
};
