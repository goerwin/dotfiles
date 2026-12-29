// Setting defaults that live in the code. bin/lib/build-extension.ts puts them in
// the built package.json, so the one here doesn't repeat them.

import { DEFAULT_EXCLUDE } from '../../../home/.local/lib/diff-count/count.ts';

export const settingDefaults = { 'diffCount.exclude': DEFAULT_EXCLUDE };
