## Review

Review the change against its task in one blind pass. Don't read
`TASK/reviews/`, `TASK/triage.md`, PR comments, or other reviewers' output,
and don't change the code, the task, or GitHub. The only thing you write is
your review file. You are the only reviewer; never start other agents.

1. Read the repository's `AGENTS.md`, `.github/copilot-instructions.md`,
   `.github/instructions/*`, and any docs they point to. When that guidance
   contradicts the code's established patterns, follow the code and note the
   conflict.
2. Diff from the [base](#base). Read each changed file in full, plus its
   callers and tests.
3. Look for the [issues](#issues) and run the [probes](#probes). Reproduce
   bugs and run focused checks when that's what establishes a finding.
4. Claim a [review file](#review-files) and write the pass there.

## Issues

Report the issues the author would likely act on, by area:

- **Bugs:** bugs, broken edge cases, missing behavior, and regressions the
  change introduces.
- **Design:** code that's needlessly complex, hard to follow, or poorly
  structured when a simpler shape would do; departures from established
  patterns that harm correctness or maintenance; reimplemented platform,
  framework, or library features. Also additive patching: a special case,
  flag, wrapper, or parallel path bolted onto code that should have been
  reshaped, or code the change made redundant but left in place. Show the
  alternative that removes code.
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
  behavior when the change isn't a real migration; comments that break the
  [code rules](#code).
- **Docs:** docs that break the [code rules](#code) or are left for removed
  features; a PR description, changeset, README, or JSDoc default that
  contradicts the code, or omits removed or renamed exports or changed
  defaults; missing release metadata the repository requires.
- **Tests:** tests that break the [testing rules](#testing): they duplicate
  coverage, check implementation details, or wouldn't fail when their
  behavior breaks. Fixtures that match the library's defaults, or assertions
  on a stand-in (a count, a class) instead of the outcome. Missing coverage
  for a requirement, acceptance criterion, or new behavior, or a missing
  regression test, including for siblings of the same contract.

Skip formatting, pre-existing issues, speculation, praise, generated
snapshots, and anything a task Decision allows, unless it breaks behavior.

## Probes

- **Public surface:** every accepted option, parameter, and type member works
  in every branch; otherwise it shouldn't be in the type.
- **Precedence:** default < inherited or contextual config < explicit caller
  value, including `false`.
- **Inputs:** `0`, `''`, empty collections, out-of-bounds values, and very
  small and large sizes.
- **Lifecycle:** start and stop mid-action; repeat or reorder calls, including
  several at once; cleanup, and work that never finishes.
- **Paired values:** when one value of a pair changes (foreground and
  background, a token and its fallback), the other follows; every referenced
  constant, token, or config key exists.
- **Promises:** every claim in docs and types holds in combination, not just
  one case at a time.
- **CI:** workflow triggers are limited to trusted actors, and jobs get only
  the permissions they need.

### UI probes

Only when the change renders UI:

- **State:** state set on a container (disabled, invalid, size) reaches every
  composed part, including hidden or native ones, and a consumer's class or
  style still beats the component's own.
- **Composition:** nest an instance inside itself, put a slot inside a
  wrapper, swap child order, and try primitive children. Queries and handlers
  stop at the nearest instance, and context doesn't leak.
- **Interaction:** decide who owns each press when controls nest, content is
  portaled, or input is a drag, long press, keyboard, or programmatic click.
  One action fires each handler once; hover-only behavior is limited to
  devices that hover.
- **Layout:** intrinsic sizing keywords, content larger than the viewport, and
  narrow viewports.
- **Environment:** SSR, hydration, RTL, touch, keyboard, and pointer. Styling
  reaches portaled content, and a reduced-motion path still fires the events
  the normal path waits on.
- **Accessibility:** names reach the focusable element, focus moves somewhere
  sensible on close, closed content can't be operated, and text and icons meet
  contrast.
