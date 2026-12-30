#!/bin/zsh
set -euo pipefail

# macOS packs items from the right in order of preferred position. Small
# values put them ahead of ordinary icons regardless of screen or clock width.
position() {
  defaults write "$2" "NSStatusItem Preferred Position ${3:-Item-0}" -float "$1"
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

defaults -currentHost write com.apple.Spotlight MenuItemHidden -bool false
defaults write com.apple.Spotlight "NSStatusItem VisibleCC Item-0" -bool true
defaults -currentHost write com.apple.controlcenter Sound -int 18 # Always show
for item in Battery WiFi Sound; do
  defaults write com.apple.controlcenter "NSStatusItem VisibleCC $item" -bool true
done

# BadgeBar stores its list as JSON data. Give slot 0 to T3 on a fresh install.
if ! defaults read io.github.hk-vk.badgebar trackedApps &>/dev/null; then
  apps='[{
    "bundleID": "com.t3tools.t3code",
    "name": "T3 Code (Beta)",
    "iconStyle": "original",
    "appearance": {"style":"text", "colorHex":"#FF3B30", "emptyBehavior":"show"}
  }]'
  defaults write io.github.hk-vk.badgebar trackedApps -data "$(printf %s "$apps" | xxd -p | tr -d '\n')"
fi
