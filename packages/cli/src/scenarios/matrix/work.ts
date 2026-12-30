import assert from "node:assert/strict";
import path from "node:path";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Group, World } from "./world.js";

const slugs = (rows: any[]) => rows.map((r) => r.slug).sort();
const taskFile = (project: string, id: string) => ["projects", project, "tasks", id, "task.json"];

async function agents(w: World): Promise<void> {
  await w.ok(["project", "create", "--name", "Docs", "--slug", "docs"]);
  const bot = await w.ok([
    "agent", "create", "--name", "Bot", "--slug", "bot", "--runtime", "codex", "--model", "m-1", "--description", "Does work",
    "--instructions", "Quote ids.", "--global",
  ]);
  const { file, row } = await w.stored(bot.id, "agents", "bot", "agent.json");
  assert.deepEqual(
    [file.name, file.runtime, file.model, file.description, file.isGlobal, file.projectSlugs, file.status],
    ["Bot", "codex", "m-1", "Does work", true, [], "active"],
  );
  assert.deepEqual([row.type, row.title, row.status], ["agent", "Bot", "active"]);
  assert.equal(w.text("agents", "bot", "AGENTS.md"), "Quote ids.");
  assert.match(w.text("workspace", ".codex", "agents", "bot.toml"), /Quote ids\./);
  assert.ok(w.has("workspace", ".agents", "skills", "task-writer", "SKILL.md"));
  assert.equal(w.has("workspace", ".claude", "agents", "bot.md"), false);

  const own = await w.ok(["agent", "create", "--name", "Docs bot", "--slug", "docs-bot", "--runtime", "claude", "--no-global", "--project", "docs"]);
  assert.ok(w.has("workspace", "projects", "docs", ".claude", "agents", "docs-bot.md"));
  assert.ok(w.has("workspace", "projects", "docs", ".codex", "agents", "bot.toml"));
  assert.ok(w.has("workspace", "projects", "docs", ".agents", "skills", "task-writer", "SKILL.md"));
  assert.equal(w.has("workspace", ".claude", "agents", "docs-bot.md"), false);
  assert.deepEqual([w.json("agents", "docs-bot", "agent.json").isGlobal, w.json("agents", "docs-bot", "agent.json").projectSlugs], [false, ["docs"]]);
  assert.equal((await w.row(own.id))!.project_slug, "docs");
  await w.ok(["agent", "create", "--name", "Either", "--slug", "either", "--runtime", "both"]);
  assert.ok(w.has("workspace", ".codex", "agents", "either.toml"));
  assert.ok(w.has("workspace", ".claude", "agents", "either.md"));

  assert.deepEqual(await w.ok(["agent", "get", "bot"]), file);
  assert.deepEqual(slugs(await w.ok(["agent", "list"])), ["bot", "docs-bot", "either"]);
  assert.deepEqual(slugs(await w.ok(["agent", "list", "--runtime", "claude"])), ["docs-bot", "either"]);
  assert.deepEqual(slugs(await w.ok(["agent", "list", "--project", "default"])), ["bot", "either"]);

  await w.ok(["agent", "update", "bot", "--name", "Bot 2", "--model", "m-2", "--description", "Works"]);
  const updated = await w.stored(bot.id, "agents", "bot", "agent.json");
  assert.deepEqual([updated.file.name, updated.file.model, updated.file.description, updated.row.title], ["Bot 2", "m-2", "Works", "Bot 2"]);

  await w.unchanged(async () => {
    await w.fail(["agent", "create", "--name", "x", "--slug", "bot", "--runtime", "codex"], "conflict");
    await w.fail(["agent", "create", "--name", "BOT 2", "--slug", "bot2", "--runtime", "codex"], "conflict");
    await w.fail(["agent", "create", "--name", "x", "--slug", "../x", "--runtime", "codex"], "invalid_object");
    await w.fail(["agent", "get", "ghost"], "not_found");
    await w.fail(["agent", "update", "ghost", "--name", "x"], "not_found");
    await w.fail(["agent", "retire", "ghost"], "not_found");
    await w.fail(["agent", "delete", "ghost"], "not_found");
    await w.fail(["agent", "delete", "bot"], "conflict");
  });
  await w.fail(["agent", "create", "--name", "x", "--slug", "x", "--runtime", "gpt"], "invalid_object");

  await w.ok(["agent", "retire", "bot"]);
  const retired = await w.stored(bot.id, "agents", "bot", "agent.json");
  assert.deepEqual([retired.file.status, Boolean(retired.row.is_deleted)], ["retired", true]);
  assert.deepEqual(slugs(await w.ok(["agent", "list", "--status", "retired"])), ["bot"]);
  await w.ok(["agent", "delete", "bot"]);
  await w.gone(bot.id, "agents", "bot");
  await w.ok(["agent", "delete", "docs-bot", "--force"]);
  await w.gone(own.id, "agents", "docs-bot");
  assert.equal(w.has("workspace", ".codex", "agents", "bot.toml"), false);

  const template = 'name = "native"\ndescription = "Existing workspace agent"\ndeveloper_instructions = "Keep this native definition."\n';
  const custom = ["workspace", ".codex", "agents", "custom.toml"];
  writeFileSync(w.file(...custom), template);
  const adopted = await w.ok(["agent", "create", "--name", "Adopted", "--slug", "adopted", "--runtime", "codex", "--codex-definition", "custom.toml"]);
  assert.equal(adopted.nativeDefinitions.codex.name, "native");
  await w.ok(["agent", "update", "adopted", "--description", "Changed metadata"]);
  await w.ok(["agent", "retire", "adopted"]);
  assert.equal(w.text(...custom), template);

  const legacy = await w.ok(["agent", "create", "--name", "Legacy", "--slug", "legacy", "--runtime", "codex"]);
  delete legacy.nativeDefinitions;
  const legacyFolder = w.file("agents", "legacy", "workspace");
  mkdirSync(legacyFolder, { recursive: true });
  writeFileSync(path.join(legacyFolder, "AGENTS.md"), "Keep my old custom instructions.");
  writeFileSync(w.file("agents", "legacy", "agent.json"), JSON.stringify(legacy));
  rmSync(w.file("workspace", ".codex", "agents", "legacy.toml"));
  const migrated = await w.local(["agent", "get", "legacy"]);
  assert.equal(migrated.id, legacy.id);
  assert.equal(migrated.nativeDefinitions.codex.name, "legacy");
  assert.match(w.text("workspace", ".codex", "agents", "legacy.toml"), /Keep my old custom instructions/);
  assert.deepEqual(await w.local(["agent", "get", "legacy"]), migrated);
}

