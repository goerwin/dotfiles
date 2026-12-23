// Adds up the lines changed in a list of files, leaving out files such as
// tests and lockfiles so the count is closer to the source code changed.
//
// Imports nothing, so it runs anywhere (Node, Bun, Electron, a web page) and
// on any list of files: ./git.ts reads a repo's uncommitted changes, and an
// app can pass its own, such as a pull request's.

export type FileChange = { path: string; added: number; deleted: number };
export type Total = { files: number; added: number; deleted: number };
export type DiffCount<File extends FileChange = FileChange> = {
  totals: { counted: Total; excluded: Total; all: Total };
  // Both in the order given, with any other fields the files had.
  counted: File[];
  // With the glob that left each one out: the first that matches.
  excluded: (File & { excludedBy: string })[];
  // All the globs used.
  excludeGlobs: string[];
};

export const defaultExclude = [
  '**/{test,tests,__tests__,e2e}/**',
  '**/*.{test,spec}.*',
  '**/{__snapshots__,__mocks__,fixtures}/**',
  '**/*.snap',
  '**/{package-lock.json,npm-shrinkwrap.json,pnpm-lock.yaml}',
  '**/{bun.lock,bun.lockb,*.lock,go.sum,Package.resolved}',
];

// A glob as in the editor's settings: ** crosses folders, * and ? don't, and
// {a,b} is either. The rest is literal, so [id] matches a folder named [id].
// Node's own path.matchesGlob skips dot folders and Bun's doesn't, so neither
// is used.
export function globToRegExp(glob: string) {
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

const total = (files: FileChange[]): Total => ({
  files: files.length,
  added: files.reduce((sum, file) => sum + file.added, 0),
  deleted: files.reduce((sum, file) => sum + file.deleted, 0),
});

// Paths are from the repo's root, with forward slashes. Throws on a glob it
// can't read.
export function countFiles<File extends FileChange>(
  changes: File[],
  exclude: string[] = defaultExclude,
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
