---
name: goerwin-architecture
description: Review a codebase or folder for structure, dependency direction, duplication, hacky or unused code, and other design risks, added as a pass to the branch's ledger. Use only when explicitly invoked.
argument-hint: "[folder]"
disable-model-invocation: true
---

# Goerwin Architecture

Review the codebase for refactoring opportunities, duplication, hacky
implementations, unused code, poor design decisions, and other risks that make
it unstable or fragile. Only report findings; change code only when the user
asks.

For large codebases, ask for a scope (a folder, feature, or layer) or start
with the highest-impact areas.

[Include: github.md](../shared/github.md)

## Understand the codebase first

Map the folder structure, entry points, and existing conventions before judging
anything. Respect the architecture the project already uses instead of
replacing it with a different style.

## What to look for

Everything under [Issues](#issues), applied to existing code
(pre-existing issues are in scope here), plus these areas:

- **Iteration drift (top priority):** additive patching piled up over many small requests, often by AI. Each step looks fine; together they create debt no single step fixes. Look for near-duplicate helpers or components, parallel ways of doing the same thing, growing special cases and flags, and abstractions that no longer fit their callers. Propose the consolidation or restructure that leaves the codebase as clean as if it had been designed with today's requirements.
- **Structure:** code that breaks the [structure](#structure) or [testability](#dependencies-and-testability) rules. A folder holds code outside its scope (a `Signin` folder with unrelated code, a `Database` folder with business logic), shared code imports from features, features use each other's internals, imports are circular, or a module can't be tested in isolation with fakes only at its edges, which means its boundary is in the wrong place.
- **Unused code:** check indirect usages first (dynamic imports, config files, routes, public exports, scripts, tests).

List every affected path. Then append your pass to the ledger as in
[Writing](#writing), with the reviewed folder as `scope` and
`merge_base: null`.

## Applying fixes

When the user asks, make small, focused changes one finding at a time. Run type
checks, linters, and tests after each change when appropriate; skip them for
documentation-only changes unless the docs are covered by configured checks.

[Include: AGENTS.md#code](../../AGENTS.md#code)

[Include: standards.md](../shared/standards.md)

[Include: findings.md](../shared/findings.md)

[Include: storage.md](../shared/storage.md)
