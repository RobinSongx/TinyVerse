import type { EngineCategoryKit } from '@tinyverse/engine';
import { BOX_PRESETS, BOX_SLOTS } from './presets';
import { BOX_PROMPTS } from './prompts';
import { BOX_TOPPERS } from './toppers';

export const boxKit: EngineCategoryKit = {
  id: 'box',
  name: 'TinyVerse Box Kit',
  description: 'Official beveled rounded_box reference kit featuring Cake Box, Blind Box, and Gift Box presets.',
  defaultStyle: 'toon',
  toppers: BOX_TOPPERS,
  slots: BOX_SLOTS,
  presets: BOX_PRESETS,
  prompts: BOX_PROMPTS,
};

export { BOX_PRESETS, BOX_PROMPTS, BOX_SLOTS, BOX_TOPPERS };
