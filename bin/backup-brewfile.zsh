#!/bin/zsh
# alfred-title: Backup Brewfile
# alfred-subtitle: Rewrite home/.Brewfile from what's installed
# alfred-priority: -10

set -euo pipefail

cd "${0:A:h:h}" || exit 1

print -r -- "◆ Brewfile Backup"

echo "\n🍺 Saving installed packages"
# Keep only the App Store apps chosen for new Macs.
storeApps=''
if [[ -f home/.Brewfile ]]; then
  storeApps=$(sed -n '/^mas /p' home/.Brewfile)
fi
brew bundle dump --file=home/.Brewfile --formula --cask --tap --uv --force
if [[ -n "$storeApps" ]]; then
  print -r -- "$storeApps" >> home/.Brewfile
fi
print -r -- "  ✅ home/.Brewfile"
install -m 644 home/.Brewfile "$HOME/.Brewfile"
print -r -- "  ✅ $HOME/.Brewfile"

echo "\n🎉 Done!"
