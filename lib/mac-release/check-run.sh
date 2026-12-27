#!/usr/bin/env bash
# Fails unless a workflow's latest full run on a commit passed. It's for checks that are
# started by hand, like slow UI tests. A run named differently from its workflow (run-name)
# counts as a partial one and is ignored, and so are cancelled ones.
# It's Bash because CI runs it on Linux, without zsh.
# Needs GH_REPO, and GH_TOKEN or a signed-in gh.
#
# Usage: check-run.sh <workflow file> <commit> <branch or tag of the commit>
set -euo pipefail

[[ $# -eq 3 && -n "$1" && -n "${GH_REPO:-}" ]] || { echo "Usage: GH_REPO=<owner/repo> check-run.sh <workflow file> <commit> <ref>" >&2; exit 2; }
workflow="$1"
commit="$2"
start="gh workflow run $workflow --ref $3"

if ! run=$(gh run list --workflow "$workflow" --commit "$commit" --limit 100 \
  --json displayTitle,workflowName,status,conclusion,url \
  --jq 'map(select(.displayTitle == .workflowName and .conclusion != "cancelled")) | first // empty | "\(.status) \(.conclusion) \(.url)"'); then
  echo "Couldn't check the runs of $workflow on GitHub." >&2
  exit 1
fi
case "$run" in
  "completed success "*) echo "$workflow passed on this commit: ${run##* }" ;;
  "") echo "$workflow hasn't had a full run on this commit. Start it with: $start" >&2; exit 1 ;;
  "completed "*) printf '%s\n' "The latest run of $workflow on this commit didn't pass: ${run##* }" "To start it again: $start" >&2; exit 1 ;;
  *) echo "$workflow hasn't finished on this commit yet: ${run##* }" >&2; exit 1 ;;
esac
