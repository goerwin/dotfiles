/**
 * Adds up the lines changed in a list of files, leaving out files such as
 * tests and lockfiles so the count is closer to the source code changed.
 *
 * Imports nothing, so it runs anywhere (Node, Bun, Electron, a web page) and
 * on any list of files: `./git.ts` reads a repo's changes, and an app can pass
 * its own, such as a pull request's.
 *
 * @module
 */

/** A changed file and its lines. */
export type FileChange = {
  /** From the repo's root, with forward slashes. */
  path: string;
  added: number;
  deleted: number;
};

/** Files and lines, added up. */
export type Total = { files: number; added: number; deleted: number };

/** What {@link countFiles} returns. */
export type DiffCount<File extends FileChange = FileChange> = {
  totals: {
    counted: Total;
    excluded: Total;
    /** Counted and excluded together. */
    all: Total;
  };
  /** The files that count, in the order given. */
  counted: File[];
  /** The files left out, in the order given. */
  excluded: (File & {
    /** The first glob that matches the file. */
    excludedBy: string;
  })[];
  /** All the globs used, even the ones that matched nothing. */
  excludeGlobs: string[];
};

/**
 * The globs {@link countFiles} uses by default: tests, snapshots, mocks,
 * fixtures and lockfiles.
 */
export const DEFAULT_EXCLUDE = [
  '**/{test,tests,__tests__,e2e}/**',
  '**/*.{test,spec}.*',
  '**/{__snapshots__,__mocks__,fixtures}/**',
  '**/*.snap',
  '**/{package-lock.json,npm-shrinkwrap.json,pnpm-lock.yaml}',
  '**/{bun.lock,bun.lockb,*.lock,go.sum,Package.resolved}',
];

/**
 * Turns a glob into a regular expression that matches whole paths, dot folders
 * included.
 *
 * Globs work as in the editor's settings: `**` crosses folders, `*` and `?`
 * don't, and `{a,b}` is either. The rest is literal, so `[id]` matches a
 * folder named `[id]`.
 *
 * @throws {Error} If a `{` is never closed.
 */
export function globToRegExp(glob: string) {
  // Node's own path.matchesGlob skips dot folders and Bun's doesn't, so
  // neither is used.
  let depth = 0;
  const source = glob.replace(
    /\*\*\/|\*\*|[*?{},]|[\\^$.|+()[\]]/g,
    (token) => {
      if (token === '**/') return '(?:.*/)?';
      if (token === '**') return '.*';
      if (token === '*') return '[^/]*';
      if (token === '?') return '[^/]';
      if (token === '{') {
        depth++;
        return '(?:';
      }
      if (token === '}' && depth) {
        depth--;
        return ')';
      }
      if (token === ',') return depth ? '|' : ',';
      return `\\${token}`;
    },
  );
  if (depth) throw new Error(`Unclosed { in glob: ${glob}`);
  return new RegExp(`^${source}$`);
}

/** Adds up the lines of some files. */
const total = (files: FileChange[]): Total => ({
  files: files.length,
  added: files.reduce((sum, file) => sum + file.added, 0),
  deleted: files.reduce((sum, file) => sum + file.deleted, 0),
});

/**
 * Splits files into the ones that count and the ones left out, and adds up
 * their lines.
 *
 * @param changes - The files. Any other fields they have are kept.
 * @param exclude - Globs of the files to leave out, from the repo's root. They
 *   replace {@link DEFAULT_EXCLUDE}; pass `[]` to count every file.
 * @throws {Error} If a glob can't be read. See {@link globToRegExp}.
 *
 * @example
 * ```ts
 * const { files } = await readChanges(folder, compare.uncommitted);
 * const { totals, excluded } = countFiles(files, [...DEFAULT_EXCLUDE, '*.md']);
 * ```
 */
export function countFiles<File extends FileChange>(
  changes: File[],
  exclude: string[] = DEFAULT_EXCLUDE,
): DiffCount<File> {
  const patterns = exclude.map((glob) => ({
    glob,
    regExp: globToRegExp(glob),
  }));
  const counted: File[] = [];
  const excluded: (File & { excludedBy: string })[] = [];
  for (const file of changes) {
    const match = patterns.find(({ regExp }) => regExp.test(file.path));
    if (match) excluded.push({ ...file, excludedBy: match.glob });
    else counted.push(file);
  }
  return {
    totals: {
      counted: total(counted),
      excluded: total(excluded),
      all: total(changes),
    },
    counted,
    excluded,
    excludeGlobs: exclude,
  };
}
