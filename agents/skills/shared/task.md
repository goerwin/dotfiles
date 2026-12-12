## Task

Every branch has a confirmed task before any work on it. Read it first:

- **With a PR:** the PR description, plus the branch's `task.md` (see
  [Storage](#storage)) when it exists, which then holds only the PR link,
  clarifications the description lacks, decisions, and assets.
- **Without a PR:** the branch's `task.md`.
- Read every asset `task.md` links from `.assets/`; ignore unlinked files.
- Follow its Decisions: the user's rules for this branch. Don't report what
  a decision allows, unless it breaks behavior.

When there's no task, or it's too thin to judge the work against: if the
prompt says you're unattended, stop and report that instead of guessing.
Otherwise define it with the user when this skill has a "Defining a task"
section, or ask them to run `goerwin-task` first.

When the work shows the task is wrong or incomplete, stop and ask the user
before building something different, then update `task.md` with the answer.

## Defining a task

The goal is mutual understanding before any code. When refining an existing
task, start from it and its accepted task findings in the ledger's newest
reconcile entry.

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
   acceptance criterion will be tested.
   Decisions start empty; reconcile adds the user's review rules there.
3. List every open question that would change what gets built: edge cases,
   scope edges, unknowns, conflicts with existing code, and how "done" is
   judged. Answer what you can from code, docs, and history first. Ask the
   rest in batches until nothing blocking is left.
4. Show the final `task.md` and wait for the user's confirmation.

For a new branch, propose a conventional branch name; the task's folder uses
it. Assets go in `.assets/`, linked from the Assets section; no secrets or
customer data, and prefer PNG or text.

When a PR is opened, its description is generated from `task.md`. Then
`task.md` is cut down to the PR link, any clarifications the description
lacks, and the Decisions and Assets sections.
