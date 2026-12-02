#!/bin/zsh
# Packages a built app into <dist>/<Name>-<version>.dmg, with a link to
# /Applications to drag it to. The name drops spaces ("Mic Muter" -> MicMuter)
# and the version is the app's CFBundleShortVersionString. Prints the DMG path.
#
# Usage: dmg.zsh <App.app> [dist]
set -euo pipefail

if [[ $# -lt 1 || $# -gt 2 || ! -d "$1" ]]; then
  print -u2 -- "Usage: dmg.zsh <App.app> [dist]"
  exit 2
fi

app="${1:A}"
appName="${${app:t}%.app}"
dist="${2:-dist}"
version=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$app/Contents/Info.plist")
if [[ ! "$version" =~ '^[0-9]+\.[0-9]+\.[0-9]+$' ]]; then
  print -u2 -- "The app's version is '$version', not MAJOR.MINOR.PATCH. Was the build given VERSION?"
  exit 1
fi

mkdir -p "$dist"
dmg="${dist:A}/${appName// /}-$version.dmg"
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
ditto "$app" "$staging/${app:t}"
ln -s /Applications "$staging/Applications"
rm -f "$dmg"
# Creating images sometimes fails on CI runners with "Resource busy".
for attempt in 1 2 3; do
  diskutil image create from --format UDZO --volumeName "$appName" "$staging" "$dmg" >/dev/null && break
  (( attempt == 3 )) && exit 1
  sleep 5
done
print -- "$dmg"
