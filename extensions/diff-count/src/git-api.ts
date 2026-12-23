// The part of the built-in Git extension's API (version 1) that this uses.
import type { Event, Uri } from 'vscode';

export type Repository = {
  rootUri: Uri;
  // state.onDidChange fires each time the editor refreshes the Git status.
  state: { onDidChange: Event<void> };
};
export type GitApi = {
  repositories: Repository[];
  onDidChangeState: Event<string>;
  onDidOpenRepository: Event<Repository>;
  onDidCloseRepository: Event<Repository>;
  getRepository(uri: Uri): Repository | null;
};
export type GitExtension = { getAPI(version: 1): GitApi };
