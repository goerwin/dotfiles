// The uncommitted lines in a folder's repo, like "+120 -34", for the Claude
// Code (~/.claude/statusline.ts) and Codex (~/.codex/ai-usage-statusline.ts)
// status lines. Leaves out tests, lockfiles and the like, as diff-count does.

import { countFiles } from './diff-count/count.ts';
import { compare, readChanges } from './diff-count/git.ts';
import type { Line } from './usage.ts';

// Empty with no changes, outside a repo, or if Git takes longer than timeout
// (in milliseconds), so a huge repo doesn't hold up the status line.
export async function uncommittedLine(
  folder: string,
  { timeout = 500 }: { timeout?: number } = {},
): Promise<Line> {
  try {
    const { files } = await readChanges(folder, compare.uncommitted, {
      signal: AbortSignal.timeout(timeout),
    });
    if (!files.length) return [];
    const { added, deleted } = countFiles(files).totals.counted;
    return [
      { text: `+${added}`, color: 'green' },
      { text: ' ' },
      { text: `-${deleted}`, color: 'red' },
    ];
  } catch {
    return [];
  }
}
