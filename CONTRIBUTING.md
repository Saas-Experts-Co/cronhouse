# Contributing

## Setup

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm build
```

Use pnpm and Node 22.13+. `pnpm build` writes `dist/core`, `dist/proxy`, and the CLI at `dist/cronhouse/bin.js`. After that, `pnpm crh` runs it. `pnpm link:local` puts `crh` and `cronhouse` on PATH so a terminal uses that same file after every rebuild. The [README](README.md#install-cronhouse) has the install command for the current release.

## Rules

- JSON files are the source of truth. The index is search only.
- CLI commands call `@cronhouse/core`. Do not talk to the filesystem from the CLI except through the library.
- End-user copy describes intent, not tables or queues.

## Tests

Every test is end to end. It runs the real CLI, or calls the proxy over HTTPS. Don't add unit tests or tests that import product code. To test an internal function, use the command or route that reaches it.

When you add or change a command, extend the harness in [`packages/cli/src/scenarios/exec.ts`](packages/cli/src/scenarios/exec.ts). The harness runs the real CLI against a temporary home. Cover the happy path, the failures, and any flag that changes behavior. Then read the resulting files and database rows directly, because CLI output alone doesn't prove the change was saved. The target is at least 95% line coverage per package, reached only through these tests. The cases live in [`packages/cli/src/scenarios/matrix`](packages/cli/src/scenarios/matrix), and most run twice: once natively and once through the daemon with `--url`. A new command or route without a case fails the inventory test.

| Command | What it runs |
| --- | --- |
| `pnpm test` | Every command case and the Harbor Press scenarios, with stand-in agents. No accounts needed. |
| `pnpm coverage` | The command cases again, then the 95% line check for each package. |
| `pnpm test:harbor` | Only the Harbor Press scenarios: a small publisher's tasks from start to finish, with prebuilt agent answers. |

To run a few groups, build first, set `MATRIX_ONLY` to their names (for example `tasks,runs`), and run `pnpm --filter @cronhouse/cli test`. Set `CRONHOUSE_TEST_POSTGRES_URL` to run the PostgreSQL groups against a test server.

## Packages

Change behavior in `packages/core`. Map flags in `packages/cli`. Map HTTPS routes in `packages/proxy/src/routes.ts`. Every route requires a signed-in caller unless it is listed in `public-routes.ts`; do not add to that list without a security review. `pnpm build` writes the runnable CLI to `dist/cronhouse`.
