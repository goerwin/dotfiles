---
name: goerwin-mutation-test
description: Mutation-test the tests of a change, a set of folders or files, or the whole repo, and report the behavior no test protects and the tests that are noise. Reports only; breaks the code in a temporary copy, never in the user's checkout. Use only when the user asks for mutation testing or whether the tests really catch bugs, by name or in plain words.
argument-hint: "[change | paths | repo]"
---

# Goerwin Mutation Test

Check whether the tests protect the code's behavior by injecting plausible
bugs (mutants) and seeing which tests fail. A mutant that survives is behavior
no test protects; a test that kills no mutant is likely noise. Only report:
the user's checkout stays exactly as it was.

## Scope

Read the scope from the user's request first, and ask when it's unclear:

- **Change** (default, or "my changes", "this branch"): the non-test lines
  changed since the base, including uncommitted edits and new files. The base
  is the merge base with the PR's base branch, or with the remote default
  branch when there's no PR (run `git fetch` first). When you're on the
  default branch, that's the unpushed and uncommitted work, or the commits the
  user names. Run the tests the change adds or edits, plus the existing tests
  for the touched modules. Pick 5 to 20 mutants.
- **Paths** (folders, files, or a feature by name): all non-test code in
  them.
- **Repo** ("whole repo", "the project", "everything"): all non-test source
  code, skipping generated, vendored, and config files.

For paths and repo, pre-existing code is in scope. Split the scope into
modules (feature folders, packages, or files in small projects) and run the
tests that cover each one, with 5 to 20 mutants per module focused on logic,
branches, and validation. For a slow suite or many modules, show the module
list and a time estimate and ask before starting.

If the project already configures a mutation tool (Stryker, mutmut,
cargo-mutants, PIT), you may use it, limited to the scope. Don't install one
without asking.

## Setup

- Copy the checkout to a temporary folder, with its uncommitted work and
  installed dependencies (`cp -Rc` is nearly free on a Mac), and do everything
  below there. That keeps the user's work safe even if a run crashes, so
  uncommitted changes are no reason to stop.
- Don't run git commands that write in the copy: when the checkout is a
  linked worktree, the copy shares its index and branch.
- Check that the tests load the code from the copy: break something obvious
  and see them fail. Links or absolute paths can lead back to the checkout.
- Run the scoped tests twice on unmodified code. A test that fails either time
  would fake kills, so find out why and make it the first finding, then
  continue: reset what it leaves behind before each run, or leave it out.
  Stop only when the tests that remain are too few to judge the code.

## Mutants

Each mutant is a bug the author could realistically write, applied one at a
time:

- **Remove:** delete a branch, call, side effect, or validation, or return
  early.
- **Reverse:** negate a condition, swap branches, flip a default.
- **Boundaries:** `<` to `<=`, off by one, drop an empty, null, or error case.
- **Values:** return a constant, drop a field, swap arguments, swallow an
  error, or skip an `await`.

Mutants must compile and type-check. Skip equivalent mutants (no observable
difference) and mutants in logging, types, or comments.

## Run

For each mutant: apply it, run the scoped tests, record **killed** (and by
which tests) or **survived**, then put the original file back. Run the full
suite, including suites with their own command, on survivors before reporting
them, since coverage elsewhere counts. When done, delete the copy and confirm
that `git status` in the checkout is the same as before.

## Judge

- **Survivor:** confirm the behavior is observable to a caller; if not, the
  mutant is equivalent, so drop it. Otherwise report the missing assertion.
- **Test that kills nothing:** likely bloat. Check whether it covers behavior
  outside the scope first. Hand-picked mutants are a sample: call a test bloat
  only when mutants covered the code it tests, otherwise say "no kills among
  sampled mutants".
- **Test whose kills another test already makes:** a candidate to merge into
  that test.
- **Kills only through mock call counts, snapshots, or private state:** the
  test is coupled to implementation details, not behavior.

Suggest tests that follow the project's own guidance and style. They check
what a caller or user can observe, and replace only what's outside the process
(network, storage, time) with simple fakes. Prefer extending an existing test
over adding one. Try each suggestion in the copy: it has to pass on the
original code and fail on its mutants.

## Report

Start with the score and a one-line assessment. When there were uncommitted
changes, say that they were included. Then list the findings, most important
first. Each one has a number, a short title, a severity (high, medium or low),
the location, the assertion to add or the test to fix, remove or merge, and
the mutants to rerun once it's fixed. Keep each to a few lines. After the
findings, list only the mutants that survived:

~~~md
## Survivors

Score: 9/11 killed (2 equivalent skipped)

| # | Location | Mutation |
| --- | --- | --- |
| M1 | `src/cart.ts:42` | `>` to `>=` |
| M7 | `src/cart.ts:63` | drop the empty cart check |
~~~

End by asking which findings to fix.
