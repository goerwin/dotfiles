## Task

Every branch has a confirmed task before any work on it. Read it first:

- **With a PR:** the PR description, plus the branch's `task.md` (see
  [Storage](#storage)) when it exists, which then holds only the PR link,
  clarifications the description lacks, decisions, and assets.
- **Without a PR:** the branch's `task.md`.
- Read every asset `task.md` links from `.assets/`; ignore unlinked files.
- Follow its Decisions: the user's rules for this branch. Don't report what
  a decision allows, unless it breaks behavior.

When there's no task, or it's too thin to work from, stop and point to
`goerwin-task-create` instead of guessing. On someone else's PR without a
`task.md`, its description is the task; when it's thin, work from what the
code and PR show and say so instead of stopping.

When the work shows the task is wrong or incomplete, stop and ask the user
before building something different.

## Defining a task

The goal is mutual understanding before any code. When refining an existing
task, start from it.

1. Gather the request, linked issues and docs, and the code it touches.
2. Draft `task.md`:

   ```md
   # Task: short title

   ## Goal
   ## Requirements
   ## Out of scope
   ## Acceptance criteria
   ## Approach
   ## Decisions
   - Fixed widths are fine in `emails/`: clients ignore max-width.
   ## Assets
   - [login error](.assets/error-log.txt): the crash to fix
   ```

   Acceptance criteria are checks someone can run or observe. The approach is
   how it'll be built: the modules it touches, new pieces, risks, and how each
   acceptance criterion will be tested. Decisions start empty; reconciling
   reviews adds the user's review rules there.
3. List every open question that would change what gets built: edge cases,
   scope edges, unknowns, conflicts with existing code, and how "done" is
   judged. Answer what you can from code, docs, and history first. Ask the
   rest in batches until nothing blocking is left.
4. Show the final `task.md` and save it once the user confirms.

Assets go in `.assets/`, linked from the Assets section; no secrets or
customer data, and prefer PNG or text.

## Task on a PR

Once the branch has a PR, its description is the task. Change it only after
showing the new description and getting the user's OK. `task.md` keeps only
the PR link, clarifications the description lacks, and its Decisions and
Assets sections.
