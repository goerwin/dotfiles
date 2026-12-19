# Open the selected space in Grok Build

A Herdr App mod for macOS that opens the focused terminal's current
folder in Grok Build. Requires Grok Build to be installed and the folder to be
available on this Mac.

## Install

1. Copy this directory to `mods/open-grok-build/` inside your Herdr App home:
   `~/.config/herdr-app` by default, or the directory set by `$HERDR_APP_HOME`.
2. In that home's `keys.json`, bind `mod.open:open-grok-build` to a shortcut of
   your choice in the `global` section. Preserve your existing bindings.

You can also invoke it without a key binding:

```sh
herdr-app do mod.open --name open-grok-build
```

## Behavior

Press the shortcut after `cd` to open the folder you switched to. When Herdr
has no current directory for the focused pane, the mod uses the selected
space's starting folder.

The mod loads on demand in a transparent window that preserves terminal
focus and closes after the launch finishes. Failures appear as a notification.

## Validate

Run `herdr-app check` with the installed mod directory as its argument.
This loads and renders the mod without launching Grok Build.
