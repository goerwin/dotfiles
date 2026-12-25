#!/bin/zsh
# alfred-title: Install dotfiles
# alfred-subtitle: Pull, then install dotfiles, editor settings and agent skills
# alfred-priority: 10

set -euo pipefail

scriptPath=${0:A}
cd "${scriptPath:h:h}" || exit 1

# Pulls, then reruns the updated installer, which skips this.
if [[ -z "${DOTFILES_PULLED:-}" ]]; then
  echo "◆ Dotfiles Installer"
  echo "\n⬇️  Pulling latest dotfiles"
  git pull --ff-only
  DOTFILES_PULLED=1 exec zsh "$scriptPath"
fi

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
baselineDir="$manifestDir/baselines"
nodePath="$homeDir/.local/share/fnm/aliases/default/bin/node"

if [[ ! -x "$nodePath" ]]; then
  print -ru2 -- "fnm's default Node isn't at $nodePath."
  print -ru2 -- "Install fnm and Node, then run: fnm default <version>"
  exit 1
fi

# Files of home/ and editors/ merged into the installed copy instead of
# replacing it. Values changed on this machine since the last install are kept;
# the rest follow the repo (lib/merge-config.ts). The agent settings have to
# stay: the repo has only some of their keys, and the apps keep the rest
# (login, model, caches) in the same file.
mergedConfigs=(
  home/.claude/settings.json
  home/.codex/config.toml
  home/.cursor/cli-config.json
  home/.config/chatter/config.json
  home/.config/flyder/config.json
  home/.config/herdr-app/settings.json
  home/.t3/userdata/client-settings.json
  home/.t3/userdata/keybindings.json
  home/.t3/userdata/settings.json
  editors/settings.json
  editors/keybindings.json
)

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

# Fills in the placeholders of every staged file that has them: {{HOME}}
# becomes the home folder, for apps that don't expand ~, and {{NODE}} the
# Node to run scripts with.
fill_placeholders() {
  local stage=$1 file
  grep -rlIE '\{\{(HOME|NODE)\}\}' "$stage" | while IFS= read -r file; do
    sed -i '' -e "s|{{HOME}}|$homeDir|g" -e "s|{{NODE}}|$nodePath|g" "$file"
  done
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

# Merges the mergedConfigs of a repo folder into their staged copies, with the
# installed file's permissions. The repo versions
# wait in build/baselines until save_baselines keeps them for the next install.
merge_staged() {
  local folder=$1 stage=$2 destination=$3 name=$4 config file installed baseline
  for config in ${(M)mergedConfigs:#$folder/*}; do
    file=${config#$folder/}
    installed="$destination/$file"
    baseline="build/baselines/$name/$file"
    [[ -f "$stage/$file" ]] || continue
    mkdir -p "${baseline:h}"
    cp "$stage/$file" "$baseline"
    node lib/merge-config.ts "$baseline" "$installed" "$baselineDir/$name/$file" "$stage/$file"
    if [[ -f "$installed" ]]; then chmod "$(stat -f %Lp "$installed")" "$stage/$file"; fi
  done
}

save_baselines() {
  if [[ -d build/baselines ]]; then rsync -a build/baselines/ "$baselineDir/"; fi
}

rm -rf build/baselines
# The merge and the Hammerspoon build use packages from package.json.
pnpm install --frozen-lockfile --reporter=silent

stage_files home build/home
mkdir -p build/home/.config/karabiner
node --env-file-if-exists=.env generators/karabiner/_template.ts \
  >build/home/.config/karabiner/karabiner.json
node --env-file-if-exists=.env generators/key-remapper/_localPw.ts \
  >build/home/keyRemapperMac/rules/_localPw.json
if [[ -d "/Applications/Hammerspoon 2.app" ]]; then
    pnpm exec tsc -p generators/hammerspoon --noCheck || exit 1
    cp generators/hammerspoon/init.js build/home/.config/Hammerspoon2/
else
    print -r -- "  ⚠️  Hammerspoon 2 isn't installed: skipping its config"
fi
# Built from the installed Herdr App, so its updates reach the custom layout.
node generators/herdr-app/main-custom.ts "$homeDir/.config/herdr-app" \
  build/home/.config/herdr-app

fill_placeholders build/home
merge_staged home build/home "$homeDir" home

# rsync copies folder permissions too, and this folder holds T3 Code's chats.
chmod 700 build/home/.t3/userdata
# T3 Code reads this file only when it starts and later rewrites it from
# memory, so a change made while it's open would be lost. The installed file
# and the old baseline stay until an install with T3 Code closed.
t3Settings=.t3/userdata/client-settings.json
if [[ -f "$homeDir/$t3Settings" ]] && pgrep -aq '^T3 Code' \
  && ! cmp -s "build/home/$t3Settings" "$homeDir/$t3Settings"; then
  cp -p "$homeDir/$t3Settings" "build/home/$t3Settings"
  rm -f "build/baselines/home/$t3Settings"
  print -r -- "  ⚠️  T3 Code is open: quit it and install again to update its client settings"
fi

sync_files build/home "$homeDir" "$manifestDir/home.txt" || exit 1
save_baselines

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
for editor in Code Cursor; do
  editorDir="$homeDir/Library/Application Support/$editor/User"
  [[ -d "$editorDir" ]] || continue
  stage_files editors "build/editors/$editor"
  fill_placeholders "build/editors/$editor"
  merge_staged editors "build/editors/$editor" "$editorDir" "${(L)editor}"
  sync_files "build/editors/$editor" "$editorDir" "$manifestDir/${(L)editor}.txt" || exit 1
  save_baselines
done

DOTFILES_NESTED=1 GOERWIN_SKILLS_HOME="$homeDir" zsh bin/install-skills.zsh

echo "\n⚙️  Applying macOS settings"
# Restore spacing: defaults -currentHost delete -globalDomain NSStatusItemSpacing
defaults -currentHost write -globalDomain NSStatusItemSpacing -int 12
# Turns on keyboard navigation, so Tab moves focus to every control, buttons included.
defaults write NSGlobalDomain AppleKeyboardUIMode -int 3
# Keeps Xcode's build products out of Spotlight, so Alfred only finds the installed apps.
defaults write com.apple.dt.Xcode IDECustomDerivedDataLocation "$homeDir/Library/Developer/Xcode/DerivedData.noindex"
print -r -- "  ✅ Menu bar spacing, keyboard navigation, Xcode DerivedData"

# Grok Build opens these files. It kept Cursor's bundle ID. Dotfiles such as
# .zshrc have no extension to macOS, so they can't be set this way.
grokBuildID=com.todesktop.230313mzl4w4u92
editorExtensions=(
  js mjs cjs jsx ts mts cts tsx java swift kt c h cpp hpp rs go py rb lua
  sh zsh bash fish md mdx txt toml json jsonc json5 yaml yml ini conf env
  css scss sql graphql log
)
if swift lib/set-default-app.swift "$grokBuildID" "${editorExtensions[@]}"; then
  print -r -- "  ✅ Grok Build opens code and text files"
else
  print -r -- "  ⚠️  Grok Build couldn't be set for some file types"
fi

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
