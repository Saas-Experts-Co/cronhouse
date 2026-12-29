# Contributing

## Setup

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm build
```

Use pnpm. Node 20+. After `pnpm build`, `pnpm crh` runs the local CLI. `pnpm cronhouse` is the same. Users install with `npm install -g cronhouse` and run `crh` (or `cronhouse`).

## Rules

- JSON files are the source of truth. The index is search only.
- Do not add OpenClaw, a gateway, or identifiers named `openclaw`.
- Port BoastOS `apps/api` task logic when it matches a requirement. Do not import BoastOS packages.
- CLI commands call `@cronhouse/core`. Do not talk to the filesystem from the CLI except through the library.
- End-user copy describes intent, not tables or queues.

## Packages

Change behavior in `packages/core`. Map flags in `packages/cli`. Keep `packages/cronhouse` a thin public entry.
