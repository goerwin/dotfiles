## Base

Run `git fetch`. The base is the PR's base branch
(`gh pr view --json baseRefName`), or the remote default branch when there's
no PR (`git symbolic-ref --short refs/remotes/origin/HEAD`). Compare from the
merge base: `git diff $(git merge-base origin/BASE HEAD)`.
