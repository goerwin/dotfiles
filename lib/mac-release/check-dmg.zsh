#!/bin/zsh
# CI only: checks a DMG and its appcast.xml before they're published. The app must
# be signed with the certificate and have the right version, and installed copies
# must be able to find and accept the update.
# Needs VERSION, REPO_URL and CODE_SIGNING_IDENTITY (the certificate's name).
#
# Usage: check-dmg.zsh <App.dmg> <appcast.xml>
set -euo pipefail

local name
for name in VERSION REPO_URL CODE_SIGNING_IDENTITY; do
  [[ -n "${(P)name:-}" ]] || { print -u2 -- "$name isn't set."; exit 1; }
done
[[ $# -eq 2 && -f "$1" && -f "$2" ]] || { print -u2 -- "Usage: check-dmg.zsh <App.dmg> <appcast.xml>"; exit 2; }
dmg="${1:A}"
appcast="${2:A}"

fail() { print -u2 -- "$1"; exit 1; }
same() { [[ "$2" == "$3" ]] || fail "$1 is '$2', not '$3'."; }

mount=$(mktemp -d)
trap 'hdiutil detach -quiet "$mount" 2>/dev/null || hdiutil detach -quiet -force "$mount" 2>/dev/null || true; rmdir "$mount" 2>/dev/null || true' EXIT
hdiutil attach -quiet -readonly -nobrowse -mountpoint "$mount" "$dmg"
apps=("$mount"/*.app(N))
(( $#apps == 1 )) || fail "The DMG has $#apps apps, not 1."
app="$apps[1]"

codesign --verify --deep --strict "$app" || fail "The app's signature isn't valid."
# An ad-hoc signature is valid too, but has no certificate.
signature=$(codesign -dvv "$app" 2>&1)
[[ $'\n'"$signature"$'\n' == *$'\n'"Authority=$CODE_SIGNING_IDENTITY"$'\n'* ]] ||
  fail "The app isn't signed with the release certificate."

info() { /usr/libexec/PlistBuddy -c "Print :$1" "$app/Contents/Info.plist"; }
same "The app's version" "$(info CFBundleShortVersionString)" "$VERSION"
same "The app's feed" "$(info SUFeedURL)" "$REPO_URL/releases/latest/download/appcast.xml"

feed() { xmllint --xpath "string(/rss/channel/item/$1)" "$appcast"; }
same "The feed's version" "$(feed '*[local-name()="shortVersionString"]')" "$VERSION"
# Sparkle compares this one to decide if there's an update.
same "The feed's build" "$(feed '*[local-name()="version"]')" "$(info CFBundleVersion)"
same "The feed's download" "$(feed 'enclosure/@url')" "$REPO_URL/releases/download/v$VERSION/${dmg:t}"

swift - "$dmg" "$(feed 'enclosure/@*[local-name()="edSignature"]')" "$(info SUPublicEDKey)" <<'SWIFT' ||
import CryptoKit
import Foundation

let arguments = CommandLine.arguments
guard let file = FileManager.default.contents(atPath: arguments[1]),
      let signature = Data(base64Encoded: arguments[2]),
      let rawKey = Data(base64Encoded: arguments[3]),
      let key = try? Curve25519.Signing.PublicKey(rawRepresentation: rawKey),
      key.isValidSignature(signature, for: file)
else { exit(1) }
SWIFT
  fail "The feed's signature doesn't match the DMG and the app's SUPublicEDKey."

print -- "${dmg:t}: the signature, version and update feed are right."
