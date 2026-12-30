import assert from "node:assert/strict";
import { copyFileSync, existsSync, linkSync, readFileSync } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, readlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import postgres from "postgres";
import {
  expectFail,
  expectOk,
  makeTempDir,
  proxyFetch,
  removeTempDir,
  sh,
  shViaProxy,
  startDaemon,
  stopDaemon,
  type CliOut,
  type HttpOut,
  type SuiteCtx,
} from "../exec.js";
import { grepTree } from "../helpers.js";
import { BIN, standIns, STUBS, writeVaultStub } from "../world.js";

export type Pass = "native" | "proxy";
type RunOpts = NonNullable<Parameters<typeof sh>[2]> & { as?: string };

export const PG_URL = process.env.CRONHOUSE_TEST_POSTGRES_URL;
export const OWNER = "root";
export const PASSWORD = "correct-horse-1";

const BLOCK = {
  cronhouse_result: 1,
  status: "success",
  message: "Finished the work.",
  next_action: null as string | null,
  error: null as string | null,
  outcome: { kind: "report", reports: [] as Array<{ path: string; filename: string }> } as Record<string, unknown> | null,
  completion: {
    requirements: [{ requirement: "The task", status: "complete", evidence: "Done" }],
    remaining_work: [] as string[],
  } as Record<string, unknown> | null,
};
/** A runtime result block. Overrides replace whole fields. */
export const block = (over: Record<string, unknown> = {}) => ({ ...BLOCK, ...over });

/** One throwaway home, plus the clients and stubs around it. `run` uses the pass's transport. */
export class World {
  readonly invoked = new Set<string>();
  readonly fetched = new Set<string>();
  private readonly clients = new Set<string>();
  private sqlite: DatabaseSync | undefined;
  private sqliteStmts = new Map<string, ReturnType<DatabaseSync["prepare"]>>();

  private constructor(
    readonly pass: Pass,
    readonly root: string,
    readonly ctx: SuiteCtx,
    private readonly pgSchema: string | null,
  ) {}

