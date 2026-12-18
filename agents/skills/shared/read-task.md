## Task

The task lives in `.task/task.md` at the root of this worktree. Read it first.

- When it holds only a PR link, the PR's description is the task
  (`gh pr view LINK --json title,body`). Read it live; never copy it into
  `task.md`.
- Otherwise `task.md` is the task: Goal, Requirements, Out of scope,
  Acceptance criteria, Approach, Decisions, and Assets.
- Read every file the task links from `.task/assets/`.
- Follow its Decisions: the user's rules for this branch. Don't report or
  change what a decision allows, unless it breaks behavior.

Stop and say so when there's no task, or it's too thin to work from.
`.task` links to the task's records in `~/.goerwin/repos/`; when the link is
missing but the records exist, suggest defining the task, which links them
back. A PR
description must say what the PR does and why. Don't guess. When the work
shows the task is wrong or incomplete, stop and ask before building something
different.
