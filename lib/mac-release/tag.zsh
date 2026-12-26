#!/bin/zsh
# Starts a release of the app in the current repository: bumps the latest
# vMAJOR.MINOR.PATCH tag on origin (v0.0.0 when there's none), previews the
# release notes and, after confirmation, pushes the new tag. The app's
# .github/workflows/release.yml then builds and publishes it (see shared-mac-release.yml).
#
# With --needs, it refuses unless that workflow's latest full run on the commit
# passed. It's for checks that are started by hand, like slow UI tests. A run named
# differently from its workflow (run-name) counts as a partial one and is ignored.
#
# Usage: tag.zsh patch|minor|major [--preview] [--needs <workflow file>]
set -euo pipefail

usage() {
  print -u2 -- "Usage: make release-patch|release-minor|release-major (or tag.zsh patch|minor|major [--preview] [--needs <workflow file>])"
  exit 2
}

bump="${1:-}"
[[ "$bump" =~ '^(patch|minor|major)$' ]] || usage
shift
preview=0
needs=""
while (( $# )); do
  case "$1" in
    --preview) preview=1; shift ;;
    --needs) needs="${2:-}"; [[ -n "$needs" ]] || usage; shift 2 ;;
    *) usage ;;
  esac
done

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

repo=$(git remote get-url origin | sed -E 's#(git@|https://)github.com[:/]##; s#\.git$##')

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

# A preview tags nothing, so it doesn't need the run.
if [[ -n "$needs" ]] && (( ! preview )); then
  if ! run=$(gh run list -R "$repo" --workflow "$needs" --commit "$(git rev-parse HEAD)" --limit 100 \
    --json displayTitle,workflowName,status,conclusion,url \
    --jq 'map(select(.displayTitle == .workflowName and .conclusion != "cancelled")) | first // empty | "\(.status) \(.conclusion) \(.url)"'); then
    print -u2 -- "Couldn't check the runs of $needs on GitHub."
    exit 1
  fi
  start="gh workflow run $needs --ref main"
  case "$run" in
    "completed success "*) ;;
    "") print -u2 -- "$needs hasn't had a full run on this commit. Start it with: $start"; exit 1 ;;
    completed\ *) print -u2 -- "The latest run of $needs on this commit didn't pass: ${run##* }"$'\n'"To start it again: $start"; exit 1 ;;
    *) print -u2 -- "$needs hasn't finished on this commit yet: ${run##* }"; exit 1 ;;
  esac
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
print -- "Pushed $newTag. Follow the build at https://github.com/$repo/actions"
