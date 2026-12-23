/**
 * Reads the files changed in a Git repo: {@link readChanges} between two
 * points, {@link readCommits} by each commit. `./count.ts` adds them up.
 *
 * Commits go by any name Git knows: a branch, a tag, `HEAD~2`, an id. Nothing
 * is fetched, so `origin/main` is as last fetched, and the repo and its index
 * never change.
 *
 * @module
 */

import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FileChange } from './count.ts';

/** Where a comparison ends. Only the worktree includes new, unadded files. */
export type To = { commit: string } | 'staged' | 'worktree';

/** The two points to compare. {@link compare} has the usual ones. */
export type Comparison =
  | { from: { commit: string } | { forkFrom: string }; to: To }
  | { from: 'staged'; to: 'worktree' };

const head = { commit: 'HEAD' };

/** The usual comparisons, by name. */
export const compare = {
  /** Everything since the last commit: staged, unstaged and new files. */
  uncommitted: { from: head, to: 'worktree' },
  /** Only what's staged. */
  staged: { from: head, to: 'staged' },
  /** Only what isn't staged, new files included. */
  unstaged: { from: 'staged', to: 'worktree' },
  /** The net difference between two commits, without `from`'s own changes. */
  range: (from: string, to: string): Comparison => ({
    from: { commit: from },
    to: { commit: to },
  }),
  /**
   * A branch's own changes since it split off from `base`, as pull requests
   * are counted. By default the current branch's, uncommitted ones included.
   *
   * @example
   * ```ts
   * compare.branch('origin/main');
   * compare.branch('main', { commit: 'feat/my-feature' });
   * ```
   */
  branch: (base: string, to: To = 'worktree'): Comparison => ({
    from: { forkFrom: base },
    to,
  }),
} as const;

/** A changed file, as Git reports it. */
export type GitFileChange = FileChange & {
  status: 'added' | 'deleted' | 'modified' | 'renamed';
  /** Where a renamed file was. */
  previousPath?: string;
  /** Binary files have no lines, so they count as 0. */
  binary: boolean;
};

/** A commit, as {@link readCommits} gives it. */
export type CommitChanges = {
  id: string;
  /** The first line of its message. */
  subject: string;
  author: string;
  /** When it was written, in ISO 8601. */
  date: string;
  /**
   * What it changed. A merge is compared with its first parent. Not set for a
   * shallow clone's oldest commits, since what came before isn't there.
   */
  files?: GitFileChange[];
};

const run = promisify(execFile);

