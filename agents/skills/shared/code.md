## Code

The repository's own guidance and established patterns win over these rules.

- When making technical decisions, prioritize correctness, simplicity, robustness, scalability, and long-term maintainability over implementation effort, unless the user explicitly asks for the quickest or lowest-cost solution.
- Preserve the existing coding style unless there is a clear reason to change it.
- Keep changes focused on the request. Reshaping the code the request is about is in scope; unrelated refactors and drive-by improvements are not.
- When fixing a bug, first reproduce it in an end-to-end scenario that closely matches how an end user experiences it. Base the fix on the reproduced behavior.
- Avoid duplicating logic, component structure, or styles. Prefer reusage. Extract shared code when duplication is intentional and likely to be maintained together, but do not introduce unnecessary abstractions for one-off cases.
- Prefer the platform, framework, or library feature over reimplementing it.
- Add comments only for a constraint the code can't show, or for API documentation following project conventions (e.g. JSDoc). Don't restate the code, explain an approach the code should show, or narrate earlier versions, rejected alternatives, or why the code changed.
- Update documentation only when needed to keep it accurate or explain relevant usage. Keep it high-level: don't log every fix, explain internals, or over-explain.

### Structure

- Follow the existing structure of the project. These rules are the default for new projects or areas without a clear convention.
- Organize code by feature, not by file type. A feature folder holds everything it needs: UI, state, logic, data access, types, and tests.
- Code used by only one feature stays inside that feature. Code shared by several features can live at the root (e.g. `ui/`, `utils/`) or in a common parent folder.
- Dependencies point one way: `app` -> `features` -> shared (`ui`, `lib`, `utils`). Shared code never depends on features.
- Features don't use another feature's internals. Use only what the feature exposes as its public API, or move the shared part out.
- `ui/` holds presentational, stateless components: inputs in, events out. No data fetching, business logic, or app state.
- `utils/` holds small, pure, generic functions with no domain knowledge. Feature-specific helpers stay inside their feature.
- Keep tests next to the code they test when the platform allows it. Otherwise, mirror the source structure in the test folder.
- Match the project's existing naming style for folders and files (e.g. `PascalCase` in Swift, `kebab-case` in many web projects). For new projects, use the platform's most common convention.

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

### Before writing or changing code

- Search for existing code that already does what you need (UI components, logic, utils, types). Reuse or extend it instead of creating a near-duplicate.
- Check whether the current design still fits the new requirements. If it doesn't, reshape it (generalize, merge, replace) instead of adding a special case, flag, wrapper, or parallel path on top. Aim for code that looks as if it had been designed for today's requirements from the start.
- Decide where the code belongs before writing it.
- If code you touch is now in the wrong place, duplicated, or needed by more than one feature, move or refactor it as part of the change. Suggest restructures beyond the code your change touches instead of doing them.
- After the change, remove anything left unused (exports, files, styles, tests).
- Before finishing, check `git diff --stat`. A bug fix or feedback change that adds more lines than it removes needs a reason. Fewer lines isn't the goal by itself; don't cram code to shrink a diff.

### Dependencies and testability

- Keep business logic in plain functions or classes that don't depend on the UI framework or I/O.
- Use ports and adapters (hexagonal architecture) at I/O boundaries: network, storage, auth, time, randomness, platform APIs. Define an interface (or protocol) for what the feature needs, implement it in an adapter, and inject it (e.g. constructor, function params, props, or environment).
- In tests, swap adapters for simple in-memory fakes instead of mocking modules or internals.
- Don't add interfaces around pure logic or internal code. Abstractions should enable testing or swapping, not add ceremony.

### Testing

- Follow the platform's best practices and official guides for structure and testing.
- Test behavior the way a user experiences it, not implementation details. Interact with the UI like a user and find elements by what they see, such as roles, labels, or text (e.g. React Testing Library with `user-event`, or XCUITest with accessibility labels).
- Don't assert on internal state, private functions, or view structure. A refactor that keeps behavior the same should not break tests.
- Mock only at the edges (adapters, network), never the code under test.
- If something is hard to test this way, treat it as a design problem and fix the structure, not the test.
- New or changed behavior comes with tests that check it the way a user would. Every acceptance criterion in the task has a test, or a named manual check when it can't be automated.
- Add a regression test when a bug fix changes real behavior that could break again. Skip it for small tweaks or changes that don't affect behavior.
- Prefer extending an existing test over adding one that duplicates its coverage. Adapt an existing test only when its original purpose and assertions remain.
- Refactors keep existing tests passing unchanged and don't add new ones.
- When you add or edit a test, briefly remove or reverse the behavior it covers, confirm the test fails, then restore the code exactly. Drop or rework a test that still passes.
