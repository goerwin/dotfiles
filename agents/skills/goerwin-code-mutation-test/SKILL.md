---
name: goerwin-code-mutation-test
description: Mutation-test the tests of a change, a set of folders or files, or the whole repo, adding a pass to the branch's code ledger with behavior no test protects and tests that are noise. Reports only. Use only when explicitly invoked.
argument-hint: "[change | paths | repo]"
disable-model-invocation: true
---

# Goerwin Code Mutation Test

Check whether the tests protect the code's behavior. Only report, as a pass in
the current branch's `code-ledger.md`; restore every mutated file and never
keep changes. `goerwin-code-reconcile` decides the findings and
`goerwin-code-address` applies the accepted ones.

## Choose the scope first

Read the scope from the user's request before anything else:

- **Change** (default, or "my changes", "this branch"): the code changed since
  the [base](#base), as in [Scope](#scope).
- **Paths** (folders, files, or a feature by name): all non-test code in them.
- **Repo** ("whole repo", "the project", "everything"): all non-test source
  code, skipping generated, vendored, and config files.

If the request is unclear, ask. Once it's chosen, draft your pass as in
[Pass entries](#pass-entries) with
`--skill goerwin-code-mutation-test --scope PATHS` (`.` for a change or the
repo). Findings use the Tests area: a survivor that needs an assertion, or a
test that's bloat. When done, append your pass with its [tables](#tables) to
`code-ledger.md` as in [Writing](#writing), and end with the next step:
`goerwin-code-reconcile`.

[Include: base.md](../shared/base.md)

## Mutation check

Inject plausible bugs (mutants) into the changed code and see which tests
fail. A mutant that survives is behavior no test protects; a test that kills
no mutant is likely noise.

### Scope

Mutate only changed, non-test lines since the [base](#base). Run the tests the
change adds or edits, plus the existing tests for the touched modules.

### Setup

- Run the scoped tests twice on unmodified code. They must pass both times; if
  they fail or flake, stop and report that instead.
- Save `git status` and `git diff` output, and copy each file to
  `/tmp/mutation/` before you first mutate it. Never commit, stash, or reset
  while mutants are applied.
- Don't run this while another agent is editing the same checkout.

### Mutants

Pick 5 to 20 mutants on the changed lines, each a bug the author could
realistically write, applied one at a time:

- **Remove:** delete the new branch, call, side effect, or validation, or
  return early.
- **Reverse:** negate a condition, swap branches, flip a default.
- **Boundaries:** `<` to `<=`, off by one, drop an empty, null, or error case.
- **Values:** return a constant, drop a field, swap arguments, swallow an error
  or skip an `await`.

Mutants must compile and type-check. Skip equivalent mutants (no observable
difference) and mutants in logging, types, or comments.

If the project already configures a mutation tool (Stryker, mutmut,
cargo-mutants, PIT), you may use it limited to the changed files or lines.
Don't install one without asking.

### Run

For each mutant: apply it, run the scoped tests, record **killed** (and by
which tests) or **survived**, then restore the file from `/tmp/mutation/`. Run
the full suite on survivors before reporting them, since existing coverage
elsewhere counts. When done, confirm `git status` and `git diff` match the
saved output exactly.

### Judge

- **Survivor:** confirm the behavior is observable to a caller; if not, the
  mutant is equivalent, so drop it. Otherwise report the missing assertion.
- **Test that kills nothing:** likely bloat. Check whether it covers behavior
  outside the diff before you call it bloat.
- **Test whose kills another test already makes:** candidate to merge into
  that test.
- **Kills only through mock call counts, snapshots, or private state:** the
  test is coupled to implementation details, not behavior.

Each finding names the assertion to add, or the test to remove or merge, and
the mutants to rerun once it's fixed.

### Tables

After the findings, the pass adds:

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


## Wider scopes

For paths and repo scopes, these rules replace [Scope](#scope) and the mutant
count in [Mutants](#mutants), and pre-existing issues are in scope:

- Split the scope into modules (feature folders, packages, or files in small
  projects). Run the tests that cover each module.
- If the project configures a mutation tool, run it on the scope. If not,
  recommend the platform's standard tool and ask before installing it. Without
  one, mutate by hand: 5 to 20 mutants per module, focused on logic, branches,
  and validation.
- For a slow suite or many modules, show the module list and a time estimate
  and ask before starting. Go module by module and report each one.
- Hand-picked mutants are a sample. Call a test bloat only when mutants
  covered the code it tests; otherwise report "no kills among sampled
  mutants".

[Include: code.md](../shared/code.md)

[Include: standards.md](../shared/standards.md)

[Include: findings.md](../shared/findings.md)

[Include: storage.md](../shared/storage.md)
