#!/bin/zsh
# Makes main-custom Herdr App's layout, whether the app is open or closed.
# Usage: switch-herdr-layout.zsh <herdr home>

set -euo pipefail

[[ -f "$1/layouts/main-custom.json" ]] || exit 0

if ! herdr-app do layout.switch --name main-custom &>/dev/null; then
  # Only an open window takes commands. Herdr starts on the layout saved here.
  saved="$1/shared.json"
  if [[ -s "$saved" ]]; then
    plutil -replace layout -string main-custom "$saved"
  else
    print -r -- '{"layout":"main-custom"}' >"$saved"
  fi
fi
print -r -- "  ✅ Herdr App layout: main-custom"
