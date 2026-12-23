// Shows the lines changed in the current repo's uncommitted changes in the
// status bar, next to the branch, without tests, lockfiles and the like.

import * as vscode from 'vscode';
import {
  countFiles,
  type DiffCount,
} from '../../../home/.local/lib/diff-count/count.ts';
import {
  compare,
  readChanges,
} from '../../../home/.local/lib/diff-count/git.ts';
import type { GitExtension, Repository } from './git-api.ts';
import { groupFiles, hoverMarkdown, minus, plus, splitPath } from './view.ts';

export async function activate(context: vscode.ExtensionContext) {
  const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
  if (!extension) return;
  const git = (await extension.activate()).getAPI(1);

  // One item, so it's one button, and an item has a single color: only the
  // editor's own can be joined. The problems item has priority 50, so this
  // puts it right after.
  const item = vscode.window.createStatusBarItem(
    'count',
    vscode.StatusBarAlignment.Left,
    49.9,
  );
  item.name = 'Diff Count';
  item.command = 'diffCount.showFiles';
  context.subscriptions.push(item);

  let shown: { repo: Repository; count: DiffCount } | undefined;

  // The open file's repo, or else the last one shown, or the first.
  function currentRepo() {
    const uri = vscode.window.activeTextEditor?.document.uri;
    return (
      (uri?.scheme === 'file' && git.getRepository(uri)) ||
      git.repositories.find((repo) => repo === shown?.repo) ||
      git.repositories[0]
    );
  }

  function hide() {
    shown = undefined;
    item.hide();
  }

  async function update() {
    const repo = currentRepo();
    if (!repo) return hide();
    try {
      const { files } = await readChanges(
        repo.rootUri.fsPath,
        compare.uncommitted,
      );
      const exclude = vscode.workspace
        .getConfiguration('diffCount', repo.rootUri)
        .get<string[]>('exclude');
      const count = countFiles(files, exclude);
      if (!count.totals.all.files) return hide();
      shown = { repo, count };
      item.text = `${plus(count.totals.counted)} ${minus(count.totals.counted)}`;
      const hover = new vscode.MarkdownString(hoverMarkdown(count));
      hover.supportHtml = true;
      hover.isTrusted = { enabledCommands: ['diffCount.editExclude'] };
      item.tooltip = hover;
      item.show();
    } catch (error) {
      // Such as a glob it can't read.
      hide();
      item.text = '$(warning) Diff Count';
      item.tooltip = error instanceof Error ? error.message : String(error);
      item.show();
    }
  }

  // Events come in bursts, so it waits for a pause, and counts once at a time.
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let again = false;
  async function run() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    do {
      again = false;
      await update();
    } while (again);
    running = false;
  }
  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(run, 150);
  }

  const watched = new Map<Repository, vscode.Disposable>();
  function watch(repo: Repository) {
    if (!watched.has(repo)) watched.set(repo, repo.state.onDidChange(refresh));
    refresh();
  }

  // The Git extension can be late to notice changes made outside the editor,
  // mostly while its window isn't focused, so an agent's or a terminal's are
  // watched here. This also reports .git's files, for staging and commits.
  const files = vscode.workspace.createFileSystemWatcher('**');

  async function showFiles() {
    if (!shown) {
      vscode.window.showInformationMessage('No uncommitted changes to count.');
      return;
    }
    const { repo, count } = shown;
    const { counted, excluded } = groupFiles(count);
    type Item = vscode.QuickPickItem & { path?: string };
    const section = (label: string, files: DiffCount['counted']): Item[] =>
      files.length
        ? [
            { label, kind: vscode.QuickPickItemKind.Separator },
            ...files.map((file) => {
              const { name, folder } = splitPath(file.path);
              const description = `${plus(file)} ${minus(file)}  ${folder}`;
              return { label: name, description, path: file.path };
            }),
          ]
        : [];
    const picked = await vscode.window.showQuickPick(
      [
        ...section(`counted (${counted.length})`, counted),
        ...section(`left out (${excluded.length})`, excluded),
      ],
      {
        matchOnDescription: true,
        placeHolder: `${count.totals.counted.added} added, ${count.totals.counted.deleted} deleted. Type to find a file`,
      },
    );
    if (!picked?.path) return;
    const uri = vscode.Uri.joinPath(repo.rootUri, picked.path);
    await vscode.commands.executeCommand('git.openChange', uri);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('diffCount.showFiles', showFiles),
    vscode.commands.registerCommand('diffCount.editExclude', () =>
      vscode.commands.executeCommand(
        'workbench.action.openSettings',
        'diffCount.exclude',
      ),
    ),
    files,
    files.onDidChange(refresh),
    files.onDidCreate(refresh),
    files.onDidDelete(refresh),
    git.onDidChangeState(refresh),
    git.onDidOpenRepository(watch),
    git.onDidCloseRepository((repo) => {
      watched.get(repo)?.dispose();
      watched.delete(repo);
      refresh();
    }),
    vscode.window.onDidChangeActiveTextEditor(refresh),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('diffCount')) refresh();
    }),
    {
      dispose() {
        clearTimeout(timer);
        for (const listener of watched.values()) listener.dispose();
      },
    },
  );
  for (const repo of git.repositories) watch(repo);

  // For tests and other extensions.
  return { current: () => shown?.count };
}
