// Setting defaults that live in the code. lib/build-extension.ts puts them in
// the built package.json, so the one here doesn't repeat them.

import { defaultExclude } from '../../../lib/diff-count/count.ts';

export const settingDefaults = { 'diffCount.exclude': defaultExclude };
