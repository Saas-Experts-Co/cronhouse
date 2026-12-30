import { cp, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { expectOk, sh, type SuiteCtx } from "./exec.js";

const FIXTURES = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../../testdata/harbor-press");
export const BIN = path.resolve(fileURLToPath(new URL("../../../../dist/cronhouse/bin.js", import.meta.url)));
export const STUBS = path.resolve(fileURLToPath(new URL("../../testdata/stubs", import.meta.url)));

/** Runs the built CLI with a stand-in agent and no network. The agent reads its answers from `<fake>/scripts`. */
export async function standIns(fake: string): Promise<{ bin: string; env: Record<string, string | undefined> }> {
  await mkdir(path.join(fake, "scripts"), { recursive: true });
  const runtime = path.join(STUBS, "runtime.mjs");
  return {
    bin: BIN,
    env: {
      FAKE_DIR: fake,
      CRONHOUSE_CODEX_BIN: runtime,
      CRONHOUSE_CLAUDE_BIN: runtime,
      // Every process is offline from the start, so no test can reach SendGrid or Google.
      NODE_OPTIONS: `--import ${pathToFileURL(path.join(STUBS, "network.mjs")).href}`,
      // Node sets this for tests, and core skips completion review and failure analysis when it is present.
      NODE_TEST_CONTEXT: undefined,
    },
  };
}

const TVAULT_STUB = `#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
const storePath = path.join(process.cwd(), ".tvault-stub.json");
async function load() {
  try { return JSON.parse(await readFile(storePath, "utf8")); }
  catch { return {}; }
}
async function save(data) {
  await mkdir(path.dirname(storePath), { recursive: true });
  await writeFile(storePath, JSON.stringify(data, null, 2) + "\\n", "utf8");
}
const [cmd, name] = process.argv.slice(2);
const store = await load();
if (cmd === "list") {
  for (const key of Object.keys(store)) process.stdout.write(key + "\\n");
  process.exit(0);
}
if (cmd === "set" && name) {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  store[name] = Buffer.concat(chunks).toString("utf8");
  await save(store);
  process.exit(0);
}
if (cmd === "get" && name) {
  if (!(name in store)) { process.stderr.write("missing " + name + "\\n"); process.exit(1); }
  process.stdout.write(store[name]);
  process.exit(0);
}
if ((cmd === "delete" || cmd === "rm") && name) {
  delete store[name];
  await save(store);
  process.exit(0);
}
process.stderr.write("usage: tvault-stub list|set|get|delete\\n");
process.exit(1);
`;

export async function writeVaultStub(dir: string): Promise<string> {
  const file = path.join(dir, "tvault-stub.mjs");
  await writeFile(file, TVAULT_STUB, "utf8");
  return file;
}

export function fixturePath(...parts: string[]): string {
  return path.join(FIXTURES, ...parts);
}

export async function setupHarborWorld(ctx: SuiteCtx): Promise<void> {
  await cp(fixturePath("responses"), path.join(ctx.env!.FAKE_DIR!, "scripts"), { recursive: true });
  expectOk(await sh(ctx, ["init", "--force", "--runtimes", "codex"]), "init");

  const vaultStub = await writeVaultStub(ctx.home);
  ctx.vaultStub = vaultStub;
  expectOk(await sh(ctx, ["config", "set", "vault.bin", vaultStub]), "config set vault.bin");

  expectOk(
    await sh(ctx, [
      "user",
      "create",
      "--email",
      "jasen@harbor.example",
      "--slug",
      "jasen",
      "--name",
      "Jasen",
      "--role",
      "owner",
    ]),
    "user create jasen",
  );
  expectOk(
    await sh(ctx, [
      "user",
      "create",
      "--email",
      "mara@harbor.example",
      "--slug",
      "mara",
      "--name",
      "Mara",
      "--role",
      "operator",
    ]),
    "user create mara",
  );

  expectOk(
    await sh(ctx, [
      "project",
      "create",
      "--name",
      "Harbor Press",
      "--slug",
      "harbor-press",
      "--description",
      "A small newsletter publisher.",
    ]),
    "project create",
  );
  expectOk(
    await sh(ctx, [
      "project",
      "update",
      "harbor-press",
      "--instructions",
      "Write short internal notes. Do not call external APIs. Do not invent SKUs, ticket IDs, or event IDs.",
    ]),
    "project instructions",
  );

  for (const rel of ["stock.csv", "events.json", "tickets.json", "style.md", "brief.md"]) {
    expectOk(
      await sh(ctx, ["asset", "put", "harbor-press", rel, "--file", fixturePath(rel)]),
      `asset put ${rel}`,
    );
  }

  expectOk(await sh(ctx, ["channel", "create", "--slug", "editorial", "--label", "Editorial"]), "channel editorial");
  expectOk(await sh(ctx, ["channel", "create", "--slug", "ops", "--label", "Ops"]), "channel ops");
  for (const kind of ["proposalApproval", "runSucceeded", "runFailed", "needsIntervention"]) {
    expectOk(
      await sh(ctx, [
        "channel",
        "notices",
        "set",
        "ops",
        "--kind",
        kind,
        "--mode",
        "selected_users",
        "--user",
        "jasen",
      ]),
      `ops notice ${kind}`,
    );
  }
  expectOk(
    await sh(ctx, ["channel", "notices", "set", "ops", "--kind", "outcomeReport", "--mode", "everyone"]),
    "ops outcome notice",
  );

  for (const [slug, label] of [
    ["weekly", "Weekly"],
    ["hitl", "HITL"],
    ["inventory", "Inventory"],
  ] as const) {
    expectOk(await sh(ctx, ["tag", "create", "--slug", slug, "--label", label]), `tag ${slug}`);
  }

  expectOk(
    await sh(ctx, [
      "agent",
      "create",
      "--name",
      "Researcher",
      "--slug",
      "researcher",
      "--runtime",
      "codex",
      "--model",
      "gpt-5.6-luna",
      "--instructions",
      "Use the named skill and the staged files. Quote fixture IDs. Do not invent rows.",
    ]),
    "agent researcher",
  );
  expectOk(
    await sh(ctx, [
      "agent",
      "create",
      "--name",
      "Editor",
      "--slug",
      "editor",
      "--runtime",
      "codex",
      "--model",
      "gpt-5.6-luna",
      "--instructions",
      "Short internal copy. Follow style.md when it is attached.",
    ]),
    "agent editor",
  );

  for (const skill of ["stock-check", "listing-review", "ticket-group"]) {
    expectOk(
      await sh(ctx, [
        "skill",
        "create",
        "--slug",
        skill,
        "--name",
        skill,
        "--dir",
        fixturePath("skills", skill),
        "--runtime",
        "codex",
      ]),
      `skill ${skill}`,
    );
  }

  const doctor = expectOk<{ codex: { found: boolean } }>(await sh(ctx, ["doctor"]), "doctor");
  ctx.codexFound = Boolean(doctor.codex?.found);
}
