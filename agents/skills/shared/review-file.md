## Review files

Each review pass is one file in `TASK/reviews/`, named `review-NN.md`
(`review-01.md`, `review-02.md`, ...). Claim the next free number before
writing, so parallel passes never share a file: run
`(set -C; : > TASK/reviews/review-NN.md)`, and try the next number when it
fails. Then write the file you claimed with `>|`, or with a file tool.

~~~md
---
date: 2026-12-12T21:30:00-05:00
skill: goerwin-review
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

Evidence or failure scenario, then a brief root-cause fix.

## Checks

The checks you ran and any verification limits.
~~~

- `date` is the output of `date -Iseconds`, never a guess.
- `commit` is the reviewed HEAD. `base` is the base branch and its merge-base
  SHA, so `git diff BASE_SHA COMMIT` rebuilds the reviewed diff. `pr` only
  when a PR exists. A pass over a commit range has the SHA it starts at, such
  as `base: 8d41e02`. A pass over paths instead of the branch's change has
  `scope: PATHS` instead of `base`. `model` is what you know about yourself,
  with the effort in parentheses when known, or `unknown`.
- IDs are unique within the file. Elsewhere, a finding is `review-03#F2`.
- The location is `path:line`, `path:start-end`, or `general`.
- Severity is high (breaks behavior or blocks merging), medium (should be
  fixed in this change), or low (minor or optional).
- With no findings, still list the areas, then write "No actionable
  findings." Don't pad.
- A review file never changes once it's written. Decisions about its findings
  go in `TASK/triage.md`.
