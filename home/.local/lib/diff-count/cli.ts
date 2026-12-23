/**
 * Prints the lines changed in a repo, without tests, lockfiles and the like.
 *
 * Usage: node cli.ts [what] [--json] [folder]
 *
 * What to count, by default the uncommitted changes:
 *   --staged, --unstaged
 *   --commit <commit>
 *   --range <from>..<to>
 *   --branch <base>       the current branch since it split off from <base>,
 *                         uncommitted changes included
 *
 * @module
 */

import { parseArgs } from 'node:util';
import { countFiles, type Total } from './count.ts';
import { type Comparison, compare, readChanges, readCommits } from './git.ts';

/** A total in words, such as `+12 −3 in 2 files`. */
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
  if (values.branch) chosen.push(compare.branch(values.branch));
  if (values.range) {
    const [, from, to] = /^(.+?)\.\.([^.].*)$/.exec(values.range) ?? [];
    if (!from || !to) throw new Error('--range needs <from>..<to>');
    chosen.push(compare.range(from, to));
  }
  if (chosen.length + (values.commit ? 1 : 0) > 1)
    throw new Error('Choose only one thing to count');

  const folder = positionals[0] ?? '.';
  const [changes] = values.commit
    ? await readCommits(folder, { to: values.commit, limit: 1 })
    : [await readChanges(folder, chosen[0] ?? compare.uncommitted)];
  if (!changes?.files) throw new Error("The commit before it isn't here");
  const { files, ...about } = changes;
  const count = countFiles(files);
  console.log(
    values.json
      ? JSON.stringify({ ...about, ...count }, null, 2)
      : `${label(count.totals.counted)} (left out: ${label(count.totals.excluded)})`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
