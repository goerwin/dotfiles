#!/bin/zsh
set -euo pipefail

failed=0
save() {
  defaults "$@" || failed=1
}

# MenuBarAgent sorts icons from the right by the smallest position. It ignores
# the older per-app "NSStatusItem Preferred Position" settings for icons it knows.
items=(
  module:BentoBox-0 # Control Center
  status:com.sindresorhus.Menu-Bar-Calendar::Item-0
  status:com.apple.campo::Item-0 # Siri AI, the magnifying glass
  module:Battery
  module:WiFi
  module:Sound
  status:com.goerwin.MicMuter::Item-0
  status:io.tailscale.ipn.macsys::Item-0
  status:io.github.hk-vk.badgebar::BadgeBar.slot.0
  status:com.if.Amphetamine::Amphetamine
  status:com.paloaltonetworks.GlobalProtect.client::Item-0
)
positions=()
for i in {1..$#items}; do
  positions+=("$items[i]" -float "$i")
done
# Merges into the list, so other icons keep their positions.
save write "$HOME/Library/Group Containers/com.apple.MenuBar/Library/Preferences/com.apple.MenuBar" \
  TrailingItemPreferredPositions -dict-add "${positions[@]}"

save -currentHost write com.apple.Spotlight MenuItemHidden -bool false
save write com.apple.Spotlight "NSStatusItem VisibleCC Item-0" -bool true
save -currentHost write com.apple.controlcenter Sound -int 18 # Always show
for item in Battery WiFi Sound; do
  save write com.apple.controlcenter "NSStatusItem VisibleCC $item" -bool true
done

# Restart both to apply the settings. macOS reopens them.
if ! killall -u "$(id -un)" ControlCenter MenuBarAgent 2>/dev/null; then
  print -r -- "  ⚠️  Couldn't refresh the menu bar. Log out and back in to apply the saved settings."
fi

exit "$failed"
