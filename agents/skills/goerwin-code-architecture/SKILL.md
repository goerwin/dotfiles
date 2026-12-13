---
name: goerwin-code-architecture
description: Review a codebase or folder for structure, dependency direction, duplication, hacky or unused code, and other design risks, and save the findings in .task/reviews/. Never fixes. Use only when explicitly invoked.
argument-hint: "[folder]"
disable-model-invocation: true
---

# Goerwin Code Architecture

Review existing code for refactoring opportunities, duplication, hacky
implementations, unused code, poor design decisions, and other risks that make
it unstable or fragile. Only report; never change code.

1. Pick the scope: the folder the user named, or the whole repository. For a
   large codebase, ask for a folder, feature, or layer, or start with the
   highest-impact areas.
2. Stop when there are uncommitted changes outside `.task/`
   (`git status --porcelain -- . ':(exclude).task'`): a review must match a
   commit.
3. Map the folder structure, entry points, and existing conventions before
   judging anything. Read the repository's `AGENTS.md`,
   `.github/copilot-instructions.md`, and `.github/instructions/*`. Respect
   the architecture the project already uses instead of replacing it with a
   different style.
4. Look for the [issues](#issues), with pre-existing code in scope, plus:
   - **Iteration drift (top priority):** additive patching piled up over many
     small requests, often by AI. Each step looks fine; together they create
     debt no single step fixes. Look for near-duplicate helpers or
     components, parallel ways of doing the same thing, growing special cases
     and flags, and abstractions that no longer fit their callers. Propose the
     consolidation that leaves the code as clean as if it had been designed
     for today's requirements.
   - **Structure:** code that breaks the [structure](#structure) or
     [testability](#dependencies-and-testability) rules. A folder holds code
     outside its scope, shared code imports from features, features use each
     other's internals, imports are circular, or a module can't be tested in
     isolation with fakes only at its edges.
   - **Unused code:** check indirect usages first (dynamic imports, config
     files, routes, public exports, scripts, tests).
5. Write the pass to a [review file](#review-files), with `scope` set to the
   reviewed paths and every finding with `status: open`. List every affected
   path.

End with the review file's path, a one-line assessment, and the findings
counted by severity. Suggest the next step: address the findings.

[Include: review.md#issues](../shared/review.md#issues)

[Include: finding.md](../shared/finding.md)

[Include: code.md](../shared/code.md)

[Include: structure.md](../shared/structure.md)
