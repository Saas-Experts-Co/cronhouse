import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { chmod, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expectFail, expectOk, sh } from "../exec.js";
import { OWNER, PG_URL, waitFor, type Group, type World } from "./world.js";

async function homes(w: World): Promise<void> {
  // World.open ran init. The result is a home with a default project and house skills.
  const config = w.json("config.json");
  assert.deepEqual(config.runtimes, ["codex", "claude"]);
  assert.equal(config.defaultRuntime, "codex");
  assert.equal(config.index.driver, PG_URL ? "postgres" : "sqlite");
  const [project] = await w.sql("SELECT * FROM objects WHERE type = 'project'");
  assert.equal(project!.slug, "default");
  assert.equal(w.json("projects", "default", "project.json").id, project!.id);
  assert.match(w.text("workspace", ".claude", "agents", "cronhouse.md"), /name: cronhouse/);
  for (const slug of ["cronhouse-task-failure-analyzer", "cronhouse-task-manager", "chat-session-to-task", "skill-builder", "agent-builder", "task-writer"]) {
    assert.ok(w.has("skills", slug, "SKILL.md"), slug);
  }

  await w.unchanged(() => w.localFail(["init"], "already_initialized"));
  if (!PG_URL) {
    await w.local(["init", "--force"]);
    assert.deepEqual(w.json("config.json").runtimes, []);
    assert.equal((await w.sql("SELECT * FROM auth_user WHERE slug = ?", OWNER)).length, 1);
  }

  const missing = { home: path.join(w.root, "nowhere") };
  expectFail(await sh(w.ctx, ["project", "list"], missing), "no home", "not_initialized");
  assert.equal(existsSync(missing.home), false);
  expectOk(await sh(w.ctx, ["init", "--driver", "sqlite"], missing), "second home");
  await writeFile(path.join(missing.home, "config.json"), "{broken", "utf8");
  expectFail(await sh(w.ctx, ["config", "get"], missing), "broken config", "invalid_config");
  await writeFile(path.join(missing.home, "config.json"), '{"schemaVersion":1}', "utf8");
  expectFail(await sh(w.ctx, ["config", "get"], missing), "incomplete config", "invalid_config");
}

