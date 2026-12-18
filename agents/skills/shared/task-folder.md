## Task folder

Each piece of work keeps its task, reviews, and triage in its own folder in
`~/.goerwin`, outside the repository. It's the only source of truth: nothing
about the task lives in the worktree.

- Your branch: `~/.goerwin/repos/OWNER/REPO/branches/BRANCH/`, where a branch
  like `feat/calendar` becomes nested folders.
- Someone else's PR: `~/.goerwin/repos/OWNER/REPO/pulls/NUMBER/`.

`OWNER/REPO` is `gh repo view --json nameWithOwner`, lowercased, and `BRANCH`
is `git branch --show-current`. It's someone else's PR when the branch has a
PR (`gh pr view --json number,author`) whose author isn't you
(`gh api user --jq .login`). Stop on a detached HEAD.

These skills write the folder as `TASK`; put its absolute path in its place in
commands.
