#!/bin/zsh
# alfred-title: Save Homebrew packages in .Brewfile
# alfred-subtitle: Rewrite home/.Brewfile from what's installed

set -euo pipefail

cd "${0:A:h:h}" || exit 1

brew bundle dump --file=home/.Brewfile --formula --cask --tap --uv --force
install -m 644 home/.Brewfile "$HOME/.Brewfile"
