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

### Dependencies and testability

- Keep business logic in plain functions or classes that don't depend on the UI framework or I/O.
- Use ports and adapters (hexagonal architecture) at I/O boundaries: network, storage, auth, time, randomness, platform APIs. Define an interface (or protocol) for what the feature needs, implement it in an adapter, and inject it (e.g. constructor, function params, props, or environment).
- In tests, swap adapters for simple in-memory fakes instead of mocking modules or internals.
- Don't add interfaces around pure logic or internal code. Abstractions should enable testing or swapping, not add ceremony.
