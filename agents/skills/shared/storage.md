## Storage

Each branch's work lives in `~/.goerwin-work/<project>/<branch>/`:

- `<project>` is the main checkout's folder name, the same from every
  worktree:
  `basename "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"`.
- `<branch>` is the branch name as nested folders (`feat/calendar` →
  `feat/calendar/`). A fork PR's branch goes under `forks/<owner>/<branch>/`.
- The folder holds `task.md`, `.assets/`, and two ledgers: `task-ledger.md`
  for reviews of the task and `code-ledger.md` for reviews of the code. Git
  forbids branch names with a part that starts with `.` or ends with `.lock`,
  so these names can't collide with another branch's folder.
- If a ledger's `pr` is merged or closed and the branch now belongs to a
  different PR, move the folder's contents to `.archive/pr-NUMBER/` inside it
  before writing anything.

## Ledger

A ledger is an append-only history. Never edit or remove what's already in
it. It starts with this frontmatter (`null` when a key doesn't apply):

```yaml
---
project: app
repository: goerwin/app
branch: feat/calendar
base: main
pr: https://github.com/goerwin/app/pull/42
---
```

Then entries, each under a `# ` heading: passes by reviewers, and reconcile
entries that record the decisions on them.

### Pass entries

A pass is one review by one model, written in the
[findings format](#findings-format) under this heading and metadata, with
every key in this order and `null` when it doesn't apply:

~~~md
# Pass a3f9c2e1 · 2026-12-12T14:30:05Z · claude-opus-5-5

```yaml
skill: goerwin-code-review
head: 0de73f4c9b1e5a2d8f6e3b7a1c4d9e2f5a8b3c6d
merge_base: 655dcc2a1b3c5d7e9f0a2b4c6d8e1f3a5b7c9d0e
worktree: /Users/goerwin/Projects/app.feat-calendar
uncommitted: false
scope: .
model: claude-opus-5-5
effort: high
rubric: null
```
~~~

| Key | Value |
| --- | --- |
| Heading | The pass's ID (`openssl rand -hex 4`), then `date -u +%Y-%m-%dT%H:%M:%SZ` when the pass is written, then the model |
| `skill` | This skill's name |
| `head` | `git rev-parse HEAD` when the review started |
| `merge_base` | `git merge-base origin/BASE HEAD` |
| `worktree` | `git rev-parse --show-toplevel` |
| `uncommitted` | `true` when `git status --porcelain` listed changes the review covered |
| `scope` | Reviewed paths relative to `worktree` (`.` for all), or `task.md` |
| `model` | This session's exact model ID |
| `effort` | This session's reasoning effort, or `default` |
| `rubric` | The rubric used, if any |

A reviewer doesn't read the ledger before or while reviewing, and writes
only its own pass.

### Writing

Write the entry to a temporary file (`$entry`) and the ledger's frontmatter
to another (`$frontmatter`, used only when the ledger doesn't exist yet).
Append only while holding the ledger's lock, in one command (`LEDGER` is
`task-ledger` or `code-ledger`):

```sh
dir=~/.goerwin-work/PROJECT/BRANCH ledger=LEDGER
mkdir -p "$dir" && mkdir "$dir/$ledger.lock" && {
  date +%s > "$dir/$ledger.lock/since"
  [ -e "$dir/$ledger.md" ] || cat "$frontmatter" > "$dir/$ledger.md"
  { echo; cat "$entry"; } >> "$dir/$ledger.md"
  rm -r "$dir/$ledger.lock"
}
```

If `mkdir` fails, another agent holds the lock: check again shortly. If the
lock's `since` is more than 10 minutes old, report it and ask the user; never
remove someone else's lock.

Show the full entry in the reply, then link the ledger.
