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

homeDir=$(cd "$HOME" && pwd -P)
manifestDir="$homeDir/.local/state/dotfiles"

echo "◆ Dotfiles Installer"

# The section starts here so clone and generator output lands under it.
echo "\n📂 Copying dotfiles → $homeDir"

# zsh-z has no Homebrew formula.
if [[ ! -d "$homeDir/.zsh/zsh-z" ]]; then
  mkdir -p "$homeDir/.zsh"
  git clone https://github.com/agkozak/zsh-z.git "$homeDir/.zsh/zsh-z"
fi

# Copies the files of a repo folder into a staging folder, leaving out what
# git ignores and the notes and tests kept next to the configs.
stage_files() {
  local source=$1 stage=$2 file
  rm -rf "$stage"
  mkdir -p "$stage"
  git -C "$source" ls-files --cached --others --exclude-standard \
    | grep -vE '(^|/)(README\.md|\.gitignore|tests/.*)$' \
    | while IFS= read -r file; do
        if [[ -e "$source/$file" || -L "$source/$file" ]]; then print -r -- "$file"; fi
      done \
    | rsync -a --files-from=- "$source/" "$stage/"
}

# Copies a staged folder into destination. Files the previous sync with the
# same manifest copied but the folder no longer has are removed.
sync_files() {
  local source=$1 destination=$2 manifest=$3 file entry folder
  local -a files previous
  files=("${(@f)$(cd "$source" && find . -type f -o -type l | sed 's#^\./##' | sort)}")
  [[ -f "$manifest" ]] && previous=("${(@f)$(<"$manifest")}")

  rsync -a "$source/" "$destination/" || return 1
  for entry in "$source"/*(DN); do
    print -r -- "  ✅ $destination/${entry:t}"
  done

  for file in ${previous:|files}; do
    [[ -n "$file" && ( -e "$destination/$file" || -L "$destination/$file" ) ]] || continue
    rm -f "$destination/$file"
    print -r -- "  🗑️  $destination/$file"
    folder="$destination/${file:h}"
    while [[ "$folder" != "$destination" ]] && rmdir "$folder" 2>/dev/null; do
      folder=${folder:h}
    done
  done

  mkdir -p "${manifest:h}"
  print -rl -- "${files[@]}" >"$manifest"
}

stage_files home build/home
mkdir -p build/home/.config/karabiner
node --env-file-if-exists=.env generators/karabiner/_template.ts \
  >build/home/.config/karabiner/karabiner.json
node --env-file-if-exists=.env generators/key-remapper/_localPw.ts \
  >build/home/keyRemapperMac/rules/_localPw.json
npm_config_registry=https://registry.npmjs.org npx -y esbuild@0.28.2 \
  generators/hammerspoon/init.ts --bundle --format=iife --target=es2022 \
  --log-level=warning --outfile=build/home/.config/Hammerspoon2/init.js || exit 1
# Built from the installed Herdr App, so its updates reach the custom layout.
node generators/herdr-app/main-custom.mjs "$homeDir/.config/herdr-app" \
  build/home/.config/herdr-app

sync_files build/home "$homeDir" "$manifestDir/home.txt" || exit 1

if command -v codex &>/dev/null && command -v python3 &>/dev/null; then
  python3 bin/install-codex-config.py agents/codex-config.toml \
    "$homeDir/.codex/ai-usage-statusline.py"
  print -r -- "  ✅ Codex settings"
fi

# Repo keys win; keys Claude Code saved itself are kept. A leading ~ in
# additionalDirectories is expanded, since Claude Code doesn't document it.
claudeSettings="$homeDir/.claude/settings.json"
claudeSettingsTemp=$(mktemp)
claudeSettingsRepo=$(jq --arg home "$homeDir" \
  '.permissions.additionalDirectories |= map(sub("^~"; $home))' \
  agents/claude-settings.json)
if [[ -f "$claudeSettings" ]]; then
  jq -s '.[0] * .[1]' "$claudeSettings" <(print -r -- "$claudeSettingsRepo") >"$claudeSettingsTemp"
else
  print -r -- "$claudeSettingsRepo" >"$claudeSettingsTemp"
fi
install -m 644 "$claudeSettingsTemp" "$claudeSettings"
rm -f "$claudeSettingsTemp"
print -r -- "  ✅ Claude Code settings"

if command -v hs2 &>/dev/null && pgrep -xq 'Hammerspoon 2'; then
  # Reloading tears down the connection hs2 waits on, so it runs just after the reply.
  if echo 'hs.timer.doAfter(0.2, hs.reload)' | hs2 --no-prompt &>/dev/null; then
    print -r -- "  ✅ Hammerspoon 2 reloaded"
  else
    print -r -- "  ⚠️  Couldn't reach Hammerspoon 2. Reload it from its menu bar icon"
  fi
fi

if command -v herdr-app &>/dev/null; then
  if herdr-app do layout.switch --name main-custom &>/dev/null; then
    print -r -- "  ✅ Herdr App layout: main-custom"
  else
    print -r -- "  ⚠️  Herdr App isn't open. Open it, then run: herdr-app do layout.switch --name main-custom"
  fi
fi

echo "\n🖥️  Syncing editor settings"
stage_files editors build/editors
for editor in Code Cursor; do
  editorDir="$homeDir/Library/Application Support/$editor/User"
  [[ -d "$editorDir" ]] || continue
  sync_files build/editors "$editorDir" "$manifestDir/${(L)editor}.txt" || exit 1
done

DOTFILES_NESTED=1 GOERWIN_SKILLS_HOME="$homeDir" zsh bin/install-skills.zsh --no-update

echo "\n⚙️  Applying macOS settings"
# Restore spacing: defaults -currentHost delete -globalDomain NSStatusItemSpacing
defaults -currentHost write -globalDomain NSStatusItemSpacing -int 12
# Turns on keyboard navigation, so Tab moves focus to every control, buttons included.
defaults write NSGlobalDomain AppleKeyboardUIMode -int 3
# Keeps Xcode's build products out of Spotlight, so Alfred only finds the installed apps.
defaults write com.apple.dt.Xcode IDECustomDerivedDataLocation "$homeDir/Library/Developer/Xcode/DerivedData.noindex"
print -r -- "  ✅ Menu bar spacing, keyboard navigation, Xcode DerivedData"

# hidutil settings reset after restarts.
capsLockHelper="$homeDir/.local/bin/caps-lock-delay-fix"
capsLockAgent="$homeDir/Library/LaunchAgents/local.dotfiles.caps-lock-delay.plist"
capsLockAgentTemp=$(mktemp)
trap 'rm -f "$capsLockAgentTemp"' EXIT
/usr/bin/plutil -insert ProgramArguments.0 -string "$capsLockHelper" \
  -o "$capsLockAgentTemp" launchd/local.dotfiles.caps-lock-delay.plist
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
  "$capsLockHelper" >/dev/null
  print -r -- "  ✅ Caps Lock delay fix"
else
  print -r -- "  ⚠️  Caps Lock delay fix will apply at the next graphical login"
fi

echo "\n🎉 Done!"
echo "👉 Run 'source ~/.zshrc' to apply the changes."
