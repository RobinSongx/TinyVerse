import type { EngineCategoryKit } from '@tinyverse/engine';
import { DRINK_LAYOUTS } from './layouts/index';
import { DRINK_PARTS, DRINK_SLOTS } from './parts/index';
import { DRINK_PRESETS } from './presets';
import { DRINK_PROMPTS } from './prompts';
import { DRINK_TOPPERS } from './toppers';

export const drinkKit: EngineCategoryKit = {
  id: 'drink',
  name: 'TinyVerse Drink Kit',
  description: 'Official DrinkDiora miniature cafe diorama kit with frustum cups, 3 architectural layouts, and 5 toppers.',
  defaultStyle: 'toon',
  layouts: DRINK_LAYOUTS,
  toppers: DRINK_TOPPERS,
  parts: DRINK_PARTS,
  slots: DRINK_SLOTS,
  presets: DRINK_PRESETS,
  prompts: DRINK_PROMPTS,
};

export { DRINK_LAYOUTS, DRINK_PARTS, DRINK_PRESETS, DRINK_PROMPTS, DRINK_SLOTS, DRINK_TOPPERS };
