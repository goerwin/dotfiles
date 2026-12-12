## Target

Resolve the branch and the code before anything else:

| Input | Branch | Code |
| --- | --- | --- |
| PR link or number | `gh pr view PR --json url,number,headRefName,headRefOid,baseRefName,isCrossRepository,headRepositoryOwner` | The PR's head on GitHub (`headRefOid`) |
| Branch name | That name | Local work in its checkout, including uncommitted changes |
| Nothing | `git branch --show-current` | This checkout, including uncommitted changes |

- A PR must belong to this checkout's repository (`gh repo view`); never
  clone.
- Work in a checkout on that branch: this one, or another listed by
  `git worktree list`. When there's none, create one the way the user's
  instructions say (e.g. their `AGENTS.md`); without instructions, ask.
- For a PR, ask first when that checkout has uncommitted changes, or its HEAD
  differs from `headRefOid` (unpushed commits or behind): review the local
  work or what's on GitHub?
- Show the resolved target, then continue without waiting:

  ```text
  Target:   PR #42 (feat/calendar @ 3f2a1c9)
  Checkout: ~/Projects/app.feat-calendar
  Ledger:   ~/.goerwin-work/app/feat/calendar/code-ledger.md
  ```

Run every later command in that checkout.