  static async open(pass: Pass, opts: { env?: Record<string, string | undefined>; init?: string[] } = {}): Promise<World> {
    assert.ok(existsSync(BIN), "Run pnpm build first. The matrix runs the built CLI.");
    const root = await makeTempDir("cronhouse-");
    const fake = path.join(root, "fake");
    const { bin, env } = await standIns(fake);
    const ctx: SuiteCtx = {
      home: path.join(root, "home"),
      codexFound: false,
      vaultStub: await writeVaultStub(fake),
      bin,
      env: { ...env, ...opts.env },
    };
    let schema: string | null = null;
    const init = ["init", "--runtimes", "codex,claude", ...(opts.init ?? [])];
    if (PG_URL) {
      schema = `t_${path.basename(root).replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
      const admin = postgres(PG_URL, { max: 1, onnotice: () => undefined });
      await admin.unsafe(`CREATE SCHEMA ${schema}`);
      await admin.end();
      const url = new URL(PG_URL);
      url.searchParams.set("search_path", schema);
      init.push("--driver", "postgres", "--postgres-url", url.toString());
    }
    const world = new World(pass, root, ctx, schema);
    await world.local(init);
    await world.local(["user", "create", "--email", "root@test.example", "--slug", OWNER, "--role", "owner", "--password", PASSWORD]);
    return world;
  }

  get home(): string {
    return this.ctx.home;
  }

  async close(): Promise<void> {
    this.sqliteStmts.clear();
    this.sqlite?.close();
    this.sqlite = undefined;
    await stopDaemon(this.ctx);
    if (this.pgSchema) {
      const admin = postgres(PG_URL!, { max: 1, onnotice: () => undefined });
      await admin.unsafe(`DROP SCHEMA ${this.pgSchema} CASCADE`);
      await admin.end();
    }
    await removeTempDir(this.root);
  }

  // Commands

  /** A remote client's home: only the host's certificate, then a session once it signs in. */
  async client(slug: string): Promise<string> {
    const home = path.join(this.root, "clients", slug);
    if (this.clients.has(slug)) return home;
    await startDaemon(this.ctx);
    await mkdir(path.join(home, "certs"), { recursive: true });
    await cp(path.join(this.home, "certs", "proxy.crt"), path.join(home, "certs", "proxy.crt"));
    const email = JSON.parse(await readFile(path.join(this.home, "users", `${slug}.json`), "utf8")).email;
    const out = await shViaProxy(this.ctx, ["auth", "login", "--email", email, "--password", PASSWORD], { clientHome: home });
    expectOk(out, `sign in as ${slug}`);
    this.clients.add(slug);
    return home;
  }

  async token(slug = OWNER): Promise<string> {
    return JSON.parse(await readFile(path.join(await this.client(slug), "session.json"), "utf8")).token;
  }

  async run(argv: string[], opts: RunOpts = {}): Promise<CliOut> {
    this.invoked.add(leafOf(argv));
    const { as, ...rest } = opts;
    if (this.pass === "native" && !as) return sh(this.ctx, argv, rest);
    return shViaProxy(this.ctx, argv, { ...rest, clientHome: await this.client(as ?? OWNER) });
  }

  async ok<T = any>(argv: string[], opts: RunOpts = {}): Promise<T> {
    return expectOk<T>(await this.run(argv, opts), `[${this.pass}] ${argv.join(" ")}`);
  }

  async fail(argv: string[], code: string | undefined, opts: RunOpts = {}): Promise<string> {
    return expectFail(await this.run(argv, opts), `[${this.pass}] ${argv.join(" ")}`, code).error;
  }

  /** Always the native CLI. Used for setup and for local-only commands. */
  async local<T = any>(argv: string[], opts: RunOpts = {}): Promise<T> {
    this.invoked.add(leafOf(argv));
    return expectOk<T>(await sh(this.ctx, argv, opts), `[local] ${argv.join(" ")}`);
  }

  async localFail(argv: string[], code: string | undefined, opts: RunOpts = {}): Promise<string> {
    this.invoked.add(leafOf(argv));
    return expectFail(await sh(this.ctx, argv, opts), `[local] ${argv.join(" ")}`, code).error;
  }

  /** Table output, which people see without --json. */
  async table(argv: string[]): Promise<string> {
    const out = await this.run(argv, { json: false });
    assert.equal(out.code, 0, out.stderr);
    return out.stdout;
  }

  fetch(method: string, route: string, opts: Parameters<typeof proxyFetch>[3] = {}): Promise<HttpOut> {
    this.fetched.add(`${method} ${route.split("?")[0]}`);
    return proxyFetch(this.ctx, method, route, opts);
  }

  async person(slug: string, role: "owner" | "operator" | "viewer"): Promise<{ id: string }> {
    return this.local([
      "user", "create", "--email", `${slug}@test.example`, "--slug", slug, "--role", role, "--password", PASSWORD,
    ]);
  }

  // Stored state

  file(...parts: string[]): string {
    return path.join(this.home, ...parts);
  }

  has(...parts: string[]): boolean {
    return existsSync(this.file(...parts));
  }

  text(...parts: string[]): string {
    return readFileSync(this.file(...parts), "utf8");
  }

  json<T = any>(...parts: string[]): T {
    return JSON.parse(this.text(...parts)) as T;
  }

  jsonl<T = any>(...parts: string[]): T[] {
    return this.text(...parts).split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as T);
  }

  /** Plain SQL against the index, with `?` placeholders on both drivers. */
  async sql<T = Record<string, any>>(query: string, ...params: Array<string | number>): Promise<T[]> {
    if (this.pgSchema) {
      const url = new URL(PG_URL!);
      url.searchParams.set("search_path", this.pgSchema);
      const db = postgres(url.toString(), { max: 1, onnotice: () => undefined });
      try {
        let n = 0;
        return (await db.unsafe(query.replace(/\?/g, () => `$${(n += 1)}`), params)) as unknown as T[];
      } finally {
        await db.end();
      }
    }
    if (!this.sqlite) {
      const file = this.file("index.sqlite");
      if (!existsSync(file)) throw new Error(`missing ${file}`);
      this.sqlite = new DatabaseSync(file);
      this.sqlite.exec("PRAGMA busy_timeout = 5000");
    }
    let statement = this.sqliteStmts.get(query);
    if (!statement) {
      statement = this.sqlite.prepare(query);
      this.sqliteStmts.set(query, statement);
    }
    if (/^\s*(select|with|pragma)\b/i.test(query)) return statement.all(...params) as T[];
    statement.run(...params);
    return [];
  }

  async row(id: string): Promise<Record<string, any> | undefined> {
    return (await this.sql("SELECT * FROM objects WHERE id = ?", id))[0];
  }

  /** The file and its index row, which must agree after every write. */
  async stored(id: string, ...file: string[]): Promise<{ file: any; row: Record<string, any> }> {
    const row = await this.row(id);
    assert.ok(row, `no index row for ${id}`);
    assert.equal(path.resolve(row.path), path.resolve(this.file(...file)));
    return { file: this.json(...file), row };
  }

  async gone(id: string, ...file: string[]): Promise<void> {
    assert.equal(this.has(...file), false, `${file.join("/")} still exists`);
    assert.equal(await this.row(id), undefined, `index row ${id} still exists`);
  }

  /** Runs `act`, then proves no file and no index row changed. */
  async unchanged(act: () => Promise<unknown>): Promise<void> {
    const before = await this.snapshot();
    await act();
    assert.deepEqual(await this.snapshot(), before);
  }

  private async snapshot(): Promise<{ files: Record<string, string>; rows: unknown }> {
    const files: Record<string, string> = {};
    const walk = async (rel: string): Promise<void> => {
      for (const entry of await readdir(this.file(rel), { withFileTypes: true })) {
        const next = path.join(rel, entry.name);
        if (entry.isSymbolicLink()) files[next] = `link:${await readlink(this.file(next))}`;
        else if (entry.isDirectory()) await walk(next);
        else if (!/^(index\.sqlite.*|daemon\..*)$/.test(entry.name)) files[next] = await readFile(this.file(next), "base64");
      }
    };
    await walk("");
    const rows = [];
    for (const table of ["objects", "object_tags", "schedules", "auth_user", "auth_account"]) {
      rows.push((await this.sql(`SELECT * FROM ${table}`)).map((r) => JSON.stringify(r)).sort());
    }
    return { files, rows };
  }

  /** Files under the home, other than those named, that contain the text. */
  async leaks(needle: string, except: RegExp): Promise<string[]> {
    return (await grepTree(this.home, [needle])).map((hit) => path.relative(this.home, hit)).filter((hit) => !except.test(hit));
  }

  // Stand-ins

  async script(name: string, script: Record<string, unknown>): Promise<string> {
    await writeFile(path.join(this.root, "fake", "scripts", `${name}.json`), JSON.stringify(script), "utf8");
    return `@@fake:${name}`;
  }

  /** A notice as the product stores it, for cases that need one without a run behind it. */
  async notice(fields: { createdAt?: string; assignedToUserSlug?: string; taskId?: string } = {}): Promise<string> {
    const id = crypto.randomUUID();
    const body = { id, title: "Hello", detail: "There", kind: "run_failed", createdByLabel: "cronhouse", assignedToUserSlug: null, taskId: null, runId: null, proposalId: null, reportId: null, createdAt: new Date().toISOString(), emailedAt: null, ...fields };
    await writeFile(this.file("notifications", `${id}.json`), JSON.stringify(body), "utf8");
    await this.sql(
      `INSERT INTO objects (id, type, title, status, assignee_kind, path, updated_at, is_deleted) VALUES (?, 'notification', 'Hello', 'unread', 'none', ?, ?, (1 = 0))`,
      id, this.file("notifications", `${id}.json`), body.createdAt,
    );
    return id;
  }

  log(name: "calls" | "network" | "system"): any[] {
    const file = path.join(this.root, "fake", `${name}.jsonl`);
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  }

  toolResults(name: string): any[] {
    return this.log("calls").filter((c) => c.kind === "tool" && c.name === name).map((c) => c.result);
  }

  async write(name: string, body: string | object): Promise<string> {
    const file = path.join(this.root, "files", name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, typeof body === "string" ? body : JSON.stringify(body), "utf8");
    return file;
  }

  /** Puts fake system tools first on PATH, and proves they win before a test may use them. */
  async systemTools(): Promise<Record<string, string>> {
    const dir = path.join(this.root, "bin");
    await mkdir(dir, { recursive: true });
    const stub = pathToFileURL(path.join(STUBS, "system.mjs")).href;
    const env: Record<string, string> = {
      HOME: this.root,
      USERPROFILE: this.root,
      PATH: `${dir}${path.delimiter}${process.env.PATH ?? process.env.Path ?? ""}`,
    };
    if (process.platform === "win32") {
      const target = path.join(dir, "schtasks.exe");
      try {
        linkSync(process.execPath, target);
      } catch {
        copyFileSync(process.execPath, target);
      }
      env.NODE_OPTIONS = `${this.ctx.env!.NODE_OPTIONS} --import ${stub}`;
    } else {
      for (const tool of ["systemctl", "loginctl", "crontab", "launchctl"]) {
        const file = path.join(dir, tool);
        await writeFile(file, `#!/bin/sh\nFAKE_TOOL=${tool} exec "${process.execPath}" "${path.join(STUBS, "system.mjs")}" "$@"\n`, "utf8");
        await chmod(file, 0o755);
      }
    }
    return env;
  }
}

const NESTED = new Set(["channel stages", "channel notices", "asset summary", "task comment"]);
const SINGLE = new Set(["init", "doctor", "run-worker"]);

/** "channel stages set ops --file x" is the leaf "channel stages set". */
export function leafOf(argv: string[]): string {
  if (SINGLE.has(argv[0]!)) return argv[0]!;
  const two = argv.slice(0, 2).join(" ");
  return NESTED.has(two) ? argv.slice(0, 3).join(" ") : two;
}

export async function waitFor<T>(what: string, read: () => Promise<T | null | undefined | false>, timeoutMs = 60_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await read();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

export type Group = {
  name: string;
  /** CLI leaves this group covers. A test fails if one never runs. */
  leaves: string[];
  /** Routes reached directly over HTTPS, as "METHOD /path". */
  routes?: string[];
  passes: Pass[];
  /** Also run in the Postgres job. */
  postgres?: boolean;
  open?: Parameters<typeof World.open>[1];
  run: (w: World) => Promise<void>;
};
