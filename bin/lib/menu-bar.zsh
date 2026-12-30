#!/bin/zsh
set -euo pipefail

# macOS 27 can deny access to individual app containers. Keep trying the rest.
failed=0
changed=0
save() {
  local -a scope=()
  if [[ $1 == -currentHost ]]; then
    scope=(-currentHost)
    shift
  fi
  # defaults reads booleans as 1 and 0 but writes them as true and false.
  local expected=$4
  case $expected in
    true) expected=1 ;;
    false) expected=0 ;;
  esac
  if [[ "$(defaults "${scope[@]}" read "$1" "$2" 2>/dev/null)" == "$expected" ]]; then
    return 0
  fi
  if defaults "${scope[@]}" write "$@"; then
    changed=1
  else
    failed=1
  fi
}

# macOS packs items from the right in order of preferred position. Small
# values put them ahead of ordinary icons regardless of screen or clock width.
position() {
  save "$2" "NSStatusItem Preferred Position ${3:-Item-0}" -float "$1"
}

position 1 com.sindresorhus.Menu-Bar-Calendar
position 2 com.apple.Spotlight
position 3 com.apple.controlcenter Battery
position 4 com.apple.controlcenter WiFi
position 5 com.apple.controlcenter Sound
position 6 com.goerwin.MicMuter
position 7 io.tailscale.ipn.macsys
position 8 io.github.hk-vk.badgebar BadgeBar.slot.0
position 9 com.if.Amphetamine Amphetamine
if [[ -d "${1:-/Applications}/GlobalProtect.app" ]]; then
  position 10 com.paloaltonetworks.GlobalProtect.client
fi

save -currentHost com.apple.Spotlight MenuItemHidden -bool false
save com.apple.Spotlight "NSStatusItem VisibleCC Item-0" -bool true
save -currentHost com.apple.controlcenter Sound -int 18 # Always show
for item in Battery WiFi Sound; do
  save com.apple.controlcenter "NSStatusItem VisibleCC $item" -bool true
done

# BadgeBar stores its list as JSON data. Give slot 0 to T3 on a fresh install.
if ! defaults read io.github.hk-vk.badgebar trackedApps &>/dev/null; then
  apps='[{
    "bundleID": "com.t3tools.t3code",
    "name": "T3 Code (Beta)",
    "iconStyle": "original",
    "appearance": {"style":"text", "colorHex":"#FF3B30", "emptyBehavior":"show"}
  }]'
  save io.github.hk-vk.badgebar trackedApps -data "$(printf %s "$apps" | xxd -p | tr -d '\n')"
fi

# macOS restarts Control Center and reloads the positions without logging out.
if (( changed )) && ! killall -u "$(id -un)" ControlCenter 2>/dev/null; then
  print -r -- "  ⚠️  Couldn't refresh Control Center. Log out and back in to apply the saved settings."
fi

exit "$failed"
