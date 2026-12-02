#!/bin/zsh
# Prints release notes in Markdown for the commits after the previous tag, up to
# the given tag or revision, grouped by Conventional Commit type. Needs the full
# history (fetch-depth: 0 in CI). REPO_URL links each commit; defaults to origin.
#
# Usage: notes.zsh <tag-or-revision>
set -euo pipefail

rev="${1:?Usage: notes.zsh <tag-or-revision>}"
if ! git rev-parse --verify --quiet "${rev}^{commit}" >/dev/null; then
  print -u2 -- "'$rev' isn't a commit."
  exit 1
fi

repoUrl="${REPO_URL:-$(git config --get remote.origin.url || true)}"
repoUrl="${repoUrl%.git}"
repoUrl="${repoUrl/git@github.com:/https://github.com/}"

previous=$(git describe --tags --abbrev=0 "${rev}^" 2>/dev/null || true)
range="${previous:+$previous..}$rev"

local -a features fixes other
local line subject hash entry
for line in "${(@f)$(git log --no-merges --pretty=format:'%s%x1f%h' "$range")}"; do
  [[ -z "$line" ]] && continue
  subject="${line%%$'\x1f'*}"
  hash="${line##*$'\x1f'}"
  if [[ -n "$repoUrl" ]]; then
    entry="([$hash]($repoUrl/commit/$hash))"
  else
    entry="($hash)"
  fi
  if [[ "$subject" =~ '^feat(\(.+\))?!?:[[:space:]]+(.+)$' ]]; then
    features+=("- ${match[2]} $entry")
  elif [[ "$subject" =~ '^fix(\(.+\))?!?:[[:space:]]+(.+)$' ]]; then
    fixes+=("- ${match[2]} $entry")
  else
    other+=("- $subject $entry")
  fi
done

section() {
  local title=$1
  shift
  (( $# )) || return 0
  print -- "### $title"$'\n'
  print -l -- "$@"
  print
}
section Features "${features[@]}"
section Fixes "${fixes[@]}"
section "Other changes" "${other[@]}"
