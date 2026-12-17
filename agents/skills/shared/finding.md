## Review files

Each review pass is one file in `.task/reviews/`, named `review-NN.md`
(`review-01.md`, `review-02.md`, ...). Claim the next free number before
writing, so parallel passes never share a file: run
`set -C; : > .task/reviews/review-NN.md`, and try the next number when it
fails.

~~~md
---
date: 2026-12-12T21:30:00-05:00
skill: goerwin-code-review
model: claude-opus-5.5 (high)
commit: 3f2a1c9
base: origin/main @ 8d41e02
pr: 42
---

Short assessment of the change.

## Areas reviewed

- Bugs: F1
- Design: F2
- Duplication: clean

## Findings

### F1: Short title

`src/menu.tsx:42-48` · Bugs · high
status: open

Evidence or failure scenario, then a brief root-cause fix.

## Checks

The checks you ran and any verification limits.
~~~

- `commit` is the reviewed HEAD. `base` is the base branch and its merge-base
  SHA, so `git diff BASE_SHA COMMIT` rebuilds the reviewed diff. `pr` only
  when a PR exists. A pass over paths instead of the branch's change has
  `scope: PATHS` instead of `base`. `model` is what you know about yourself,
  with the effort in parentheses when known, or `unknown`.
- IDs are unique within the file. Elsewhere, a finding is `review-03#F2`.
- The location is `path:line`, `path:start-end`, or `general`.
- Severity is high (breaks behavior or blocks merging), medium (should be
  fixed in this change), or low (minor or optional).
- With no findings, still list the areas, then write "No actionable
  findings." Don't pad.

### Statuses

Every finding has a `status` line, plus a `note` line when it needs one:

| Status | Meaning | Note |
| --- | --- | --- |
| `open` | Not triaged yet. Every new finding starts here. | Optional |
| `accepted` | Worth acting on, not done yet. | Optional: the user's rewording, or why it's deferred |
| `rejected` | Not worth acting on. | Required: why |
| `duplicate` | Same issue as another finding or a comment already on the PR. | Required: `review-03#F2` or the comment's URL |
| `fixed` | Fixed on this branch. | Required: the commit SHA |
| `posted` | Posted as a PR review comment. | Optional |

~~~md
`src/menu.tsx:42-48` · Bugs · high
status: rejected
note: The menu never renders without items; the route guards it.
~~~

An `accepted` finding gets a `fix` line, after `status` and `note`, when the
user picks a different fix than the one in the body. The `fix` line replaces
the body's fix; the body stays as written, as the original evidence.

~~~md
`src/menu.tsx:42-48` · Bugs · high
status: accepted
fix: Guard in the route instead of the menu, and add a route test.
~~~

### Listing findings

List every finding as `ID, status, severity, location, title`, one per line,
instead of reading each file. Set `status=open` (or another status) to list
only those, and read a finding's body only when you act on it:

~~~sh
awk -v status= '
  /^### F[0-9]+: / { id = $2; sub(":", "", id); title = substr($0, index($0, ": ") + 2) }
  /^`.*` · .* · (high|medium|low)$/ { n = split($0, part, " · "); loc = part[1]; sev = part[n] }
  /^status: / && (status == "" || $2 == status) {
    file = FILENAME; sub(".*/", "", file); sub("[.]md$", "", file)
    printf "%s#%s\t%s\t%s\t%s\t%s\n", file, id, $2, sev, loc, title
  }' .task/reviews/*.md
~~~
