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
import { copyFile, mkdtemp, rm, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
  status: 'added' | 'removed' | 'modified' | 'renamed';
  /** Where a renamed file was. */
  previousPath?: string;
  /** Binary files have no lines, so they count as 0. */
  binary: boolean;
  /** The changed lines, as `git diff` prints them. Only when asked for. */
  patch?: string;
  /**
   * Git's id for the file's new contents, or for the old ones when the new
   * aren't in Git yet or the file was removed. Comes with `patch`.
   */
  blob?: string;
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

/**
 * Runs Git in a folder and returns what it prints.
 *
 * @throws {Error} With Git's own message, such as "fatal: bad revision 'x'".
 */
async function git(
  cwd: string,
  args: string[],
  {
    input = '',
    env = {},
    signal,
  }: { input?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal } = {},
) {
  // While it runs a hook, Git sets variables that point at that hook's repo.
  const { GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, ...rest } = process.env;
  const { GIT_INDEX_FILE, GIT_OBJECT_DIRECTORY, ...own } = rest;
  // Without optional locks, another Git command never fails because of this one.
  const running = run('git', ['--no-optional-locks', ...args], {
    cwd,
    env: { ...own, ...env },
    maxBuffer: Number.POSITIVE_INFINITY,
    signal,
  });
  // Git may exit before reading its input. Its exit code says if it failed.
  running.child.stdin?.on('error', () => {});
  running.child.stdin?.end(input);
  try {
    return (await running).stdout;
  } catch (error) {
    const { stderr } = error as { stderr?: string };
    if (!stderr) throw error;
    // Outside a repo, `git diff` prints its whole help instead.
    const isHelp = stderr.includes('usage: git diff --no-index');
    const message = isHelp ? 'Not a git repository' : stderr.trim();
    throw new Error(message, { cause: error });
  }
}

/** What {@link parseFiles} reads, whatever the user's settings. */
const diffFlags = [
  ...['--raw', '--numstat', '-z', '--find-renames'],
  ...['--no-ext-diff', '--no-textconv', '--no-relative'],
];

/** Adds the patches, as GitHub shows them and whatever the user's settings. */
const patchFlags = [
  ...['--patch', '--no-abbrev', '--diff-algorithm=myers', '--unified=3'],
  ...['--inter-hunk-context=1', '--no-color'],
  ...['--src-prefix=a/', '--dst-prefix=b/'],
];

/** Git's letters for {@link GitFileChange.status}. Any other is `modified`. */
const statuses: Record<string, GitFileChange['status']> = {
  A: 'added',
  D: 'removed',
  R: 'renamed',
};

/**
 * Reads the files in the output of {@link diffFlags}, up to an empty record,
 * which ends the output or, in a log, the commit.
 *
 * First comes each file's status, `:mode mode id id M\0path\0`, then its
 * lines, `added\tdeleted\tpath\0`. Renames have `R100\0old\0new\0` and
 * `added\tdeleted\t\0old\0new\0`, and binary files `-` for both numbers.
 *
 * @param next - Gives the next record. See {@link reader}.
 * @param patches - Each file's patch, in the order of the files' lines.
 */
function parseFiles(next: () => string, patches?: string[]) {
  const raw = new Map<string, { letter: string; blob: string }>();
  const files = new Map<string, GitFileChange>();
  for (let record = next(); record; record = next()) {
    // In a log, a commit's first record comes after a line break.
    const match = /^\n?:.* (\S+) (\S+) ([A-Z])\d*$/.exec(record);
    if (match) {
      const [, before = '', after = '', letter = ''] = match;
      if (letter === 'R') next();
      raw.set(next(), { letter, blob: /^0+$/.test(after) ? before : after });
      continue;
    }
    const [added, deleted, ...name] = record.split('\t');
    const previousPath = name.join('\t') ? undefined : next();
    const path = name.join('\t') || next();
    const { letter = '', blob } = raw.get(path) ?? {};
    // By path, since a file with conflicts can come twice.
    files.set(path, {
      path,
      ...(previousPath && { previousPath }),
      status: statuses[letter] ?? 'modified',
      added: Number(added) || 0,
      deleted: Number(deleted) || 0,
      binary: added === '-',
      ...(patches && { patch: patches.shift() ?? '', blob }),
    });
  }
  return [...files.values()];
}

/** Gives the records of a `-z` output one by one, then empty ones. */
function reader(output: string) {
  const records = output.split('\0').values();
  return () => records.next().value ?? '';
}

/**
 * Reads the net difference between two points of a repo: a line added and then
 * removed between them doesn't count.
 *
 * @param folder - Any folder of the repo. The whole repo is read.
 * @param options - With `patch`, each file has its changed lines too. `signal`
 *   stops Git when it aborts, such as `AbortSignal.timeout(500)`.
 * @returns The files, with their paths from the repo's root.
 * @throws {Error} If the folder is in no repo, the repo doesn't have one of
 *   the commits, `forkFrom` has no commit in common with `to`, or `signal`
 *   aborts.
 *
 * @example
 * ```ts
 * await readChanges(folder, compare.uncommitted);
 * await readChanges(folder, compare.range('v1', 'v2'), { patch: true });
 * ```
 */
export async function readChanges(
  folder: string,
  comparison: Comparison,
  { patch = false, signal }: { patch?: boolean; signal?: AbortSignal } = {},
): Promise<{ files: GitFileChange[] }> {
  const flags = patch ? [...diffFlags, ...patchFlags] : diffFlags;
  const [points, created] = await Promise.all([
    diffPoints(folder, comparison, signal),
    comparison.to === 'worktree' ? newFiles(folder, signal) : [],
  ]);
  const diff = (env?: NodeJS.ProcessEnv) =>
    git(folder, ['diff', ...flags, ...points, '--'], { env, signal });
  const output = await (created.length
    ? withNewFiles(folder, created, diff, signal)
    : diff());
  if (!patch) return { files: parseFiles(reader(output)) };
  // An empty record comes between the files and their patches.
  const end = output.indexOf('\0\0');
  const patches = output
    .slice(end + 2)
    .split(/^(?=diff --git |\* Unmerged path )/m)
    .map((text) => text.replace(/\n$/, ''));
  return { files: parseFiles(reader(output.slice(0, end)), patches) };
}

/** Turns a comparison into the arguments `git diff` takes. */
async function diffPoints(
  folder: string,
  { from, to }: Comparison,
  signal?: AbortSignal,
) {
  const points = ['--end-of-options'];
  if (from === 'staged') return points;
  if (typeof to === 'object')
    return 'forkFrom' in from
      ? [...points, `${from.forkFrom}...${to.commit}`]
      : [...points, from.commit, to.commit];

  if (to === 'staged') points.unshift('--cached');
  if ('forkFrom' in from)
    points.push(await forkPoint(folder, from.forkFrom, signal));
  else if (from.commit !== 'HEAD') points.push(from.commit);
  else {
    // Before the first commit, everything is new.
    const id = await git(folder, ['rev-parse', '--revs-only', 'HEAD'], {
      signal,
    });
    const emptyFolder = ['hash-object', '-t', 'tree', '/dev/null'];
    points.push((id || (await git(folder, emptyFolder, { signal }))).trim());
  }
  return points;
}

/**
 * Finds the commit where the current branch split off from `base`.
 *
 * @throws {Error} If they have no commit in common.
 */
async function forkPoint(folder: string, base: string, signal?: AbortSignal) {
  try {
    const args = ['merge-base', '--end-of-options', base, 'HEAD'];
    return (await git(folder, args, { signal })).trim();
  } catch (error) {
    signal?.throwIfAborted();
    // Git says nothing when there's none.
    if (error instanceof Error && error.cause) throw error;
    throw new Error(`Nothing in common with "${base}" here`);
  }
}

/** Lists the whole repo's new files, unadded and not ignored. */
async function newFiles(folder: string, signal?: AbortSignal) {
  const args = ['ls-files', '--others', '--exclude-standard', '-z', ':/'];
  // A repo inside this one shows as "folder/": its files aren't this repo's.
  return (await git(folder, args, { signal }))
    .split('\0')
    .filter((path) => path && !path.endsWith('/'));
}

/**
 * Runs a `git diff` that includes new files, which Git leaves out until they're
 * added. It adds them to a copy of the index, so the repo's own never changes.
 * A file moved without `git mv` then shows as renamed.
 *
 * @param created - The new files, from {@link newFiles}.
 * @param diff - Runs the diff with these environment variables.
 */
async function withNewFiles(
  folder: string,
  created: string[],
  diff: (env: NodeJS.ProcessEnv) => Promise<string>,
  signal?: AbortSignal,
) {
  const temporary = await mkdtemp(join(tmpdir(), 'diff-count-'));
  try {
    const copy = join(temporary, 'index');
    const args = ['rev-parse', '--git-path', 'index'];
    const index = resolve(
      folder,
      (await git(folder, args, { signal })).replace(/\n$/, ''),
    );
    try {
      // Git rereads files edited in the same second as the index was written,
      // so the copy needs its date. Rounded down, it only rereads more.
      const written = Math.floor((await stat(index)).mtimeMs / 1000);
      await copyFile(index, copy);
      await utimes(copy, written, written);
    } catch (error) {
      // There's no index if nothing was ever added.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const env = { GIT_INDEX_FILE: copy, GIT_LITERAL_PATHSPECS: '1' };
    const fromInput = ['--pathspec-from-file=-', '--pathspec-file-nul'];
    await git(folder, ['add', '--intent-to-add', ...fromInput], {
      input: created.join('\0'),
      env,
      signal,
    });
    return await diff(env);
  } finally {
    await rm(temporary, { recursive: true, force: true });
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