async function skills(w: World): Promise<void> {
  await w.ok(["agent", "create", "--name", "Bot", "--slug", "bot", "--runtime", "both"]);
  await w.ok(["agent", "create", "--name", "Other", "--slug", "other", "--runtime", "both"]);
  const pack = path.dirname(await w.write("pack/SKILL.md", "# Check stock\n"));
  await w.write("pack/scripts/run.mjs", "console.log(1)\n");
  const sharedFile = (tool: string, slug: string) => w.has("workspace", tool, "skills", slug, "SKILL.md");

  const shared = await w.ok(["skill", "create", "--slug", "stock", "--name", "Stock", "--dir", pack]);
  const { file, row } = await w.stored(shared.id, "skills", "stock", "skill.json");
  assert.deepEqual([file.runtimes, file.agentSlug, file.enabled, row.status], [["codex"], null, true, "enabled"]);
  assert.equal(w.text("skills", "stock", "scripts", "run.mjs"), "console.log(1)\n");
  assert.deepEqual([sharedFile(".agents", "stock"), sharedFile(".claude", "stock")], [true, false]);
  assert.equal(w.has("agents", "bot", "workspace", ".agents", "skills", "stock"), false);

  await w.ok(["channel", "create", "--slug", "ops", "--label", "Ops"]);
  const own = await w.ok(["skill", "create", "--slug", "own", "--name", "Own", "--dir", pack, "--runtime", "codex,claude", "--agent", "bot", "--channel", "ops"]);
  const owned = await w.stored(own.id, "skills", "own", "skill.json");
  assert.deepEqual([owned.file.runtimes, owned.file.agentSlug, owned.file.channelSlug, owned.row.channel_slug], [["codex", "claude"], "bot", "ops", "ops"]);
  assert.equal(sharedFile(".claude", "own"), false);

  const got = await w.ok(["skill", "get", "stock"]);
  assert.deepEqual(got, file);
  const inspected = await w.ok(["skill", "inspect", "stock"]);
  assert.equal(inspected.skillMd, "# Check stock\n");
  assert.deepEqual(inspected.files.sort(), ["SKILL.md", "scripts/run.mjs", "skill.json"]);

  const listed = async (...argv: string[]) => slugs(await w.ok(["skill", "list", ...argv])).filter((s) => s === "stock" || s === "own");
  assert.deepEqual(await listed(), ["own", "stock"]);
  assert.deepEqual(await listed("--agent", "other"), ["stock"]);
  assert.deepEqual(await listed("--runtime", "claude"), ["own"]);
  await w.ok(["skill", "disable", "stock"]);
  assert.equal(w.json("skills", "stock", "skill.json").enabled, false);
  assert.equal(sharedFile(".agents", "stock"), false);
  assert.deepEqual(await listed("--enabled"), ["own"]);
  assert.deepEqual(await listed("--no-enabled"), ["stock"]);
  await w.ok(["skill", "enable", "stock"]);
  assert.equal(w.json("skills", "stock", "skill.json").enabled, true);
  assert.equal(sharedFile(".agents", "stock"), true);

  const empty = path.dirname(await w.write("empty/readme.txt", "x"));
  const loose = path.dirname(await w.write("loose/SKILL.md", "x"));
  await w.write("loose/run.sh", "x");
  await w.unchanged(async () => {
    const create = (slug: string, dir: string, code: string) => w.fail(["skill", "create", "--slug", slug, "--name", "x", "--dir", dir], code);
    await create("stock", pack, "conflict");
    await create("../x", pack, "invalid_object");
    await create("x", empty, "invalid_object");
    await create("x", loose, "invalid_object");
    await create("x", path.join(w.root, "none"), "invalid_object");
    for (const leaf of ["get", "inspect", "enable", "disable", "delete"]) await w.fail(["skill", leaf, "ghost"], "not_found");
  });
  await w.ok(["skill", "delete", "stock"]);
  await w.gone(shared.id, "skills", "stock");
  assert.equal(sharedFile(".agents", "stock"), false);
}

