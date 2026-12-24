#!/bin/zsh
# alfred-title: Backup Brewfile
# alfred-subtitle: Rewrite home/.Brewfile from what's installed
# alfred-priority: -10

set -euo pipefail

cd "${0:A:h:h}" || exit 1

print -r -- "◆ Brewfile Backup"

echo "\n🍺 Saving installed packages"
brew bundle dump --file=home/.Brewfile --formula --cask --tap --uv --force
print -r -- "  ✅ home/.Brewfile"
install -m 644 home/.Brewfile "$HOME/.Brewfile"
print -r -- "  ✅ $HOME/.Brewfile"

echo "\n🎉 Done!"
