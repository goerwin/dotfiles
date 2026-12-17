#!/bin/zsh
# alfred-title: Install Homebrew packages
# alfred-subtitle: Install or upgrade Brewfile packages · keeps unlisted ones

set -euo pipefail

cd "${0:A:h:h}" || exit 1

case "${1:-}" in
  "" | --cleanup) ;;
  *) print -ru2 -- "Usage: install-brew.zsh [--cleanup]"; exit 1 ;;
esac

print -r -- "◆ Homebrew Installer"

echo "\n🍺 Installing Brewfile packages"
brew bundle install --file=home/.Brewfile --upgrade
install -m 644 home/.Brewfile "$HOME/.Brewfile"
print -r -- "  ✅ $HOME/.Brewfile"

if [[ "${1:-}" == --cleanup ]]; then
  echo "\n🧹 Removing unlisted packages"
  brew bundle cleanup --file=home/.Brewfile --formula --cask --tap --uv --force
fi

echo "\n🎉 Done!"