async function config(w: World): Promise<void> {
  assert.deepEqual(await w.ok(["config", "get"]), w.json("config.json"));
  assert.equal(await w.ok(["config", "get", "index.driver"]), PG_URL ? "postgres" : "sqlite");
  await w.fail(["config", "get", "nope.key"], "not_found");

  // What people see without --json: a value, an empty list, and a plain error.
  assert.equal((await w.table(["config", "get", "defaultRuntime"])).trim(), "codex");
  assert.equal((await w.table(["tag", "list"])).trim(), "(none)");
  const refused = await w.run(["tag", "get", "ghost"], { json: false });
  assert.deepEqual([refused.code, refused.stdout, refused.stderr.includes("Tag not found: ghost")], [1, "", true]);

  const settings: Array<[string, string, (c: any) => unknown, unknown]> = [
    ["runtimes", "codex", (c) => c.runtimes, ["codex"]],
    ["defaultRuntime", "claude", (c) => c.defaultRuntime, "claude"],
    ["defaultRuntime", "null", (c) => c.defaultRuntime, null],
    ["vault.workspaceDir", "vault", (c) => c.vault.workspaceDir, "vault"],
    ["vault.bin", "tvault", (c) => c.vault.bin, "tvault"],
    ["email.apiKey", "SG.x", (c) => c.email, { from: "cronhouse@localhost", apiKey: "SG.x" }],
    ["email.from", "Cron <c@test.example>", (c) => c.email, { from: "Cron <c@test.example>", apiKey: "SG.x" }],
    ["proxy.host", "127.0.0.1", (c) => c.proxy.host, "127.0.0.1"],
    ["proxy.port", "9443", (c) => c.proxy.port, 9443],
    ["runs.keepForDays", "30", (c) => c.runs, { keepForDays: 30, onExpire: "zip" }],
    ["runs.onExpire", "delete", (c) => c.runs, { keepForDays: 30, onExpire: "delete" }],
    ["runs.keepForDays", "null", (c) => c.runs, { keepForDays: null, onExpire: "delete" }],
  ];
  for (const [key, value, read, want] of settings) {
    await w.ok(["config", "set", key, value]);
    assert.deepEqual(read(w.json("config.json")), want, key);
  }
  assert.equal((await w.ok(["doctor"])).config.email.apiKey, "***");
  await w.unchanged(async () => {
    await w.fail(["config", "set", "schemaVersion", "2"], "invalid_object");
    await w.fail(["config", "set", "runtimes", "gpt"], "invalid_config");
    await w.fail(["config", "set", "proxy.port", "99999"], "invalid_config");
    await w.fail(["config", "set", "proxy.port", " "], "invalid_config");
    await w.fail(["config", "set", "runs.keepForDays", "0"], "invalid_config");
    await w.fail(["config", "set", "runs.onExpire", "wipe"], "invalid_config");
  });
  // The index keys decide which database opens next, so they are checked last and only as stored values.
  if (w.pass === "native" && !PG_URL) {
    const before = w.text("config.json");
    await w.ok(["config", "set", "index.sqlitePath", "other.sqlite"]);
    assert.deepEqual(w.json("config.json").index, { driver: "sqlite", sqlitePath: "other.sqlite" });
    await w.ok(["config", "set", "index.driver", "sqlite"]);
    assert.deepEqual(w.json("config.json").index, { driver: "sqlite", sqlitePath: "other.sqlite" });
    await w.ok(["config", "set", "index.postgresUrl", "postgres://127.0.0.1:1/none"]);
    assert.deepEqual(w.json("config.json").index, { driver: "postgres", postgresUrl: "postgres://127.0.0.1:1/none" });
    await writeFile(w.file("config.json"), before, "utf8");
    await w.ok(["config", "set", "index.driver", "postgres"]);
    assert.deepEqual(w.json("config.json").index, { driver: "postgres" });
    await writeFile(w.file("config.json"), before, "utf8");
  }
}

