#!/bin/zsh
# alfred-title: Install Homebrew packages
# alfred-subtitle: Install Brewfile packages · upgrades everything · asks before removing unlisted ones

set -euo pipefail

cd "${0:A:h:h}" || exit 1

print -r -- "◆ Homebrew Installer"

echo "\n🍺 Installing Brewfile packages"
brew bundle install --file=home/.Brewfile --upgrade
install -m 644 home/.Brewfile "$HOME/.Brewfile"
print -r -- "  ✅ $HOME/.Brewfile"

# brew bundle only upgrades listed packages, not their dependencies.
echo "\n⬆️  Upgrading everything else"
HOMEBREW_NO_ASK=1 brew upgrade

echo "\n🧹 Checking for unlisted packages"
cleanup=(brew bundle cleanup --file=home/.Brewfile --formula --cask --tap --uv)

# Without a terminal or --force, brew only lists what it would remove, and
# exits with 1 if there are unlisted packages. We ask here because brew also
# asks when there are only old downloads to clean.
if unlisted=$("${cleanup[@]}" </dev/null); then
  print -r -- "  ✅ None"
elif [[ "$unlisted" != *"Would un"* ]]; then
  print -r -- "$unlisted"
  print -r -- "  ❌ Couldn't check for unlisted packages"
  exit 1
else
  print -r -- "${unlisted%$'\n'Run \`brew bundle cleanup*}"
  if [[ -t 0 ]] && read -q "?Remove them? [y/N] "; then
    echo
    "${cleanup[@]}" --force
  else
    echo "\n  Kept. Run make backup-brewfile to add them to the Brewfile."
  fi
fi

echo "\n🎉 Done!"
