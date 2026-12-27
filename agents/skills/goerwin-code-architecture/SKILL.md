---
name: goerwin-code-architecture
description: Review a codebase or folder for structure, dependency direction, duplication, hacky or unused code, and other design risks, and report the findings. Never fixes. Use only when the user asks for an architecture review or audit of existing code, by name or in plain words, not for a normal code review or refactor.
argument-hint: "[folder]"
---

# Goerwin Code Architecture

Review existing code for refactoring opportunities, duplication, hacky
implementations, unused code, poor design decisions, and other risks that make
it unstable or fragile. Only report; never change code.

1. Pick the scope: the folder or area the user named, or else the whole
   repository. When that's too large, start with the highest-impact areas and
   say what you left out.
2. Map the folder structure, entry points, and existing conventions before
   judging anything. Read the repository's `AGENTS.md`,
   `.github/copilot-instructions.md`, and `.github/instructions/*`. Respect
   the architecture the project already uses instead of replacing it with a
   different style.
3. Look for the [issues](#issues), plus:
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
4. Verify each finding against the code before reporting it.

## Report

Start with a one-line assessment, then list the findings, most important
first. Each one has a number, a short title, a severity, every affected path,
the evidence, and a brief root-cause fix. Severity is high (breaks behavior or
keeps causing bugs), medium (worth fixing soon), or low (minor or optional).
Don't pad: when an area is clean, say so. End by asking which findings to fix.

## Issues

- **Bugs:** broken edge cases and missing behavior.
- **Design:** code that's needlessly complex, hard to follow, or poorly
  structured when a simpler shape would do; departures from established
  patterns that harm correctness or maintenance; reimplemented platform,
  framework, or library features. Show the alternative that removes code.
- **Testability:** logic that reaches an
  [edge](#dependencies-and-testability) directly (calls `fetch`, reads
  `Date.now()` or `process.env`, builds an SDK client) instead of taking it
  as a dependency, so a test would have to mock modules or hit the real
  thing. Show the injected shape.
- **Duplication:** logic, components, or styles repeated instead of reused.
- **Workarounds:** fixes that hide a cause (sleeps, retries, casts,
  suppressions, special cases), or test-only changes that force a pass.
- **Hardcoded values** that should adapt or come from one source: fixed sizes
  where a fluid layout fits, repeated magic numbers, and literals that bypass
  the project's design tokens, theme, config, or constants (colors, spacing,
  breakpoints, URLs, limits, timeouts). Leave clear one-off values alone.
- **AI slop:** code that adds nothing or exists only because of an earlier
  pass, such as compatibility shims, fallbacks, aliases, or dual paths for old
  behavior that nothing uses; comments that break the [code rules](#code).
- **Docs:** docs that break the [code rules](#code), contradict the code, or
  are left for removed features.
- **Tests:** tests that break the [testing rules](#testing): they duplicate
  coverage, check implementation details, or wouldn't fail when their
  behavior breaks. Missing coverage for important behavior.

Skip formatting, speculation, praise, and generated files.

## Structure

The project's existing structure wins. These rules are the default for new
projects or areas without a clear convention.

- Organize code by feature, not by file type. A feature folder holds
  everything it needs: UI, state, logic, data access, types, and tests.
- Code used by only one feature stays inside that feature. Code shared by
  several features can live at the root (e.g. `ui/`, `utils/`) or in a common
  parent folder.
- Dependencies point one way: `app` -> `features` -> shared (`ui`, `lib`,
  `utils`). Shared code never depends on features.
- Features don't use another feature's internals. Use only what the feature
  exposes as its public API, or move the shared part out.
- `ui/` holds presentational, stateless components: inputs in, events out. No
  data fetching, business logic, or app state.
- `utils/` holds small, pure, generic functions with no domain knowledge.
  Feature-specific helpers stay inside their feature.
- Keep tests next to the code they test when the platform allows it.
  Otherwise, mirror the source structure in the test folder.
- Match the project's naming style for folders and files (e.g. `PascalCase`
  in Swift, `kebab-case` in many web projects). For new projects, use the
  platform's most common convention.

Example (names and casing are only a guide):

```
app/          # entry point, navigation, dependency wiring
features/
  calendar/   # UI, state, logic, and tests for the calendar
  settings/
ui/           # shared presentational components (Button, Card...)
lib/          # adapters for external services (api, storage, auth)
utils/        # small generic helpers (date, format...)
```

[Include: code.md](../shared/code.md)
