#!/bin/zsh
# alfred-title: Verify Herdr
# alfred-subtitle: Check the installed Herdr App mods and look for errors in the open app

# Checks the installed Herdr App mods: the repo's and the generated *-guarded
# ones. Then looks for errors in the open app. Takes a few seconds per mod.

set -uo pipefail

cd "${0:A:h:h}" || exit 1

modsDir="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods"
failed=0

print -r -- "◆ Herdr Verifier"

if ! command -v herdr-app &>/dev/null; then
  print -r -- "  ❌ Herdr App isn't installed"
  exit 1
fi

echo "\n🧩 Checking mods in $modsDir"
mods=(home/.config/herdr-app/mods/*(/N:t) "$modsDir"/*-guarded(/N:t))
for mod in $mods; do
  if output=$(herdr-app check "$modsDir/$mod" 2>&1); then
    print -r -- "  ✅ $mod"
  else
    print -r -- "  ❌ $mod"
    print -r -- "$output"
    failed=1
  fi
done

echo "\n🖥️  Checking the open app"
if ! appStatus=$(herdr-app status 2>/dev/null); then
  print -r -- "  ⚠️  Herdr App isn't open: skipped"
elif errors=$(plutil -extract errors json -o - - <<<"$appStatus") && [[ "$errors" == "[]" ]]; then
  print -r -- "  ✅ No errors"
else
  print -r -- "  ❌ herdr-app status reports errors:"
  print -r -- "${errors:-$appStatus}"
  failed=1
fi

exit $failed
