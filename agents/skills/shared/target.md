## Target

Resolve the branch and the code before anything else:

| Input | Branch | Code |
| --- | --- | --- |
| PR link or number | `gh pr view PR --json url,number,headRefName,headRefOid,baseRefName,isCrossRepository,headRepositoryOwner` | The PR's head on GitHub (`headRefOid`) |
| Branch name | That name | Local work in its worktree, including uncommitted changes |
| Nothing | `git branch --show-current` | This checkout, including uncommitted changes |

- A PR must belong to this checkout's repository (`gh repo view`); never
  clone.
- For a PR, work in a worktree on its branch at `headRefOid`. Find one with
  `wt list --format json --minimal`; if none exists, create it with
  `wt switch pr:NUMBER` (it handles fork PRs). Ask first when that branch's
  worktree has uncommitted changes, or its HEAD differs from `headRefOid`
  (unpushed commits or behind): review the local work or what's on GitHub?
- Show the resolved target, then continue without waiting:

  ```text
  Target:   PR #42 (feat/calendar @ 3f2a1c9)
  Worktree: ~/Projects/app.feat-calendar
  Ledger:   ~/.goerwin-work/app/feat/calendar/ledger.md
  ```

Run every later command in that worktree.
