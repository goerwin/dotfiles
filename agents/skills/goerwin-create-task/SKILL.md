---
name: goerwin-create-task
description: Define a task with the user until it's clear enough to build, then save it in .task/, on a new branch and worktree made with worktrunk or on the current branch when it already has work. Given a PR URL, set up a worktree to review that PR instead. Never writes code. Use only when explicitly invoked.
argument-hint: "[what to do | PR URL]"
disable-model-invocation: true
---

# Goerwin Create Task

Turn a request into a task saved in `.task/task.md`. The request is whatever
the user gives: a description, pasted notes, a ticket, files. With a PR URL,
follow [PR](#pr) instead. Never write code. Creating worktrees requires
worktrunk (`wt`); stop when it's missing.

Where the task goes depends on the current worktree:

- It has `.task/task.md`: refine that task in place.
- It's on a branch other than the default one, with commits since the
  [base](#base) or uncommitted changes outside `.task/`: define the task for
  this branch and save it here.
- Otherwise: save it on a new branch and worktree.

## Define

1. Gather the request, the docs it links, and the code it touches. On a
   branch with work, also read its commits and changes since the base; with
   no request, that work is the request. Ask about work that doesn't fit the
   request instead of folding it into the task.
2. Draft the task:

   ~~~md
   # Task: short title

   ## Goal
   ## Requirements
   ## Out of scope
   ## Acceptance criteria
   ## Approach
   ## Decisions
   ## Assets
   - [error screenshot](assets/error.png): the crash to fix
   ~~~

   Acceptance criteria are checks someone can run or observe. The approach is
   how it'll be built: the modules it touches, new pieces, risks, and how each
   acceptance criterion will be tested. Decisions start empty; they collect
   the user's rules for this branch.
3. [Interview](#interview) the user until nothing that would change what gets
   built is left open: edge cases, scope edges, unknowns, conflicts with
   existing code, and how "done" is judged. Answer what you can from the code
   first.
4. Check the draft before showing it:
   - Every claim about current code is true.
   - The goal is one problem, and it's what the request asks for.
   - Requirements cover the states, flows, and edge cases the goal implies.
   - "Out of scope" doesn't exclude something the goal needs.
   - Every requirement has an acceptance criterion, and the approach says how
     to test each one.
   - The approach reuses what the codebase, platform, or a library already
     has, and names its risks.
5. Show the final task and, for a new branch, a conventional branch name
   (`feat/calendar`, `fix/button`). Wait until the user confirms.

### Interview

Ask in rounds. Each round holds every question you can ask without guessing
at an answer that's still open. Number each question, give your
recommendation, and word it so "yes" accepts it:

~~~md
**Q1 - Empty list:** Show the existing empty state when there are no items?
➡️ Yes, reuse `EmptyState`.
~~~

Wait for the answers. They can open new questions; ask those in the next
round. Stop when nothing blocking is left.

## Save

1. For a new branch, create it and its worktree:
   `wt switch --create BRANCH --no-cd`, and find its path with
   `wt list --minimal`. Otherwise use the current worktree.
2. [Link the records](#records) into that worktree. Write `.task/task.md`,
   and create `.task/reviews/`.
3. Copy every local file the user referenced (screenshots, logs, by path or
   as attachments) into `.task/assets/`, and link the copies from Assets with
   relative paths. Never link the original path: the user may delete it.

## PR

Set up a worktree to review someone else's PR:

1. `gh pr view URL --json number,url,title,body`. The PR must belong to this
   repository (`gh repo view`).
2. Stop and flag it when the description doesn't say what the PR does and
   why.
3. `wt switch pr:NUMBER --no-cd`, then find its path with `wt list --minimal`.
4. [Link the records](#records) into that worktree. Write `.task/task.md`
   with only the PR link, and create `.task/reviews/`. The description stays
   the task; never copy it.

End with the worktree path, and tell the user to start a new agent session
there for the next steps. Suggest the next step as an action: implement the
task, or review the PR.

## Records

A worktree's `.task` is a link to its records folder, so removing the
worktree keeps the task, reviews, and triage:

- Your branch: `~/.goerwin/repos/OWNER/REPO/branches/BRANCH/`, where a branch
  like `feat/calendar` becomes nested folders.
- Someone else's PR: `~/.goerwin/repos/OWNER/REPO/pulls/NUMBER/`.

`OWNER/REPO` is `gh repo view --json nameWithOwner`, lowercased. Create the
folder and link it from the worktree root: `ln -s FOLDER .task`.

- When the worktree already has a real `.task/` folder, move its contents
  into the records folder, then replace it with the link.
- When the records folder already holds a task but the branch has no commits
  since the [base](#base), it's left from an earlier branch with the same
  name. Ask whether to reuse it, or to move it aside by adding today's date
  to the folder's name.

[Include: base.md](../shared/base.md)
