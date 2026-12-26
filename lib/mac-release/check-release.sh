#!/usr/bin/env bash
# CI only: downloads a published release like anyone would, without signing in, and
# checks it's the files that were built and that installed apps are offered it.
# It's Bash because it runs on Linux, without zsh.
# Needs GH_REPO, and GH_TOKEN for gh.
#
# Usage: check-release.sh <tag> <folder with the built files>
set -euo pipefail

[[ $# -eq 2 && -d "$2" && -n "${GH_REPO:-}" ]] || { echo "Usage: GH_REPO=<owner/repo> check-release.sh <tag> <dist>" >&2; exit 2; }
tag="$1"
dist="$2"
releases="https://github.com/$GH_REPO/releases"
# How long to wait for GitHub to serve a new release.
attempts="${CHECK_ATTEMPTS:-12}"

downloads=$(mktemp -d)
trap 'rm -rf "$downloads"' EXIT

# Downloads a URL until it's the same as the built file.
matches() {
  local url="$1" file="$2" attempt
  for ((attempt = 1; attempt <= attempts; attempt++)); do
    ((attempt == 1)) || sleep 5
    curl -fsSL -o "$downloads/$(basename "$file")" "$url" && cmp -s "$downloads/$(basename "$file")" "$file" && return
  done
  echo "$url isn't the $(basename "$file") that was built." >&2
  return 1
}

for file in "$dist"/*; do
  matches "$releases/download/$tag/$(basename "$file")" "$file"
done
(cd "$downloads" && shasum -a 256 -c ./*-SHA256SUMS)

# Re-running an old release leaves the feed of the newest one in place.
latest=$(gh release view --json tagName --jq .tagName)
if [[ "$latest" != "$tag" && "$(printf '%s\n' "$tag" "$latest" | sort -V | tail -1)" == "$latest" ]]; then
  echo "$tag is published. Apps are offered $latest, which is newer."
  exit
fi
matches "$releases/latest/download/appcast.xml" "$dist/appcast.xml"
echo "$tag is published, and apps are offered it."
