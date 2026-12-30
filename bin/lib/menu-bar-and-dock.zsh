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

# First in the Dock, from left to right. Anything else in it stays after them.
dockApps=(
  /System/Applications/Mail.app
  "/Applications/Google Chrome.app"
  "/Applications/T3 Code (Beta).app"
)
urls=()
tiles=()
for app in "${dockApps[@]}"; do
  url="file://${app// /%20}/"
  urls+=("$url")
  tiles+=("<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>$url</string><key>_CFURLStringType</key><integer>15</integer></dict></dict></dict>")
done
dock=$(defaults export com.apple.dock -)
current=()
while tile=$(plutil -extract "persistent-apps.$#current" xml1 -o - - <<<"$dock" 2>/dev/null); do
  # Spacers have no URL.
  url=$(plutil -extract tile-data.file-data._CFURLString raw -o - - <<<"$tile" 2>/dev/null) || url=none
  current+=("$url")
  (( ${urls[(Ie)$url]} )) || tiles+=("$tile")
done

# macOS reopens what we restart here to apply the settings.
restart=(ControlCenter MenuBarAgent)
# A restarted Dock shows running apps that had hidden their icon, like Handy, so
# it only restarts when our apps aren't already first.
if [[ "${(F)current[1,$#urls]}" != "${(F)urls}" ]]; then
  save write com.apple.dock persistent-apps -array "${tiles[@]}"
  restart+=(Dock)
fi
if ! killall -u "$(id -un)" "${restart[@]}" 2>/dev/null; then
  print -r -- "  ⚠️  Couldn't refresh the menu bar and Dock. Log out and back in to apply the saved settings."
fi

exit "$failed"
