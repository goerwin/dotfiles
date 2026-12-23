/**
 * Reads the files that differ between two points of a Git repo: commits, the
 * staged files (the index) or the files on disk (the worktree). `./count.ts`
 * adds them up.
 *
 * @module
 */

import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { FileChange } from './count.ts';

/** A commit, by any name Git knows: a branch, a tag, `HEAD~2`, an id. */
export type Commit = { commit: string };

/** The commit before another one. */
export type ParentOf = {
  /**
   * Any commit name. A merge uses its first parent, and a repo's first commit
   * is compared with nothing.
   */
  parentOf: string;
};

/** Where `to` split off from a branch. Pull requests are counted like this. */
export type ForkFrom = {
  /**
   * The branch. What it gained since the split doesn't show as removed. When
   * `to` is the staged files or the worktree, it's where HEAD split off.
   */
  forkFrom: string;
};

/** Where a comparison starts. */
export type From = Commit | ParentOf | ForkFrom;

/** Where a comparison ends. Only the worktree includes new, unadded files. */
export type To = Commit | 'staged' | 'worktree';

/** The two points to compare. {@link compare} has the usual ones. */
export type Comparison =
  | { from: From; to: To }
  | { from: 'staged'; to: 'worktree' };

const uncommitted: Comparison = { from: { commit: 'HEAD' }, to: 'worktree' };
const staged: Comparison = { from: { commit: 'HEAD' }, to: 'staged' };
const unstaged: Comparison = { from: 'staged', to: 'worktree' };

