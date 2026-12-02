#!/bin/zsh
# CI only: turns the DMG that `make release` left in dist/ into a release. Writes
# its checksum, the release notes and the Sparkle appcast.xml (signed with
# SPARKLE_PRIVATE_KEY, matching SUPublicEDKey in the app), then, when PUBLISH is
# true, creates or updates the GitHub release for TAG with them. Without TAG, the
# notes go up to the current commit and nothing can be published.
# Needs APP_NAME, VERSION, REPO_URL, SPARKLE_PRIVATE_KEY, RUNNER_TEMP, and GH_TOKEN to publish.
set -euo pipefail
scripts="${0:A:h}"

local name
for name in APP_NAME VERSION REPO_URL SPARKLE_PRIVATE_KEY RUNNER_TEMP; do
  [[ -n "${(P)name:-}" ]] || { print -u2 -- "$name isn't set."; exit 1; }
done

sparkleVersion=2.10.0
sparkleSha256=c2bf58aa8387266ac179357b1415d6f2635f044da8be41042af32425dae6da0c

TAG="${TAG:-}"
base="${APP_NAME// /}-$VERSION"
cd dist
[[ -f "$base.dmg" ]] || { print -u2 -- "make release didn't produce dist/$base.dmg."; exit 1; }

shasum -a 256 "$base.dmg" >"$base-SHA256SUMS"
REPO_URL="$REPO_URL" "$scripts/notes.zsh" "${TAG:-HEAD}" >"$base.md"

sparkle="$RUNNER_TEMP/sparkle"
mkdir -p "$sparkle"
curl -fsSL -o "$sparkle/sparkle.tar.xz" \
  "https://github.com/sparkle-project/Sparkle/releases/download/$sparkleVersion/Sparkle-$sparkleVersion.tar.xz"
print -- "$sparkleSha256  $sparkle/sparkle.tar.xz" | shasum -a 256 -c - >/dev/null
tar -xf "$sparkle/sparkle.tar.xz" -C "$sparkle" ./bin/generate_appcast
# Only the new DMG goes in the feed, with its notes (same name, .md) embedded.
print -rn -- "$SPARKLE_PRIVATE_KEY" | "$sparkle/bin/generate_appcast" \
  --ed-key-file - --embed-release-notes \
  --download-url-prefix "$REPO_URL/releases/download/${TAG:-v$VERSION}/" \
  --link "$REPO_URL" \
  .
signatures=$(xmllint --xpath 'count(/rss/channel/item/enclosure/@*[local-name()="edSignature"])' appcast.xml)
if [[ "$signatures" != 1 ]]; then
  print -u2 -- "appcast.xml isn't signed. Check SPARKLE_PRIVATE_KEY matches SUPublicEDKey in the app's Info.plist."
  exit 1
fi

if [[ "${PUBLISH:-false}" != true || -z "$TAG" ]]; then
  print -- "Built $base without publishing it."
  exit 0
fi
assets=("$base.dmg" "$base-SHA256SUMS" appcast.xml)
title="$APP_NAME $TAG"
if gh release view "$TAG" >/dev/null 2>&1; then
  gh release upload "$TAG" "${assets[@]}" --clobber
  gh release edit "$TAG" --title "$title" --notes-file "$base.md"
else
  gh release create "$TAG" "${assets[@]}" --title "$title" --notes-file "$base.md" --verify-tag
fi
