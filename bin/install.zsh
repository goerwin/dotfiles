#!/bin/zsh
# alfred-title: Install dotfiles
# alfred-subtitle: Pull, then install · Tab → --no-update: install local changes
# alfred-args: --no-update: skip git pull and install the local checkout as is

set -euo pipefail

scriptPath=${0:A}
cd "${scriptPath:h:h}" || exit 1

# Pulls, then reruns the updated installer with --no-update.
case "${1:-}" in
  --no-update) ;;
  "")
    echo "⬇️  Pulling latest dotfiles"
    git pull --ff-only
    exec zsh "$scriptPath" --no-update ;;
  *) print -ru2 -- "Usage: install.zsh [--no-update]"; exit 1 ;;
esac

if ! command -v brew &>/dev/null; then
  brewExecutable="/opt/homebrew/bin/brew"
  [[ "$(/usr/bin/uname -m)" == arm64 ]] || brewExecutable="/usr/local/bin/brew"
  if [[ ! -x "$brewExecutable" ]]; then
    echo "Installing Homebrew..."
    brewInstaller=$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)
    /bin/bash -c "$brewInstaller"
  fi
  eval "$("$brewExecutable" shellenv)"
fi

homeDir=${HOME}

echo "◆ Dotfiles Installer\n"

# zsh-z has no Homebrew formula.
if [[ ! -d "$homeDir/.zsh/zsh-z" ]]; then
  mkdir -p "$homeDir/.zsh"
  git clone https://github.com/agkozak/zsh-z.git "$homeDir/.zsh/zsh-z"
fi

if command -v node &>/dev/null; then
  generatedKarabinerDestination=".config/karabiner/karabiner.json"
  node "src/.config/karabiner/_template.ts" >"src/$generatedKarabinerDestination" || exit 1
  echo "⚙️  $generatedKarabinerDestination generated"

  generatedLocalPwDestination="keyRemapperMac/rules/_localPw.json"
  node "src/keyRemapperMac/rules/_localPw.ts" >"src/$generatedLocalPwDestination" || exit 1
  echo "⚙️  $generatedLocalPwDestination generated"
fi

homeDir=$(cd "$homeDir" && pwd -P)
echo "\n📂 Copying dotfiles → $homeDir"

# Remove keyRemapper folders first so renamed/deleted files don't linger
for folder in keyRemapperMac keyRemapperWin; do
  if [ -d "$homeDir/$folder" ]; then
    rm -rf "$homeDir/$folder"
    echo "  🗑️  removed $folder"
  fi
done

setopt GLOB_DOTS
ignoredItems=("vscode-cursor" ".DS_Store" "AGENTS.md")
capsLockAgentRelativePath="Library/LaunchAgents/local.dotfiles.caps-lock-delay.plist"

recursiveListingFolders=(".local")

installEntry() {
  local entry="$1"
  local destination="$2"
  local file

  rsync -a --exclude='.DS_Store' --exclude='/.agents/skills' \
    --exclude='__pycache__' --exclude='*.pyc' \
    --exclude="/$capsLockAgentRelativePath" "$entry" "$destination/" || return 1
  [[ "${entry:t}" == ".DS_Store" ]] && return 0

  local topLevelFolder="${entry#./src/}"
  topLevelFolder="${topLevelFolder%%/*}"
  if (( ${recursiveListingFolders[(Ie)$topLevelFolder]} == 0 )); then
    print -r -- "  ✅ $destination/${entry:t}"
    return 0
  fi

  for file in "$entry"/**/*(ND^/) "$entry"(N^/); do
    [[ "${file:t}" == ".DS_Store" ]] && continue
    print -r -- "  ✅ $destination/${entry:t}${file#"$entry"}"
  done
}

for entry in ./src/*; do
  entryName=$(basename "$entry")
  case " ${ignoredItems[@]} " in
  *" $entryName "*) echo "  ➖ $entryName" ;;
  *) installEntry "$entry" "$homeDir" || exit 1 ;;
  esac
done

if command -v codex &>/dev/null && command -v python3 &>/dev/null; then
  python3 bin/install-codex-statusline.py "$homeDir/.codex/godaddy-usage-statusline.py"
  print -r -- "  ✅ Codex GoDaddy AI status line"
fi

# Agents have no shared global location, so each links to the repo's AGENTS.md.
# Edits apply right away, without reinstalling.
agentsFile="$PWD/src/AGENTS.md"
for agentInstructions in .claude/CLAUDE.md .codex/AGENTS.md; do
  mkdir -p "$homeDir/${agentInstructions:h}"
  ln -sfn "$agentsFile" "$homeDir/$agentInstructions"
  print -r -- "  🔗 $homeDir/$agentInstructions → $agentsFile"
done

[ -d "./src/vscode-cursor" ] && {
  echo "\n🖥️  Syncing editor settings"
  for editor in Code Cursor; do
    editorDir="$homeDir/Library/Application Support/$editor/User"
    if [ -d "$editorDir" ]; then
      for entry in ./src/vscode-cursor/*; do
        installEntry "$entry" "$editorDir" || exit 1
      done
    fi
  done
}

GOERWIN_SKILLS_HOME="$homeDir" zsh bin/install-skills.zsh --no-update

# Restore spacing: defaults -currentHost delete -globalDomain NSStatusItemSpacing
defaults -currentHost write -globalDomain NSStatusItemSpacing -int 12
defaults write NSGlobalDomain AppleKeyboardUIMode -int 3
# Keeps Xcode's build products out of Spotlight, so Alfred only finds the installed apps.
defaults write com.apple.dt.Xcode IDECustomDerivedDataLocation "$homeDir/Library/Developer/Xcode/DerivedData.noindex"

# hidutil settings reset after restarts.
capsLockHelper="$homeDir/.local/bin/caps-lock-delay-fix"
capsLockAgent="$homeDir/$capsLockAgentRelativePath"
capsLockAgentTemp=$(mktemp)
trap 'rm -f "$capsLockAgentTemp"' EXIT
/usr/bin/plutil -insert ProgramArguments.0 -string "$capsLockHelper" \
  -o "$capsLockAgentTemp" "src/$capsLockAgentRelativePath"
capsLockAgentChanged=0
if ! cmp -s "$capsLockAgentTemp" "$capsLockAgent"; then
  mkdir -p "${capsLockAgent:h}"
  install -m 644 "$capsLockAgentTemp" "$capsLockAgent"
  capsLockAgentChanged=1
fi
rm -f "$capsLockAgentTemp"
trap - EXIT

launchDomain="gui/$UID"
capsLockService="$launchDomain/local.dotfiles.caps-lock-delay"
if launchctl print "$launchDomain" &>/dev/null; then
  if launchctl print "$capsLockService" &>/dev/null; then
    if (( capsLockAgentChanged )); then
      launchctl bootout "$capsLockService"
      launchctl bootstrap "$launchDomain" "$capsLockAgent"
    fi
  else
    launchctl bootstrap "$launchDomain" "$capsLockAgent"
  fi
  "$capsLockHelper"
else
  echo "Caps Lock delay setting will apply at the next graphical login."
fi

echo "\n🎉 Done!"
echo "👉 Run 'source ~/.zshrc' to apply the changes."
