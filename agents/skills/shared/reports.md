## Reports

Reports live in `~/goerwin-reviews/<project>/`, where `<project>` is the main
checkout's folder name, the same from every worktree:
`basename "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"`.

### Past reports

Before starting, find earlier reports on the same branch
(`grep -lx 'branch: BRANCH' ~/goerwin-reviews/<project>/*.md`) or, on the
default branch, the same scope. Read the newest ones when they help, such as
checking whether earlier findings were fixed. They describe an older `head`:
report a past finding again only if it still holds in current code, and cite
the report it came from.

### Saving

Save to `YYYY-MM-DD-<topic>.md`; add `-2`, `-3`, … if the name is taken. Start
with this frontmatter, every key in this order, unquoted, and `null` when a
key doesn't apply:

```yaml
---
skill: goerwin-review
date: 2026-12-12
project: dotfiles
repository: goerwin/dotfiles
worktree: /Users/goerwin/Projects/dotfiles.feat-x
branch: feat/x
head: 0de73f4c9b1e5a2d8f6e3b7a1c4d9e2f5a8b3c6d
base: main
merge_base: 655dcc2a1b3c5d7e9f0a2b4c6d8e1f3a5b7c9d0e
pr: https://github.com/goerwin/dotfiles/pull/12
uncommitted: false
scope: .
model: claude-opus-5-5
effort: high
---
```

| Key | Value |
| --- | --- |
| `skill` | This skill's name |
| `date` | `date +%F` |
| `repository` | `gh repo view --json nameWithOwner -q .nameWithOwner` |
| `worktree` | `git rev-parse --show-toplevel` |
| `branch` | `git branch --show-current`; `null` when detached |
| `head` | `git rev-parse HEAD` when the review started |
| `base` | The [base](#base) branch |
| `merge_base` | `git merge-base origin/BASE HEAD` |
| `pr` | The PR URL |
| `uncommitted` | `true` when `git status --porcelain` listed changes the work covered |
| `scope` | Reviewed paths relative to `worktree` (`.` for all), or the plan's path |
| `model` | This session's exact model ID |
| `effort` | This session's reasoning effort, or `default` |

Then a `# <Skill>: <topic>` title and the findings in the
[findings format](#findings-format).

Show the full report in the reply, then link the file.
