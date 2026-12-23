// What the extension shows, as plain data, so it's tested without the editor.

import type {
  DiffCount,
  FileChange,
  Total,
} from '../../../home/.local/lib/diff-count/count.ts';

export const plus = (total: { added: number }) => `+${total.added}`;
export const minus = (total: { deleted: number }) => `−${total.deleted}`;

const size = (file: FileChange) => file.added + file.deleted;
const biggestFirst = <File extends FileChange>(files: File[]) =>
  files.toSorted((a, b) => size(b) - size(a) || (a.path < b.path ? -1 : 1));

export function splitPath(path: string) {
  const slash = path.lastIndexOf('/');
  return {
    name: path.slice(slash + 1),
    folder: path.slice(0, Math.max(slash, 0)),
  };
}

// Counted files, then the ones left out, each with the biggest changes first.
export function groupFiles<File extends FileChange>(count: DiffCount<File>) {
  return {
    counted: biggestFirst(count.counted),
    excluded: biggestFirst(count.excluded),
  };
}

// Shows a file name as is: it could hold Markdown or HTML.
const asIs = (text: string) =>
  text.replace(/[^\p{L}\p{N} ]/gu, (char) => `&#${char.codePointAt(0)};`);

const color = (name: string, text: string) =>
  `<span style="color:var(--vscode-gitDecoration-${name}ResourceForeground);">${text}</span>`;
const row = (
  label: string,
  change: { added: number; deleted: number },
  end = '',
) =>
  `| ${label} | ${color('added', plus(change))} | ${color('deleted', minus(change))} | ${end} |`;

export function hoverMarkdown(count: DiffCount) {
  const { totals } = count;
  const files = ({ files }: Total) => `${files} file${files === 1 ? '' : 's'}`;
  const biggest = groupFiles(count).counted.slice(0, 3);
  const table = ['| | | | |', '|:--|--:|--:|--:|'];
  return [
    ...table,
    row('Counted', totals.counted, files(totals.counted)),
    row('Left out', totals.excluded, files(totals.excluded)),
    row('All', totals.all, files(totals.all)),
    '',
    ...(biggest.length
      ? [
          '---',
          '',
          'Biggest changes',
          '',
          ...table,
          ...biggest.map((file) => row(asIs(splitPath(file.path).name), file)),
          '',
        ]
      : []),
    '---',
    '',
    "[Edit what's left out](command:diffCount.editExclude)",
  ].join('\n');
}
