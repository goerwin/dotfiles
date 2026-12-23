// Prints the lines changed in a repo, without tests, lockfiles and the like.
//
// Usage: node cli.ts [what] [--json] [folder]
//
// What to count, by default the uncommitted changes:
//   --staged, --unstaged
//   --commit <commit>
//   --range <from>..<to>
//   --branch <base>       the current branch since it split off from <base>,
//                         uncommitted changes included

import { parseArgs } from 'node:util';
import { countFiles, type Total } from './count.ts';
import { type Comparison, compare, readChanges } from './git.ts';

const label = ({ files, added, deleted }: Total) =>
  `+${added} −${deleted} in ${files} file${files === 1 ? '' : 's'}`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      json: { type: 'boolean' },
      staged: { type: 'boolean' },
      unstaged: { type: 'boolean' },
      commit: { type: 'string' },
      range: { type: 'string' },
      branch: { type: 'string' },
    },
  });
  const chosen: Comparison[] = [];
  if (values.staged) chosen.push(compare.staged);
  if (values.unstaged) chosen.push(compare.unstaged);
  if (values.commit) chosen.push(compare.commit(values.commit));
  if (values.branch) chosen.push(compare.branch(values.branch));
  if (values.range) {
    const [, from, to] = /^(.+?)\.\.([^.].*)$/.exec(values.range) ?? [];
    if (!from || !to) throw new Error('--range needs <from>..<to>');
    chosen.push(compare.range(from, to));
  }
  if (chosen.length > 1) throw new Error('Choose only one thing to count');

  const { files, ...changes } = await readChanges(
    positionals[0] ?? '.',
    chosen[0] ?? compare.uncommitted,
  );
  const count = countFiles(files);
  console.log(
    values.json
      ? JSON.stringify({ ...changes, ...count }, null, 2)
      : `${label(count.totals.counted)} (left out: ${label(count.totals.excluded)})`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