/** The usual comparisons, by name. */
export const compare = {
  /** Everything since the last commit: staged, unstaged and new files. */
  uncommitted,
  /** Only what's staged. */
  staged,
  /** Only what isn't staged, new files included. */
  unstaged,
  /** What one commit changed. */
  commit: (commit: string): Comparison => ({
    from: { parentOf: commit },
    to: { commit },
  }),
  /**
   * The net difference between two commits. Leaves out the changes of `from`
   * itself, as Git does; to include them, start from its {@link ParentOf}.
   */
  range: (from: string, to: string): Comparison => ({
    from: { commit: from },
    to: { commit: to },
  }),
  /**
   * A branch's own changes since it split off from `base`. By default the
   * current branch's, uncommitted changes included.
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
};

/** A changed file, as Git reports it. */
export type GitFileChange = FileChange & {
  status: 'added' | 'deleted' | 'modified' | 'renamed';
  /** Where a renamed file was. */
  previousPath?: string;
  /** Binary files have no lines, so they count as 0. */
  binary: boolean;
};

/** What {@link readChanges} returns. */
export type Changes = {
  /** The repo's folder, which the files' paths start from. */
  root: string;
  /**
   * The id of the commit it starts from, or Git's empty tree when there's
   * nothing before. Not set when it starts from the staged files.
   */
  from?: string;
  /** The id of the commit it ends in, if it ends in one. */
  to?: string;
  files: GitFileChange[];
};

const statuses: Record<string, GitFileChange['status']> = {
  A: 'added',
  D: 'deleted',
  R: 'renamed',
};

/**
 * Reads the output of `git diff --raw --numstat -z`.
 *
 * First comes each file's status, `:mode mode id id M\0path\0`, then its
 * lines, `added\tdeleted\tpath\0`. Renames have `R100\0old\0new\0` and
 * `added\tdeleted\t\0old\0new\0`, and binary files `-` for both numbers.
 */
export function parseDiff(output: string): GitFileChange[] {
  const parts = output.split('\0');
  const next = () => parts.shift() ?? '';
  const status = new Map<string, GitFileChange['status']>();
  const files = new Map<string, GitFileChange>();
  while (parts.length) {
    const record = next();
    if (record.startsWith(':')) {
      const letter = /([A-Z])\d*$/.exec(record)?.[1] ?? '';
      if (letter === 'R') next();
      status.set(next(), statuses[letter] ?? 'modified');
      continue;
    }
    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(record);
    if (!match) continue;
    const [, added, deleted, name] = match;
    const previousPath = name ? undefined : next();
    const path = name || next();
    const binary = added === '-';
    // By path, since a file with conflicts can come twice.
    files.set(path, {
      path,
      ...(previousPath && { previousPath }),
      status: status.get(path) ?? 'modified',
      added: binary ? 0 : Number(added),
      deleted: binary ? 0 : Number(deleted),
      binary,
    });
  }
  return [...files.values()];
}

const run = promisify(execFile);

// Without optional locks, so reading in the background never makes another
// git command fail.
async function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv) {
  const { stdout } = await run('git', ['--no-optional-locks', ...args], {
    cwd,
    env: { ...process.env, ...env },
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}
const line = async (cwd: string, args: string[]) =>
  (await git(cwd, args)).replace(/\r?\n$/, '');

const emptyTree = (root: string) =>
  line(root, ['hash-object', '-t', 'tree', '/dev/null']);

async function commitId(root: string, name: string) {
  const args = ['rev-parse', '--verify', '--quiet', '--end-of-options'];
  try {
    return await line(root, [...args, `${name}^{commit}`]);
  } catch {
    throw new Error(`Git has no commit "${name}" here`);
  }
}

// Whether the branch has no commits yet.
const isUnborn = (root: string) =>
  commitId(root, 'HEAD').then(
    () => false,
    () => true,
  );

async function resolveFrom(root: string, from: From, to: string | undefined) {
  if ('commit' in from) {
    if (from.commit === 'HEAD' && (await isUnborn(root))) {
      return emptyTree(root);
    }
    return commitId(root, from.commit);
  }
  if ('parentOf' in from) {
    // From the commit itself, since in a shallow clone Git says that the
    // oldest one has no parent, and all of its files would count as new.
    const id = await commitId(root, from.parentOf);
    const [header = ''] = (await git(root, ['cat-file', 'commit', id])).split(
      '\n\n',
      1,
    );
    const parent = /^parent (\S+)$/m.exec(header)?.[1];
    return parent ? commitId(root, parent) : emptyTree(root);
  }
  const base = await commitId(root, from.forkFrom);
  const tip = to ?? (await commitId(root, 'HEAD'));
  try {
    return await line(root, ['merge-base', base, tip]);
  } catch {
    throw new Error(`Nothing in common with "${from.forkFrom}" here`);
  }
}

const diff = (root: string, points: string[], env?: NodeJS.ProcessEnv) =>
  git(
    root,
    [
      'diff',
      '--raw',
      '--numstat',
      '-z',
      '--find-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--no-relative',
      ...points,
      '--',
    ],
    env,
  );

// `git diff` leaves out new files until they're added. This adds them to a
// copy of the index, so the repo's own index stays as it is, and a file moved
// without `git mv` counts only its edits.
async function diffWorktree(root: string, points: string[]) {
  const others = ['ls-files', '--others', '--exclude-standard', '-z'];
  // A repo inside this one shows as "folder/": its files aren't this repo's.
  const created = (await git(root, others))
    .split('\0')
    .filter((path) => path && !path.endsWith('/'));
  if (!created.length) return diff(root, points);

  const folder = await mkdtemp(join(tmpdir(), 'diff-count-'));
  try {
    const index = join(folder, 'index');
    const args = ['rev-parse', '--git-path', 'index'];
    await copyFile(resolve(root, await line(root, args)), index).catch(
      (error) => {
        if (error.code !== 'ENOENT') throw error; // Nothing was ever added.
      },
    );
    const env = { GIT_INDEX_FILE: index, GIT_LITERAL_PATHSPECS: '1' };
    // In batches, since a command's length is limited.
    for (let i = 0; i < created.length; i += 500) {
      const batch = created.slice(i, i + 500);
      await git(root, ['add', '--intent-to-add', '--', ...batch], env);
    }
    return await diff(root, points, env);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * Reads the files that differ between two points of a repo.
 *
 * It's always the net difference: a line added and then removed between the
 * two points doesn't count. Never fetches, so `origin/main` is as last fetched,
 * and never changes the repo or its index.
 *
 * @param folder - Any folder of the repo. The whole repo is read.
 * @throws {Error} If the folder is in no repo, the repo doesn't have one of
 *   the commits, or `forkFrom` has no commit in common with `to`.
 *
 * @example
 * ```ts
 * await readChanges(folder, compare.uncommitted);
 * await readChanges(folder, { from: { commit: 'v1' }, to: { commit: 'v2' } });
 * ```
 */
export async function readChanges(
  folder: string,
  { from, to }: Comparison,
): Promise<Changes> {
  const root = await line(folder, ['rev-parse', '--show-toplevel']);
  const toId =
    typeof to === 'object' ? await commitId(root, to.commit) : undefined;
  const fromId =
    from === 'staged' ? undefined : await resolveFrom(root, from, toId);
  const start = fromId ? [fromId] : [];
  let output: string;
  if (toId) output = await diff(root, [...start, toId]);
  else if (to === 'staged') output = await diff(root, ['--cached', ...start]);
  else output = await diffWorktree(root, start);
  return {
    root,
    ...(fromId && { from: fromId }),
    ...(toId && { to: toId }),
    files: parseDiff(output),
  };
}
