---
name: goerwin-mutation-test
description: Mutation-test the tests of a change, a set of folders or files, or the whole repo, and report the behavior no test protects and the tests that are noise. Reports only; restores every mutated file. Use only when the user asks for mutation testing or whether the tests really catch bugs, by name or in plain words.
argument-hint: "[change | paths | repo]"
---

# Goerwin Mutation Test

Check whether the tests protect the code's behavior by injecting plausible
bugs (mutants) and seeing which tests fail. A mutant that survives is behavior
no test protects; a test that kills no mutant is likely noise. Only report;
restore every mutated file and never keep changes.

## Scope

Read the scope from the user's request first, and ask when it's unclear:

- **Change** (default, or "my changes", "this branch"): the non-test lines
  changed since the base: the merge base with the PR's base branch, or with
  the remote default branch when there's no PR (run `git fetch` first). When
  you're on the default branch, that's the unpushed commits, or the commits
  the user names. Run the tests the change adds or edits, plus the existing
  tests for the touched modules. Pick 5 to 20 mutants.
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

- Stop when there are uncommitted changes (`git status --porcelain`), so
  every mutated file can be restored from git.
- Run the scoped tests twice on unmodified code. They must pass both times;
  when they fail or flake, stop and report that instead.
- Don't run this while another agent is editing the same checkout. Never
  commit or stash while a mutant is applied.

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
which tests) or **survived**, then restore the file with `git restore FILE`.
Run the full suite on survivors before reporting them, since coverage
elsewhere counts. When done, confirm `git status` shows no changes.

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

## Report

Start with the score and a one-line assessment, then list the findings, most
important first. Each one has a number, a short title, a severity (high,
medium or low), the location, the assertion to add or the test to remove or
merge, and the mutants to rerun once it's fixed. After the findings, add:

~~~md
## Mutants

Score: 9/11 killed (2 equivalent skipped)

| # | Location | Mutation | Result | Killed by |
| --- | --- | --- | --- | --- |
| M1 | `src/cart.ts:42` | `>` to `>=` | survived | |
| M2 | `src/cart.ts:57` | drop discount call | killed | `applies discount` |

## Tests

| Test | Kills | Unique kills |
| --- | --- | --- |
| `applies discount` | M2, M5 | M2 |
| `renders cart` | none | none |
~~~

End by asking which findings to fix.

[Include: code.md](../shared/code.md)
