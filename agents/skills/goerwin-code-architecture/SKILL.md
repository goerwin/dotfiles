---
name: goerwin-code-architecture
description: Review a codebase or folder for structure, dependency direction, duplication, hacky or unused code, and other design risks, and report the findings. Never fixes. Use only when the user asks for an architecture review or audit of existing code, by name or in plain words, not for a normal code review or refactor.
argument-hint: "[folder]"
---

# Goerwin Code Architecture

Review existing code and report what makes it harder to understand, change, or
trust than it needs to be. Aim for the least code and the simplest structure
that do the job, as if designed for today's requirements. Only report; never
change code.

1. Pick the scope: the area the user named, or else the whole repository. When
   that's too large, start with the files that change most in git history and
   say what you left out.
2. Learn the project before judging it: `AGENTS.md`,
   `.github/copilot-instructions.md`, `.github/instructions/*`, entry points,
   and conventions. They win over the [defaults](#defaults), but
   over-organization is a finding even when it's the convention.
3. Look for the [issues](#issues) and verify each one against the code. Report
   only those with a concrete case of what they break or make harder.

## Issues

- **Iteration drift (top priority):** patches piled up over many small
  requests, often by AI: near-duplicates, parallel ways of doing the same
  thing, growing flags and special cases, abstractions that no longer fit
  their callers. Propose the consolidation, not another patch.
- **Structure:** related code scattered across folders, unrelated code sharing
  one, circular imports, or dependencies that break the defaults. Prefer an
  existing folder or a merge over a new folder.
- **Over-organization:** single-file folders, deep nesting, files that only
  re-export, or code split so finely that following one flow means opening
  many files. Skip layouts a framework requires.
- **Naming:** files, folders, features, models, or functions with vague,
  misleading, outdated, or inconsistent names. Give the new name, skip matters
  of taste, and point out costly renames (public APIs, stored data).
- **Reuse:** repeated logic, components, or styles, and reimplemented
  platform or library features. A shared helper can take options for
  variations of one job; split it when they switch between different jobs.
- **Testability:** business logic mixed into UI, handlers, or I/O instead of
  pure functions, hidden shared state, unexpected mutation, or
  [edges](#dependencies-and-testability) reached directly. A pure function
  private to its file is an implementation detail, tested through the code
  that uses it. Flag exports that exist only for tests.
- **AI slop:** code that adds nothing: options no caller uses, pass-through
  wrappers, generic helpers exported for reuse with one caller, shims and
  fallbacks for old behavior, errors swallowed or only rethrown, comments that
  restate the code, and checks for cases that can't happen (first confirm the
  value can't come from outside, such as user input or the network).
- **Unused code:** check indirect usages first (dynamic imports, config,
  routes, public exports, scripts).
- **Workarounds:** sleeps, retries, casts, suppressions, or special cases that
  hide a cause, and test-only changes that force a pass.
- **Hardcoded values** that should adapt to the layout or come from the
  project's design tokens, config, or constants. Leave clear one-offs alone.
- **Docs:** docs that contradict the code, or explain implementation details
  instead of the high level: what it does, why, and how to use it. Propose
  what to cut, but keep the reasons and constraints the code can't show.
- **Bugs and tests:** broken edge cases, tests that break the
  [testing rules](#testing), and important behavior without coverage.

"Less code" means source code. Don't flag tests for being long or repetitive,
only for real problems: they break the testing rules, can't fail, or are flaky.

Skip formatting, speculation, and generated files.

## Defaults

For new projects or areas without a clear convention:

- Use the fewest folders and files that keep the code easy to find. Start
  flat, and add a folder only when it groups several related files.
- Organize by feature, not by file type. A feature holds its own UI, state,
  logic, data access, types, and tests. Code used by one feature stays in it.
- Dependencies point one way: `app` -> `features` -> shared. Features use each
  other only through what they expose.
- Shared code, only when needed: `ui/` for stateless presentational
  components, `lib/` for adapters to external services, `utils/` for small
  pure functions with no domain knowledge.

### Dependencies and testability

- Keep business logic in plain functions or classes that don't depend on the
  UI framework or I/O.
- The edges are what reaches outside the process or changes between runs:
  network, storage, file system, child processes, auth, time, randomness,
  environment variables and config, platform APIs, and third-party SDKs or
  services. Define an interface for what the code needs from an edge,
  implement it in an adapter, and inject it (constructor, function params,
  props, context, or environment). Wire the real adapters at the entry point.
  In small scripts, passing a plain function or value is enough; skip the
  interface and adapter.
- In tests, swap adapters for simple in-memory fakes instead of mocking
  modules or internals.
- Don't add interfaces around pure logic, internal code, or pure libraries
  (e.g. date or collection helpers). Abstractions should enable testing or
  swapping, not add ceremony.

### Testing

- Test behavior the way a user experiences it, finding elements by what they
  see (roles, labels, text). Don't assert on internal state, private
  functions, or view structure.
- Fake only at the [edges](#dependencies-and-testability), never the code
  under test. Something that's hard to test this way is a design problem.

## Report

Start with a one-line assessment, then list the findings, most important
first. Each one has a number, a short title, a severity, every affected path,
the evidence, and a brief root-cause fix. Severity is high (breaks behavior or
keeps causing bugs), medium (worth fixing soon), or low (minor or optional).
A fix that adds folders, layers, or files must say what concrete problem it
solves. Don't pad: when an area is clean, say so.

Rank only what you confirmed, by running it or by reading code that shows every
step. When a finding depends on how a shell, language, framework, or service
behaves, reading isn't enough: run a small example. What you couldn't confirm
goes in a short "Not confirmed" list after the findings, without a severity,
saying how to check it. A wrong finding at the top costs the user more than a
missing one.

End by asking which findings to fix.