async function tasks(w: World): Promise<void> {
  await w.ok(["project", "create", "--name", "Docs", "--slug", "docs"]);
  await w.ok(["channel", "create", "--slug", "ops", "--label", "Ops"]);
  await w.ok(["tag", "create", "--slug", "seo", "--label", "SEO"]);
  await w.ok(["agent", "create", "--name", "Bot", "--slug", "bot", "--runtime", "codex"]);
  await w.person("mara", "operator");

  const body = await w.write("task.json", {
    description: "Long text",
    tagSlugs: ["seo"],
    priority: 3,
    subtasks: [{ title: "One" }, { title: "Two", outcomeKind: "report" }],
  });
  const full = await w.ok([
    "task", "create", "--title", "Full", "--project", "docs", "--channel", "ops", "--assign-agent", "bot",
    "--due", "2099-01-01T00:00:00.000Z", "--file", body,
  ]);
  const { file, row } = await w.stored(full.id, ...taskFile("docs", full.id));
  assert.deepEqual(
    [file.title, file.projectSlug, file.channelSlug, file.assignedAgentSlug, file.dueDate, file.description, file.priority],
    ["Full", "docs", "ops", "bot", "2099-01-01T00:00:00.000Z", "Long text", 3],
  );
  assert.deepEqual(file.subtasks.map((s: any) => [s.title, s.stepOrdinal, s.outcomeKind]), [["One", 1, "proposal"], ["Two", 2, "report"]]);
  assert.deepEqual(
    [row.type, row.title, row.status, row.project_slug, row.channel_slug, row.assignee_kind, row.assignee_slug],
    ["task", "Full", "todo", "docs", "ops", "agent", "bot"],
  );
  assert.equal(file.createdByUserSlug, w.pass === "proxy" ? "root" : null);
  assert.deepEqual((await w.sql("SELECT tag_slug FROM object_tags WHERE object_id = ?", full.id)).map((t) => t.tag_slug), ["seo"]);

  const piped = await w.ok(["task", "create", "--file", "-"], { stdin: JSON.stringify({ title: "Piped" }) });
  const weekly = await w.ok(["task", "create", "--title", "Weekly", "--assign-user", "mara", "--cron", "0 9 * * 1", "--tz", "America/New_York"]);
  const schedule = async (id: string) => (await w.sql("SELECT * FROM schedules WHERE task_id = ?", id))[0];
  const first = await schedule(weekly.id);
  assert.deepEqual([first!.cron_expression, first!.timezone, Boolean(first!.paused)], ["0 9 * * 1", "America/New_York", false]);
  const local = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  assert.equal(local.format(new Date(first!.next_fire_at)), "Mon 09:00");
  assert.ok(Date.parse(first!.next_fire_at) > Date.now());

  const ids = async (...argv: string[]) => (await w.ok<any[]>(["task", "list", ...argv])).map((t) => t.id).sort();
  assert.deepEqual(await ids(), [full.id, piped.id, weekly.id].sort());
  assert.deepEqual(await ids("--project", "docs"), [full.id]);
  assert.deepEqual(await ids("--channel", "ops"), [full.id]);
  assert.deepEqual(await ids("--tag", "seo"), [full.id]);
  assert.deepEqual(await ids("--assignee", "user:mara"), [weekly.id]);
  assert.deepEqual(await ids("--search", "pip"), [piped.id]);
  assert.deepEqual(await ids("--recurring"), [weekly.id]);
  assert.deepEqual(await ids("--status", "done"), []);
  assert.deepEqual(await w.ok(["task", "get", full.id]), file);

  // Update: fields, moves between projects, assignees, and subtasks.
  await w.ok(["task", "update", piped.id, "--title", "Renamed", "--channel", "ops", "--assign-agent", "bot", "--due", "2099-02-02T00:00:00.000Z", "--status", "in_progress", "--stage", "s1"]);
  const changed = await w.stored(piped.id, ...taskFile("default", piped.id));
  assert.deepEqual(
    [changed.file.title, changed.file.channelSlug, changed.file.assignedAgentSlug, changed.file.dueDate, changed.file.status, changed.file.channelStageId],
    ["Renamed", "ops", "bot", "2099-02-02T00:00:00.000Z", "in_progress", "s1"],
  );
  assert.deepEqual([changed.row.status, changed.row.assignee_slug], ["in_progress", "bot"]);
  await w.ok(["task", "update", piped.id, "--project", "docs", "--assign-user", "mara"]);
  const moved = await w.stored(piped.id, ...taskFile("docs", piped.id));
  assert.deepEqual([moved.row.project_slug, moved.file.assignedAgentSlug, moved.file.assignedToUserSlug], ["docs", null, "mara"]);
  assert.equal(w.has("projects", "default", "tasks", piped.id), false);

  const [one] = file.subtasks;
  const merge = await w.write("merge.json", { subtasks: [{ id: one.id, title: "One again" }, { title: "Three" }] });
  await w.ok(["task", "update", full.id, "--file", merge]);
  const titles = () => w.json(...taskFile("docs", full.id)).subtasks.map((s: any) => s.title);
  assert.deepEqual(titles(), ["One again", "Two", "Three"]);
  await w.ok(["task", "update", full.id, "--replace-subtasks"], { stdin: JSON.stringify({ subtasks: [{ title: "Only" }] }) });
  assert.deepEqual(titles(), ["Only"]);

  // Repeats.
  await w.ok(["task", "update", weekly.id, "--pause-repeat"]);
  assert.equal(Boolean((await schedule(weekly.id))!.paused), true);
  assert.equal(w.json(...taskFile("default", weekly.id)).recurringSchedulePaused, true);
  await w.fail(["task", "move-next", weekly.id, "--at", new Date(Date.now() + 3_600_000).toISOString()], "invalid_object");
  await w.ok(["task", "update", weekly.id, "--resume-repeat"]);
  await w.ok(["task", "update", weekly.id, "--skip-next"]);
  assert.ok(Date.parse((await schedule(weekly.id))!.next_fire_at) > Date.parse(first!.next_fire_at));
  const sooner = new Date(Date.parse(first!.next_fire_at) - 60_000).toISOString();
  await w.ok(["task", "move-next", weekly.id, "--at", sooner]);
  assert.equal((await schedule(weekly.id))!.next_fire_at, sooner);
  assert.equal(w.json(...taskFile("default", weekly.id)).movedOriginalAt, first!.next_fire_at);
  await w.ok(["task", "move-next", weekly.id, "--at", first!.next_fire_at]);
  assert.equal(w.json(...taskFile("default", weekly.id)).movedNextRunAt, null);
  await w.ok(["task", "update", weekly.id, "--cron", "0 8 * * *", "--tz", "UTC"]);
  assert.deepEqual([(await schedule(weekly.id))!.cron_expression, (await schedule(weekly.id))!.timezone], ["0 8 * * *", "UTC"]);

  const twin = await w.ok(["task", "duplicate", full.id]);
  const copied = await w.stored(twin.id, ...taskFile("docs", twin.id));
  assert.equal(copied.file.title, "Copy of Full");
  assert.equal(copied.file.subtasks[0].title, "Only");
  assert.notEqual(copied.file.subtasks[0].id, w.json(...taskFile("docs", full.id)).subtasks[0].id);

  const comment = await w.ok(["task", "comment", "add", full.id, "--body", " Looks good "]);
  assert.deepEqual(w.jsonl("projects", "docs", "tasks", full.id, "comments.jsonl"), [comment]);
  assert.deepEqual([comment.body, comment.authorSlug], ["Looks good", w.pass === "proxy" ? "root" : null]);
  assert.deepEqual(await w.ok(["task", "comment", "list", full.id]), [comment]);
  assert.deepEqual(await w.ok(["task", "comment", "list", twin.id]), []);

  await w.unchanged(async () => {
    const both = await w.write("both.json", { assignedToUserSlug: "mara", assignedAgentSlug: "bot" });
    await w.fail(["task", "create"], "invalid_object");
    await w.fail(["task", "create", "--title", "x", "--project", "ghost"], "not_found");
    await w.fail(["task", "create", "--title", "x", "--file", both], "invalid_object");
    await w.fail(["task", "create", "--title", "x", "--due", "tomorrow"], "invalid_object");
    await w.fail(["task", "create", "--title", "x", "--file", await w.write("no.json", "{broken")], undefined);
    await w.fail(["task", "get", "ghost"], "not_found");
    await w.fail(["task", "update", "ghost", "--title", "x"], "not_found");
    await w.fail(["task", "update", full.id, "--project", "ghost"], "not_found");
    await w.fail(["task", "update", full.id, "--status", "nope"], "invalid_object");
    await w.fail(["task", "duplicate", "ghost"], "not_found");
    await w.fail(["task", "delete", "ghost"], "not_found");
    await w.fail(["task", "move-next", "ghost", "--at", sooner], "not_found");
    await w.fail(["task", "move-next", full.id, "--at", sooner], "invalid_object");
    await w.fail(["task", "move-next", weekly.id, "--at", "2001-01-01T00:00:00.000Z"], "invalid_object");
    await w.fail(["task", "move-next", weekly.id, "--at", "2099-01-01T00:00:00.000Z"], "invalid_object");
    await w.fail(["task", "comment", "add", "ghost", "--body", "x"], "not_found");
    await w.fail(["task", "comment", "add", full.id, "--body", " "], "invalid_object");
    await w.fail(["task", "comment", "list", "ghost"], "not_found");
  });

  await w.ok(["task", "delete", weekly.id]);
  const tombstone = await w.stored(weekly.id, ...taskFile("default", weekly.id));
  assert.deepEqual([tombstone.file.isDeleted, Boolean(tombstone.row.is_deleted)], [true, true]);
  assert.equal(await schedule(weekly.id), undefined);
  assert.equal((await ids()).includes(weekly.id), false);
  assert.equal((await ids("--include-deleted")).includes(weekly.id), true);
  await w.ok(["task", "delete", twin.id, "--hard"]);
  await w.gone(twin.id, "projects", "docs", "tasks", twin.id);
}

export const work: Group[] = [
  { name: "agents", leaves: ["agent list", "agent get", "agent create", "agent update", "agent retire", "agent delete"], passes: ["native", "proxy"], run: agents },
  {
    name: "skills",
    leaves: ["skill list", "skill get", "skill inspect", "skill create", "skill enable", "skill disable", "skill delete"],
    passes: ["native", "proxy"],
    run: skills,
  },
  {
    name: "tasks",
    leaves: ["task list", "task get", "task create", "task update", "task duplicate", "task move-next", "task delete", "task comment add", "task comment list"],
    passes: ["native", "proxy"],
    postgres: true,
    run: tasks,
  },
];