async function indexing(w: World): Promise<void> {
  await w.ok(["channel", "create", "--slug", "ops", "--label", "Ops"]);
  await w.ok(["tag", "create", "--slug", "seo", "--label", "SEO"]);
  await w.ok(["agent", "create", "--name", "Bot", "--slug", "bot", "--runtime", "codex"]);
  const body = await w.write("task.json", { tagSlugs: ["seo"], channelSlug: "ops" });
  const task = await w.ok(["task", "create", "--title", "Indexed", "--assign-agent", "bot", "--file", body]);
  const run = await w.ok(["task", "run", task.id, "--detach"]);
  await w.ok(["run", "cancel", run.id]);

  const status = await w.ok(["index", "status"]);
  const doctor = await w.ok(["doctor"]);
  const [count] = await w.sql("SELECT COUNT(*) AS n FROM objects WHERE type = 'skill'");
  assert.equal(doctor.objectCounts.skill, Number(count!.n));
  assert.equal(status.skill, Number((await w.sql("SELECT COUNT(*) AS n FROM objects WHERE type = 'skill'"))[0]!.n));
  assert.deepEqual(status, doctor.objectCounts);
  assert.equal(doctor.home, w.home);
  assert.deepEqual(doctor.config, w.json("config.json"));
  assert.match(await w.table(["doctor"]), new RegExp(`home: ${w.home.replace(/[\\^$*+?.()|[\]{}]/g, "\\$&")}`));
  assert.match(await w.table(["doctor"]), /"schemaVersion":1/);
  assert.equal(doctor.index, true);
  assert.equal(doctor.proxy.listening, w.pass === "proxy");
  assert.equal(doctor.proxy.certFiles, w.pass === "proxy");
  if (w.pass === "proxy") {
    assert.equal(doctor.proxy.listenUrl, w.ctx.daemon!.url);
    assert.equal(doctor.proxy.certFingerprint, w.json("daemon.lock").certFingerprint);
  }

  // Rebuild restores rows from files and never touches sign-in data.
  const auth = await w.sql("SELECT * FROM auth_user");
  await w.sql("DELETE FROM objects");
  await w.sql("DELETE FROM object_tags");
  await w.fail(["task", "get", task.id], "not_found");
  const rebuilt = await w.ok(["index", "rebuild"]);
  assert.ok(rebuilt.upserted >= 8);
  const row = await w.row(task.id);
  assert.deepEqual(
    [row!.title, row!.channel_slug, row!.assignee_kind, row!.assignee_slug],
    ["Indexed", "ops", "agent", "bot"],
  );
  assert.equal((await w.row(run.id))!.status, "cancelled");
  assert.deepEqual((await w.sql("SELECT tag_slug FROM object_tags")).map((t) => t.tag_slug), ["seo"]);
  for (const type of ["user", "channel", "tag", "project", "agent", "skill"]) {
    assert.ok((await w.sql("SELECT id FROM objects WHERE type = ?", type)).length, type);
  }
  assert.deepEqual(await w.sql("SELECT * FROM auth_user"), auth);
  assert.equal((await w.ok(["task", "get", task.id])).id, task.id);

  // Restoring part of a home leaves folders out. Lists are then empty, and saving puts the folder back.
  for (const folder of ["tags", "agents"]) await rm(w.file(folder), { recursive: true });
  assert.deepEqual([await w.ok(["tag", "list"]), await w.ok(["agent", "list"])], [[], []]);
  await w.ok(["tag", "create", "--slug", "again", "--label", "Again"]);
  assert.equal(w.json("tags", "again.json").label, "Again");
  // A skill without its instructions can still be read.
  await rm(w.file("skills", "task-writer", "SKILL.md"));
  assert.equal((await w.ok(["skill", "get", "task-writer"])).slug, "task-writer");
}

