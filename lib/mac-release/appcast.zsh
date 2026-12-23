#!/bin/zsh
# CI only: writes appcast.xml, the feed Sparkle reads to find updates, next to the
# DMG. It has the release notes and is signed with SPARKLE_PRIVATE_KEY, matching
# SUPublicEDKey in the app.
# Needs VERSION, REPO_URL, SPARKLE_PRIVATE_KEY and RUNNER_TEMP.
#
# Usage: appcast.zsh <App.dmg> <notes.md>
set -euo pipefail

local name
for name in VERSION REPO_URL SPARKLE_PRIVATE_KEY RUNNER_TEMP; do
  [[ -n "${(P)name:-}" ]] || { print -u2 -- "$name isn't set."; exit 1; }
done
[[ $# -eq 2 && -f "$1" && -f "$2" ]] || { print -u2 -- "Usage: appcast.zsh <App.dmg> <notes.md>"; exit 2; }
dmg="${1:A}"
notes="${2:A}"

sparkleVersion=2.10.0
sparkleSha256=c2bf58aa8387266ac179357b1415d6f2635f044da8be41042af32425dae6da0c

sparkle="$RUNNER_TEMP/sparkle"
mkdir -p "$sparkle/feed"
curl -fsSL -o "$sparkle/sparkle.tar.xz" \
  "https://github.com/sparkle-project/Sparkle/releases/download/$sparkleVersion/Sparkle-$sparkleVersion.tar.xz"
print -- "$sparkleSha256  $sparkle/sparkle.tar.xz" | shasum -a 256 -c - >/dev/null
tar -xf "$sparkle/sparkle.tar.xz" -C "$sparkle" ./bin/generate_appcast
# It reads a folder, and embeds the notes named like the DMG.
cp "$dmg" "$sparkle/feed/"
cp "$notes" "$sparkle/feed/${dmg:t:r}.md"
print -rn -- "$SPARKLE_PRIVATE_KEY" | "$sparkle/bin/generate_appcast" \
  --ed-key-file - --embed-release-notes \
  --download-url-prefix "$REPO_URL/releases/download/v$VERSION/" \
  --link "$REPO_URL" \
  "$sparkle/feed"
appcast="${dmg:h}/appcast.xml"
cp "$sparkle/feed/appcast.xml" "$appcast"
signatures=$(xmllint --xpath 'count(/rss/channel/item/enclosure/@*[local-name()="edSignature"])' "$appcast")
if [[ "$signatures" != 1 ]]; then
  print -u2 -- "appcast.xml isn't signed. Check SPARKLE_PRIVATE_KEY matches SUPublicEDKey in the app's Info.plist."
  exit 1
fi
