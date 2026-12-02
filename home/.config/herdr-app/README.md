# Herdr app

Personal Herdr App shortcuts and mods.

<!-- TODO: Revisit these workarounds as upstream improves tab reordering and mod extensibility.
- Tab drag feedback: https://github.com/herdrdev/herdr-app/issues/382
- Cloned-mod maintenance: https://github.com/herdrdev/herdr-app/issues/289
- Native tab-bar extension support: https://github.com/herdrdev/herdr-app/pull/247
- Native close confirmation: https://github.com/herdrdev/herdr-app/issues/35
-->

## Close confirmation

Cmd+W (tab), Cmd+Shift+W (pane), and the tab and pane "x" buttons ask before
closing running work. See [`confirm-close`](mods/confirm-close/README.md).

The buttons need the `main-guarded` layout, a copy of Herdr's `main` that uses
`tabs-guarded` and `pane-guarded`. Those are copies of Herdr's `tabs` and
`pane` mods with one change: their close button opens `confirm-close`. Herdr
doesn't update copies, so compare them with new Herdr versions now and then.

## Tab shortcuts

- **Cmd+,** / **Cmd+.** move the active tab one position left / right.

Both mods share `mods/move-tab-left/main.js` (the right one links to it).
Cmd+, replaces the Settings shortcut; Settings is still in the sidebar and
command palette.

## Install

From the dotfiles repo, run `make install`. For a custom `$HERDR_APP_HOME`,
copy this directory's contents there instead. Then pick the layout:

```sh
herdr-app do layout.switch --name main-guarded
```

In the Agents sidebar, open the sort menu next to **Agents** and choose
**Grouped by space**. Herdr remembers the layout and grouping.

## GoDaddy AI usage

The `main-godaddy-ai` layout shows one status bar mod with the current spend and
the rounded percentage of the budget used for GoCode and Cursor, for example
`GoCode $366.49:46% • Cursor $201:40%`. It runs the shared
[`godaddy-ai-budget`](../../.local/bin/README.md#godaddy-ai-budget) script, which also
explains the credentials setup. After installing the dotfiles, select the
layout to show the usage bar:

```sh
herdr-app do layout.switch --name main-godaddy-ai
```

## Validate

After installation:

```sh
herdr-app check ~/.config/herdr-app/mods/move-tab-left
herdr-app check ~/.config/herdr-app/mods/move-tab-right
herdr-app check ~/.config/herdr-app/mods/confirm-close
herdr-app check ~/.config/herdr-app/mods/confirm-close-pane
herdr-app check ~/.config/herdr-app/mods/tabs-guarded
herdr-app check ~/.config/herdr-app/mods/pane-guarded
herdr-app check ~/.config/herdr-app/mods/godaddy-ai
herdr-app status
```
