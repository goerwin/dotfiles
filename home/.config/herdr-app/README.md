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

Herdr's own mods can't be changed, so the buttons need the `main-custom`
layout. `make install` builds it from the installed Herdr's `main` layout
([`generators/herdr-app`](../../../generators/herdr-app/main-custom.ts)). Its
`sheet-tabs-guarded` and `sheet-pane-guarded` mods are Herdr's tab bar and pane
header with `tab.close` and `pane.close` sent to `confirm-close`. Run
`make install` after a Herdr update to pick up its UI changes. If Herdr changes
those mods too much, the install stops instead of building an unguarded copy.

## Tab shortcuts

- **Cmd+,** / **Cmd+.** move the active tab one position left / right.

Both mods share `mods/move-tab-left/main.js` (the right one links to it).
Cmd+, replaces the Settings shortcut; Settings is still in the sidebar and
command palette.

## Page scrolling

**PageUp** / **PageDown** scroll the terminal's history. Full-screen programs
(agents, vim, `less`) have no history, so they get the key and scroll
themselves. Both mods share `mods/scroll-page-up/main.js`.

## Install

Open Herdr App once, then run `make install` from the dotfiles repo with it
open. It copies this folder, builds `main-custom` and switches to it. If Herdr
App was closed, run this afterwards:

```sh
herdr-app do layout.switch --name main-custom
```

For a custom `$HERDR_APP_HOME`, copy this directory's contents there and build
the layout with `node generators/herdr-app/main-custom.ts "$HERDR_APP_HOME" "$HERDR_APP_HOME"`.

In the Agents sidebar, open the sort menu next to **Agents** and choose
**Grouped by space**. Herdr remembers the layout and grouping.

## AI usage

`main-custom` also shows GoCode and Grok Build spend and budget use in the sidebar,
above its footer, one provider per row (for example `GoCode  $366.49:46%`). It runs the
shared [`ai-budget`](../../.local/bin/README.md#ai-budget) script, which also
explains the credentials setup. Providers without credentials are hidden, and the rows
collapse when none are set up.

## Validate

After installation:

```sh
herdr-app check ~/.config/herdr-app/mods/move-tab-left
herdr-app check ~/.config/herdr-app/mods/move-tab-right
herdr-app check ~/.config/herdr-app/mods/scroll-page-up
herdr-app check ~/.config/herdr-app/mods/scroll-page-down
herdr-app check ~/.config/herdr-app/mods/confirm-close
herdr-app check ~/.config/herdr-app/mods/confirm-close-pane
herdr-app check ~/.config/herdr-app/mods/sheet-tabs-guarded
herdr-app check ~/.config/herdr-app/mods/sheet-pane-guarded
herdr-app check ~/.config/herdr-app/mods/ai-budget
herdr-app status
```

The layout generator has tests (they don't touch a real Herdr App):

```sh
node --experimental-vm-modules --test generators/herdr-app/tests/main-custom.test.ts
```
