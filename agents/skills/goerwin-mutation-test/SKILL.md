---
name: goerwin-mutation-test
description: Mutation-test the tests of a change, a set of folders or files, or the whole repo, reporting behavior no test protects and tests that are noise. Use only when explicitly invoked.
argument-hint: "[change | paths | repo]"
disable-model-invocation: true
---

# Goerwin Mutation Test

Check whether the tests protect the code's behavior. Only report; change tests
only when the user asks.

## Choose the scope first

Read the scope from the user's request before anything else:

- **Change** (default, or "my changes", "this branch"): the code changed since
  the [base](#base), as in [Scope](#scope).
- **Paths** (folders, files, or a feature by name): all non-test code in them.
- **Repo** ("whole repo", "the project", "everything"): all non-test source
  code, skipping generated, vendored, and config files.

If the request is unclear, ask. Findings use the Tests area: a survivor that
needs an assertion, or a test that's bloat. When done, append your pass with its
[tables](#tables) to the ledger as in [Writing](#writing), with the chosen
scope as `scope`.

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

[Include: base.md](../shared/base.md)

[Include: mutation.md](../shared/mutation.md)

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: standards.md](../shared/standards.md)

[Include: findings.md](../shared/findings.md)

[Include: storage.md](../shared/storage.md)