async function daemon(w: World): Promise<void> {
  const env = await w.systemTools();
  w.ctx.env = { ...w.ctx.env, ...env };
  const down = await w.local(["daemon", "status"]);
  assert.deepEqual([down.running, down.pid, down.listenUrl], [false, null, null]);
  await w.local(["config", "set", "proxy.port", "0"]);

  // Detached start, then ensure finds it running.
  const started = await w.local(["daemon", "start"]);
  assert.equal(started.started, true);
  const up = await waitFor("the detached daemon", async () => {
    const s = await w.local(["daemon", "status"]);
    return s.listenUrl && s;
  });
  try {
    assert.equal(up.running, true);
    assert.equal(w.json("daemon.lock").pid, up.pid);
    assert.match(readFileSync(w.file("certs", "proxy.key"), "utf8"), /PRIVATE KEY/);
    assert.deepEqual(await w.local(["daemon", "ensure"]), { started: false, pid: up.pid });
    await w.localFail(["daemon", "start", "--foreground"], "conflict");
  } finally {
    await w.local(["daemon", "stop"]);
  }
  assert.equal(w.has("daemon.lock"), false);
  assert.deepEqual(await w.local(["daemon", "stop"]), { stopped: true });
  assert.equal((await w.local(["daemon", "ensure"])).started, true);
  const again = await waitFor("the ensured daemon", async () => {
    const s = await w.local(["daemon", "status"]);
    return s.listenUrl && s;
  });
  assert.equal(again.certFingerprint, up.certFingerprint);

  // Someone else has the port.
  const second = { home: path.join(w.root, "second") };
  expectOk(await sh(w.ctx, ["init"], second), "second home");
  expectOk(await sh(w.ctx, ["config", "set", "proxy.port", new URL(again.listenUrl).port], second), "same port");
  expectFail(await sh(w.ctx, ["daemon", "start", "--foreground"], second), "port in use", "conflict");
  assert.equal(existsSync(path.join(second.home, "daemon.lock")), false);
  expectOk(await sh(w.ctx, ["config", "set", "proxy.host", "203.0.113.1"], second), "bad host");
  expectFail(await sh(w.ctx, ["daemon", "start", "--foreground"], second), "bad address", "unavailable");
  await w.local(["daemon", "stop"]);

  // Install and uninstall reach only the stand-in system tools.
  const calls = () => w.log("system");
  assert.equal(calls().length, 0);
  const refused = await sh(w.ctx, ["daemon", "install", "--system"]);
  expectFail(refused, "system install", "invalid_object");
  assert.doesNotMatch(refused.stderr, /Warning/);
  assert.equal(calls().length, 0);
  const unaccepted = await sh(w.ctx, ["daemon", "install"], { stdin: "I ACCEPT\n" });
  expectFail(unaccepted, "install without explicit script acceptance", "risk_not_accepted");
  assert.match(unaccepted.stderr, /WARNING  UNATTENDED AGENTS CAN ACCESS YOUR ACCOUNT'S FILES/);
  assert.equal(calls().length, 0);
  // The person installing is told what agents can reach. The JSON on stdout stays clean.
  const acceptedInstall = ["daemon", "install", "--accept-risk"];
  const install = await sh(w.ctx, acceptedInstall);
  const installed = expectOk<any>(install, "daemon install");
  assert.deepEqual(JSON.parse(install.stdout), installed);
  assert.match(install.stderr, /WARNING  UNATTENDED AGENTS CAN ACCESS YOUR ACCOUNT'S FILES/);
  const last = () => calls().map((c) => [c.name, ...c.args].join(" "));
  if (process.platform === "win32") {
    assert.equal(installed.method, "schtasks");
    assert.equal(calls().length, 2);
    assert.match(last()[0]!, /^schtasks \/Create \/TN CronhouseDaemon .*daemon ensure --home .* \/SC ONLOGON$/);
    assert.match(last()[1]!, /\/TN CronhouseWatchdog .* \/SC MINUTE \/MO 1$/);
    assert.ok(last()[0]!.includes(w.home));
    for (const name of ["CronhouseDaemon", "CronhouseWatchdog"]) {
      await w.localFail(acceptedInstall, "unavailable", { env: { FAKE_SYSTEM_FAIL: `/Create /TN ${name}` } });
    }
    await w.local(["daemon", "uninstall"]);
    assert.match(last().at(-2)!, /\/Delete \/TN CronhouseDaemon \/F/);
    assert.match(last().at(-1)!, /\/Delete \/TN CronhouseWatchdog \/F/);
  } else if (process.platform === "darwin") {
    assert.equal(installed.method, "launchd");
    const plist = path.join(w.root, "Library", "LaunchAgents", "com.cronhouse.daemon.plist");
    assert.ok(readFileSync(plist, "utf8").includes(w.home));
    await w.localFail(acceptedInstall, "unavailable", { env: { FAKE_SYSTEM_FAIL: "bootstrap" } });
    await w.local(["daemon", "uninstall"]);
    assert.equal(existsSync(plist), false);
  } else {
    assert.equal(installed.method, "systemd-user");
    const unit = path.join(w.root, ".config", "systemd", "user", "cronhouse.service");
    assert.match(readFileSync(unit, "utf8"), /ExecStart=.*daemon start --foreground --home /);
    assert.ok(last().includes("systemctl --user enable --now cronhouse-watchdog.timer"));
    const noSystemd = { env: { FAKE_SYSTEM_FAIL: "systemctl --user status" } };
    await writeFile(path.join(w.root, "fake", "crontab.txt"), "0 1 * * * backup\n* * * * * cronhouse daemon ensure\n", "utf8");
    assert.equal((await w.local(acceptedInstall, noSystemd)).method, "crontab");
    const table = () => readFileSync(path.join(w.root, "fake", "crontab.txt"), "utf8");
    assert.match(table(), /^0 1 \* \* \* backup\n\* \* \* \* \* .* daemon ensure --home .* # cronhouse-watchdog\n$/);
    await w.local(["daemon", "uninstall"]);
    assert.equal(table(), "0 1 * * * backup\n");
    await rm(path.join(w.root, "fake", "crontab.txt"));
    await w.localFail(acceptedInstall, "unavailable", { env: { FAKE_SYSTEM_FAIL: "systemctl --user status|crontab -" } });
  }
}

async function runtimes(w: World): Promise<void> {
  for (const leaf of ["list", "status"]) {
    const found = await w.ok<any[]>(["runtime", leaf]);
    assert.deepEqual(found.map((r) => [r.runtime, r.found, r.version]), [
      ["codex", true, "fake-runtime 1.0.0"],
      ["claude", true, "fake-runtime 1.0.0"],
    ]);
  }
  await w.local(["runtime", "login", "codex"]);
  await w.local(["runtime", "login", "claude"]);
  assert.equal(w.log("calls").filter((c) => c.kind === "login").length, 2);
  const gone = { env: { CRONHOUSE_CODEX_BIN: path.join(w.root, "no-such-codex") } };
  await w.localFail(["runtime", "login", "codex"], "unavailable", gone);
  assert.equal((await w.local<any[]>(["runtime", "list"], gone))[0].found, false);
  // Without a configured path, the runtime is found on PATH. npm on Windows installs a .cmd that starts a script.
  const stub = pathToFileURL(String(w.ctx.env!.CRONHOUSE_CODEX_BIN)).href;
  await w.write("shims/codex.js", `import(${JSON.stringify(stub)});\n`);
  await w.write("shims/codex.cmd", "@node \"%dp0%\\codex.js\" %*\r\n");
  const script = await w.write("shims/codex", `#!/usr/bin/env node\nimport(${JSON.stringify(stub)});\n`);
  await chmod(script, 0o755);
  const onPath = { env: { CRONHOUSE_CODEX_BIN: undefined, PATH: `${path.dirname(script)}${path.delimiter}${process.env.PATH}` } };
  assert.equal((await w.local<any[]>(["runtime", "list"], onPath))[0].version, "fake-runtime 1.0.0");
  const shim = { env: { CRONHOUSE_CODEX_BIN: path.join(path.dirname(script), "codex.cmd") } };
  assert.equal((await w.local<any[]>(["runtime", "list"], shim))[0].version, "fake-runtime 1.0.0");
  const nowhere = { env: { CRONHOUSE_CODEX_BIN: undefined, PATH: path.join(w.root, "no-tools") } };
  assert.equal((await w.local<any[]>(["runtime", "list"], nowhere))[0].found, false);

  const status = await w.ok(["daemon", "status"]);
  assert.equal(status.running, w.pass === "proxy");
  await w.localFail(["run-worker", "--run-id", "nope"], "not_found");
}

export const setup: Group[] = [
  { name: "init", leaves: ["init"], passes: ["native"], postgres: true, run: homes },
  { name: "config", leaves: ["config get", "config set"], passes: ["native", "proxy"], run: config },
  { name: "index", leaves: ["index rebuild", "index status", "doctor"], passes: ["native", "proxy"], postgres: true, run: indexing },
  {
    name: "daemon",
    leaves: ["daemon start", "daemon stop", "daemon status", "daemon ensure", "daemon install", "daemon uninstall"],
    passes: ["native"],
    run: daemon,
  },
  {
    name: "runtimes",
    leaves: ["runtime list", "runtime status", "runtime login", "daemon status", "run-worker"],
    passes: ["native", "proxy"],
    run: runtimes,
  },
];
