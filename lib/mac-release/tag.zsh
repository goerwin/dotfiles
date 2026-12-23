#!/bin/zsh
# Starts a release of the app in the current repository: bumps the latest
# vMAJOR.MINOR.PATCH tag on origin (v0.0.0 when there's none), previews the
# release notes and, after confirmation, pushes the new tag. The app's
# .github/workflows/release.yml then builds and publishes it (see shared-mac-release.yml).
#
# Usage: tag.zsh patch|minor|major [--preview]
set -euo pipefail

bump="${1:-}"
preview=0
[[ "${2:-}" == --preview ]] && preview=1
if [[ ! "$bump" =~ '^(patch|minor|major)$' || ( $# -eq 2 && $preview -eq 0 ) || $# -gt 2 ]]; then
  print -u2 -- "Usage: make release-patch|release-minor|release-major (or tag.zsh patch|minor|major [--preview])"
  exit 2
fi

cd "$(git rev-parse --show-toplevel)"
if [[ "$(git branch --show-current)" != main ]]; then
  print -u2 -- "Releases are made from main."
  exit 1
fi
if [[ -n "$(git status --porcelain --untracked-files=all)" ]]; then
  print -u2 -- "There are uncommitted changes. Commit or stash them first."
  exit 1
fi
git fetch --quiet --tags origin main
if [[ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]]; then
  print -u2 -- "main and origin/main differ. Push or pull first."
  exit 1
fi

lastTag=$(git tag --list 'v*' --sort=-version:refname | grep -E '^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' | head -1 || true)
if [[ -n "$lastTag" ]]; then
  if ! git merge-base --is-ancestor "$lastTag" HEAD; then
    print -u2 -- "The latest tag $lastTag isn't in main's history."
    exit 1
  fi
  if [[ -z "$(git rev-list "$lastTag..HEAD")" ]]; then
    print -u2 -- "There are no commits since $lastTag."
    exit 1
  fi
fi

local major minor patch
IFS=. read -r major minor patch <<<"${${lastTag:-v0.0.0}#v}"
case "$bump" in
  major) newTag="v$((major + 1)).0.0" ;;
  minor) newTag="v$major.$((minor + 1)).0" ;;
  patch) newTag="v$major.$minor.$((patch + 1))" ;;
esac

print -- "${(C)bump} release: ${lastTag:-none} -> $newTag"$'\n'
# The same notes CI publishes. Its errors include a link to create the release by hand.
if ! npx --yes changelogithub@15.0.5 --no-contributors --dry 2>/dev/null; then
  print -u2 -- "Couldn't preview the release notes. Try: npx changelogithub --dry"
  exit 1
fi

if (( preview )); then
  print -- "Preview only. No tag was created or pushed."
  exit 0
fi

read -r "answer?Push $newTag and publish the release? [y/N] " || answer=""
if [[ ! "$answer" =~ '^[yY]' ]]; then
  print -- "Cancelled. No tag was created or pushed."
  exit 0
fi

git tag "$newTag"
if ! git push --quiet origin "refs/tags/$newTag"; then
  git tag -d "$newTag" >/dev/null
  print -u2 -- "The push failed, so the local tag was removed. Fix the problem and try again."
  exit 1
fi
repo=$(git remote get-url origin | sed -E 's#(git@|https://)github.com[:/]##; s#\.git$##')
print -- "Pushed $newTag. Follow the build at https://github.com/$repo/actions"
