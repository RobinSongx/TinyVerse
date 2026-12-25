import type { EngineCategoryKit } from '@tinyverse/engine';
import { CAKE_PIPING_TOPPERS } from './piping';
import { CAKE_PRESETS } from './presets';
import { CAKE_PROMPTS } from './prompts';
import { CAKE_PARTS, CAKE_TOPPER_IDS, type CakeTopperId } from './toppers';

export const cakeKit: EngineCategoryKit = {
  id: 'cake',
  name: 'TinyVerse Cake Kit',
  description:
    'Official pure-3D studio cake kit featuring parametric buttercream piping styles, 13 procedural toppers, and 4 signature presets.',
  defaultStyle: 'studio',
  toppers: CAKE_PIPING_TOPPERS,
  parts: CAKE_PARTS,
  presets: CAKE_PRESETS,
  prompts: CAKE_PROMPTS,
};

export {
  CAKE_PARTS,
  CAKE_PIPING_TOPPERS,
  CAKE_PRESETS,
  CAKE_PROMPTS,
  CAKE_TOPPER_IDS,
  type CakeTopperId,
};