async function git(
  cwd: string,
  args: string[],
  { input = '', env = {} }: { input?: string; env?: NodeJS.ProcessEnv } = {},
) {
  // Without optional locks, so reading in the background never makes another
  // git command fail.
  const running = run('git', ['--no-optional-locks', ...args], {
    cwd,
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  running.child.stdin?.end(input);
  try {
    return (await running).stdout;
  } catch (error) {
    // Git's own words, such as "fatal: bad revision 'x'".
    const { stderr } = error as { stderr?: string };
    throw stderr ? new Error(stderr.trim(), { cause: error }) : error;
  }
}

const diffFlags = [
  ...['--raw', '--numstat', '-z', '--find-renames'],
  ...['--no-ext-diff', '--no-textconv', '--no-relative'],
];

const statuses: Record<string, GitFileChange['status']> = {
  A: 'added',
  D: 'deleted',
  R: 'renamed',
};

/**
 * Reads the files in the output of {@link diffFlags}, up to an empty record,
 * which ends the output or, in a log, the commit.
 *
 * First comes each file's status, `:mode mode id id M\0path\0`, then its
 * lines, `added\tdeleted\tpath\0`. Renames have `R100\0old\0new\0` and
 * `added\tdeleted\t\0old\0new\0`, and binary files `-` for both numbers.
 */
function parseFiles(next: () => string) {
  const status = new Map<string, GitFileChange['status']>();
  const files = new Map<string, GitFileChange>();
  for (let record = next(); record; record = next()) {
    // In a log, a commit's first record comes after a line break.
    const letter = /^\n?:.* ([A-Z])\d*$/.exec(record)?.[1];
    if (letter) {
      if (letter === 'R') next();
      status.set(next(), statuses[letter] ?? 'modified');
      continue;
    }
    const [added, deleted, ...name] = record.split('\t');
    const previousPath = name.join('\t') ? undefined : next();
    const path = name.join('\t') || next();
    // By path, since a file with conflicts can come twice.
    files.set(path, {
      path,
      ...(previousPath && { previousPath }),
      status: status.get(path) ?? 'modified',
      added: Number(added) || 0,
      deleted: Number(deleted) || 0,
      binary: added === '-',
    });
  }
  return [...files.values()];
}

function reader(output: string) {
  const records = output.split('\0').values();
  return () => records.next().value ?? '';
}

/**
 * Reads the net difference between two points of a repo: a line added and then
 * removed between them doesn't count.
 *
 * @param folder - Any folder of the repo. The whole repo is read.
 * @returns The files, and the repo's folder, which their paths start from.
 * @throws {Error} If the folder is in no repo, the repo doesn't have one of
 *   the commits, or `forkFrom` has no commit in common with `to`.
 *
 * @example
 * ```ts
 * await readChanges(folder, compare.uncommitted);
 * await readChanges(folder, compare.range('v1', 'v2'));
 * ```
 */
export async function readChanges(
  folder: string,
  { from, to }: Comparison,
): Promise<{ root: string; files: GitFileChange[] }> {
  const paths = ['--show-toplevel', '--git-path', 'index'];
  const [root = '', index = '', hasCommits] = (
    await git(folder, [
      ...['rev-parse', '--path-format=absolute', ...paths],
      ...['--revs-only', 'HEAD'],
    ])
  ).split('\n');

  const points = [...(to === 'staged' ? ['--cached'] : []), '--end-of-options'];
  if (from !== 'staged') {
    if ('forkFrom' in from) {
      points.push(await forkPoint(root, from.forkFrom, to));
    } else if (from.commit === 'HEAD' && !hasCommits) {
      const emptyFolder = ['hash-object', '-t', 'tree', '/dev/null'];
      points.push((await git(root, emptyFolder)).trim());
    } else points.push(from.commit);
  }
  if (typeof to === 'object') points.push(to.commit);

  const diff = (env?: NodeJS.ProcessEnv) =>
    git(root, ['diff', ...diffFlags, ...points, '--'], { env });
  const output = await (to === 'worktree'
    ? withNewFiles(root, index, diff)
    : diff());
  return { root, files: parseFiles(reader(output)) };
}

async function forkPoint(root: string, base: string, to: To) {
  const tip = typeof to === 'object' ? to.commit : 'HEAD';
  try {
    const args = ['merge-base', '--end-of-options', base, tip];
    return (await git(root, args)).trim();
  } catch (error) {
    // Git says nothing when there's none.
    if (error instanceof Error && error.cause) throw error;
    throw new Error(`Nothing in common with "${base}" here`);
  }
}

// `git diff` leaves out new files until they're added. This adds them to a
// copy of the index, so the repo's own index stays as it is, and a file moved
// without `git mv` counts only its edits.
async function withNewFiles(
  root: string,
  index: string,
  diff: (env?: NodeJS.ProcessEnv) => Promise<string>,
) {
  const others = ['ls-files', '--others', '--exclude-standard', '-z'];
  // A repo inside this one shows as "folder/": its files aren't this repo's.
  const created = (await git(root, others))
    .split('\0')
    .filter((path) => path && !path.endsWith('/'));
  if (!created.length) return diff();

  const folder = await mkdtemp(join(tmpdir(), 'diff-count-'));
  try {
    const copy = join(folder, 'index');
    await copyFile(index, copy).catch((error) => {
      if (error.code !== 'ENOENT') throw error; // Nothing was ever added.
    });
    const env = { GIT_INDEX_FILE: copy, GIT_LITERAL_PATHSPECS: '1' };
    const fromInput = ['--pathspec-from-file=-', '--pathspec-file-nul'];
    await git(root, ['add', '--intent-to-add', ...fromInput], {
      input: created.join('\0'),
      env,
    });
    return await diff(env);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Reads the files each commit changed, newest commit first. Runs Git once for
 * the whole list, so it's fast for hundreds of commits.
 *
 * @param folder - Any folder of the repo.
 * @param options - The commits `to` has and `from` doesn't, up to `limit`. By
 *   default, HEAD's whole history.
 * @throws {Error} If the folder is in no repo, or the repo doesn't have one of
 *   the commits.
 *
 * @example
 * ```ts
 * await readCommits(folder, { from: 'origin/main' });
 * const [commit] = await readCommits(folder, { to: 'v1', limit: 1 });
 * ```
 */
export async function readCommits(
  folder: string,
  options: { from?: string; to?: string; limit?: number } = {},
): Promise<CommitChanges[]> {
  const { from, to = 'HEAD', limit } = options;
  const output = await git(folder, [
    ...['log', ...diffFlags, '--root', '--diff-merges=first-parent'],
    ...['--topo-order', '--no-show-signature', '--encoding=UTF-8'],
    // An empty record before each commit. %D says if it's a clone's oldest.
    ...['--decorate=full', '--format=%x00%H%x00%an%x00%aI%x00%s%x00%D'],
    ...(limit === undefined ? [] : [`--max-count=${limit}`]),
    ...['--end-of-options', to, ...(from ? [`^${from}`] : []), '--'],
  ]);
  const next = reader(output);
  const commits: CommitChanges[] = [];
  next();
  for (let id = next(); id; id = next()) {
    const [author, date, subject] = [next(), next(), next()];
    const isCutOff = next().split(', ').includes('grafted');
    const files = parseFiles(next);
    commits.push({ id, subject, author, date, ...(!isCutOff && { files }) });
  }
  return commits;
}
