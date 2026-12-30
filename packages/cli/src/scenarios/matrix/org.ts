import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { Group, World } from "./world.js";

const slugs = (rows: any[]) => rows.map((r) => r.slug);

async function channels(w: World): Promise<void> {
  const ops = await w.ok(["channel", "create", "--slug", "ops", "--label", "Ops", "--color-hex", "#112233", "--sort-order", "5"]);
  const { file, row } = await w.stored(ops.id, "channels", "ops.json");
  assert.deepEqual([file.label, file.colorHex, file.sortOrder], ["Ops", "#112233", 5]);
  assert.deepEqual([row.type, row.slug, row.title], ["channel", "ops", "Ops"]);
  const news = await w.ok(["channel", "create", "--slug", "news", "--label", "News"]);
  assert.deepEqual(await w.ok(["channel", "get", "ops"]), file);
  assert.deepEqual(await w.ok(["channel", "get", ops.id]), file);
  assert.deepEqual(slugs(await w.ok(["channel", "list"])), ["news", "ops"]);

  await w.ok(["channel", "update", "ops", "--label", "Operations", "--color-hex", "#445566", "--sort-order", "2"]);
  const updated = await w.stored(ops.id, "channels", "ops.json");
  assert.deepEqual([updated.file.label, updated.file.colorHex, updated.file.sortOrder], ["Operations", "#445566", 2]);
  assert.equal(updated.row.title, "Operations");

  await w.ok(["channel", "reorder", "--slugs", "ops, news"]);
  assert.deepEqual([w.json("channels", "ops.json").sortOrder, w.json("channels", "news.json").sortOrder], [0, 1]);

  const stages = ["todo", "in_progress", "needs_review", "done"].map((s) => ({ id: s, label: s, mappedStatus: s }));
  await w.ok(["channel", "stages", "set", "ops", "--file", await w.write("stages.json", stages)]);
  assert.deepEqual(w.json("channels", "ops.json").taskStages, stages);
  const piped = stages.map((s) => ({ ...s, label: `${s.label}!` }));
  await w.ok(["channel", "stages", "set", "ops"], { stdin: JSON.stringify(piped) });
  assert.equal(w.json("channels", "ops.json").taskStages[0].label, "todo!");

  const mara = await w.person("mara", "operator");
  await w.ok(["channel", "notices", "set", "ops", "--kind", "runFailed", "--mode", "selected_users", "--user", "mara"]);
  await w.ok(["channel", "notices", "set", "ops", "--kind", "runSucceeded", "--mode", "no_one"]);
  const { notices } = w.json("channels", "ops.json");
  assert.deepEqual(notices.runFailed, { mode: "selected_users", userIds: [mara.id] });
  assert.equal(notices.runSucceeded.mode, "no_one");
  assert.equal(notices.outcomeReport.mode, "everyone");

  await w.unchanged(async () => {
    await w.fail(["channel", "create", "--slug", "ops", "--label", "x"], "conflict");
    await w.fail(["channel", "create", "--slug", "Bad Slug", "--label", "x"], "invalid_object");
    await w.fail(["channel", "create", "--slug", "red", "--label", "x", "--color-hex", "red"], "invalid_object");
    await w.fail(["channel", "get", "ghost"], "not_found");
    await w.fail(["channel", "update", "ghost", "--label", "x"], "not_found");
    await w.fail(["channel", "update", "ops", "--color-hex", "red"], "invalid_object");
    await w.fail(["channel", "delete", "ghost"], "not_found");
    await w.fail(["channel", "reorder", "--slugs", "ghost"], "not_found");
    const set = async (id: string, value: unknown, code: string) =>
      w.fail(["channel", "stages", "set", id, "--file", await w.write("bad.json", value as object)], code);
    await set("ghost", stages, "not_found");
    await set("ops", [stages[0], stages[0]], "invalid_object");
    await set("ops", stages.slice(0, 3), "invalid_object");
    await set("ops", [...stages, { id: "done2", label: "x", mappedStatus: "done" }], "invalid_object");
    await w.fail(["channel", "stages", "set", "ops", "--file", await w.write("bad.txt", "{broken")], undefined);
    await w.fail(["channel", "notices", "set", "ghost", "--kind", "runFailed", "--mode", "everyone"], "not_found");
    await w.fail(["channel", "notices", "set", "ops", "--kind", "nope", "--mode", "everyone"], "invalid_object");
    await w.fail(["channel", "notices", "set", "ops", "--kind", "runFailed", "--mode", "nope"], "invalid_object");
    await w.fail(["channel", "notices", "set", "ops", "--kind", "runFailed", "--mode", "selected_users", "--user", "ghost"], "not_found");
  });

  // Deleting a channel clears it from its tasks, in the file and in the index.
  const task = await w.ok(["task", "create", "--title", "In news", "--channel", "news"]);
  await w.ok(["channel", "delete", "news"]);
  await w.gone(news.id, "channels", "news.json");
  const left = await w.stored(task.id, "projects", "default", "tasks", task.id, "task.json");
  assert.deepEqual([left.file.channelSlug, left.row.channel_slug], [null, null]);
}

async function tags(w: World): Promise<void> {
  const seo = await w.ok(["tag", "create", "--slug", "seo", "--label", "SEO", "--sort-order", "4"]);
  const ads = await w.ok(["tag", "create", "--slug", "ads", "--label", "Ads"]);
  const { file, row } = await w.stored(seo.id, "tags", "seo.json");
  assert.deepEqual([file.label, file.sortOrder, row.type, row.title], ["SEO", 4, "tag", "SEO"]);
  assert.deepEqual(await w.ok(["tag", "get", seo.id]), file);
  assert.deepEqual(slugs(await w.ok(["tag", "list"])), ["ads", "seo"]);
  await w.ok(["tag", "update", "seo", "--label", "Search", "--sort-order", "9"]);
  const updated = await w.stored(seo.id, "tags", "seo.json");
  assert.deepEqual([updated.file.label, updated.file.sortOrder, updated.row.title], ["Search", 9, "Search"]);
  await w.ok(["tag", "reorder", "--slugs", "seo,ads"]);
  assert.deepEqual([w.json("tags", "seo.json").sortOrder, w.json("tags", "ads.json").sortOrder], [0, 1]);
  await w.unchanged(async () => {
    await w.fail(["tag", "create", "--slug", "seo", "--label", "x"], "conflict");
    await w.fail(["tag", "create", "--slug", "Bad Slug", "--label", "x"], "invalid_object");
    await w.fail(["tag", "get", "ghost"], "not_found");
    await w.fail(["tag", "update", "ghost", "--label", "x"], "not_found");
    await w.fail(["tag", "reorder", "--slugs", "ghost"], "not_found");
    await w.fail(["tag", "delete", "ghost"], "not_found");
  });
  const task = await w.ok(["task", "create", "--title", "Tagged", "--file", await w.write("t.json", { tagSlugs: ["ads", "seo"] })]);
  await w.ok(["tag", "delete", "ads"]);
  await w.gone(ads.id, "tags", "ads.json");
  assert.deepEqual(w.json("projects", "default", "tasks", task.id, "task.json").tagSlugs, ["seo"]);
  assert.deepEqual((await w.sql("SELECT tag_slug FROM object_tags WHERE object_id = ?", task.id)).map((t) => t.tag_slug), ["seo"]);
}

async function projects(w: World): Promise<void> {
  const docs = await w.ok(["project", "create", "--name", "Docs", "--slug", "docs", "--website", "https://docs.test.example", "--description", "Words"]);
  const { file, row } = await w.stored(docs.id, "projects", "docs", "project.json");
  assert.deepEqual([file.name, file.website, file.description], ["Docs", "https://docs.test.example", "Words"]);
  assert.deepEqual([row.type, row.title, row.project_slug], ["project", "Docs", "docs"]);
  assert.ok(w.has("projects", "docs", "assets") && w.has("projects", "docs", "vault"));
  assert.deepEqual(await w.ok(["project", "get", "docs"]), file);
  assert.deepEqual(slugs(await w.ok(["project", "list"])).sort(), ["default", "docs"]);

  await w.ok([
    "project", "update", "docs", "--name", "Docs 2", "--website", "https://d2.test.example", "--description", "More",
    "--website-repository-url", "https://git.test.example/d", "--instructions", "Be brief", "--sitemap-url", "https://d2.test.example/s.xml",
    "--sort-order", "7",
  ]);
  const updated = await w.stored(docs.id, "projects", "docs", "project.json");
  assert.deepEqual(
    { ...updated.file, id: 0, slug: 0, createdAt: 0, updatedAt: 0 },
    {
      id: 0, slug: 0, createdAt: 0, updatedAt: 0,
      name: "Docs 2",
      website: "https://d2.test.example",
      description: "More",
      websiteRepositoryUrl: "https://git.test.example/d",
      instructionsMarkdown: "Be brief",
      sitemapUrl: "https://d2.test.example/s.xml",
      sortOrder: 7,
    },
  );
  assert.equal(updated.row.title, "Docs 2");
  await w.ok(["project", "update", docs.id, "--name", "Docs 3"]);
  assert.equal(w.json("projects", "docs", "project.json").description, "More");

  const task = await w.ok(["task", "create", "--title", "Held", "--project", "docs"]);
  await w.unchanged(async () => {
    await w.fail(["project", "create", "--name", "x", "--slug", "docs"], "conflict");
    await w.fail(["project", "create", "--name", "x", "--slug", "../x"], "invalid_object");
    await w.fail(["project", "get", "ghost"], "not_found");
    await w.fail(["project", "update", "ghost", "--name", "x"], "not_found");
    await w.fail(["project", "delete", "ghost"], "not_found");
    await w.fail(["project", "delete", "default"], "forbidden");
    await w.fail(["project", "delete", "docs"], "conflict");
  });
  await w.ok(["project", "delete", "docs", "--force"]);
  await w.gone(docs.id, "projects", "docs");
  assert.equal(w.has("projects", "docs", "tasks", task.id), false);
}

async function assets(w: World): Promise<void> {
  await w.ok(["project", "create", "--name", "Docs", "--slug", "docs"]);
  const bytes = Buffer.from([0, 255, 13, 10, 26, 128, 65]);
  const source = await w.write("logo.bin", "");
  await writeFile(source, bytes);
  const stored = (...parts: string[]) => readFileSync(w.file("projects", "docs", "assets", ...parts));

  const put = await w.ok(["asset", "put", "docs", "img/logo.bin", "--file", source]);
  assert.deepEqual(put, { relPath: "img/logo.bin", bytes: 7, summary: null });
  assert.deepEqual(stored("img", "logo.bin"), bytes);
  await w.ok(["asset", "put", "docs", "notes.txt", "--file", await w.write("n.txt", "first")]);
  await w.ok(["asset", "put", "docs", "notes.txt", "--file", await w.write("n.txt", "second")]);
  assert.equal(stored("notes.txt").toString(), "second");

  await w.ok(["asset", "summary", "set", "docs", "img/logo.bin", "--text", " The logo "]);
  assert.equal(stored("img", "logo.bin.summary.txt").toString(), "The logo\n");
  assert.deepEqual(await w.ok(["asset", "list", "docs"]), [
    { relPath: "img/logo.bin", bytes: 7, summary: "The logo" },
    { relPath: "notes.txt", bytes: 6, summary: null },
  ]);
  assert.equal((await w.ok<any[]>(["asset", "list", "docs", "--prefix", "img"])).length, 1);

  const out = path.join(w.root, "out", "logo.bin");
  assert.equal((await w.ok(["asset", "get", "docs", "img/logo.bin", "--out", out])).path, out);
  assert.deepEqual(readFileSync(out), bytes);
  assert.equal(path.resolve((await w.ok(["asset", "get", "docs", "img/logo.bin"])).path), w.file("projects", "docs", "assets", "img", "logo.bin"));

  await w.ok(["asset", "mv", "docs", "img/logo.bin", "brand/mark.bin"]);
  assert.deepEqual(stored("brand", "mark.bin"), bytes);
  assert.equal(stored("brand", "mark.bin.summary.txt").toString(), "The logo\n");
  assert.equal(w.has("projects", "docs", "assets", "img", "logo.bin"), false);

  await w.unchanged(async () => {
    const outside = path.join(w.root, "out", "never.txt");
    for (const rel of ["../project.json", "../../../config.json"]) {
      await w.fail(["asset", "get", "docs", rel, "--out", outside], undefined);
      await w.fail(["asset", "put", "docs", rel, "--file", source], undefined);
      await w.fail(["asset", "rm", "docs", rel], undefined);
      await w.fail(["asset", "mv", "docs", "notes.txt", rel], undefined);
      await w.fail(["asset", "mv", "docs", rel, "x.txt"], undefined);
      await w.fail(["asset", "summary", "set", "docs", rel, "--text", "x"], undefined);
      await w.fail(["asset", "list", "docs", "--prefix", rel], undefined);
    }
    assert.equal(existsSync(outside), false);
    await w.fail(["asset", "get", "docs", "none.txt"], "not_found");
    await w.fail(["asset", "get", "docs", "none.txt", "--out", outside], "not_found");
    await w.fail(["asset", "mv", "docs", "none.txt", "x.txt"], "not_found");
    await w.fail(["asset", "put", "docs", "x.txt", "--file", path.join(w.root, "none")], "not_found");
    for (const argv of [["list", "ghost"], ["get", "ghost", "a"], ["put", "ghost", "a", "--file", source], ["mv", "ghost", "a", "b"], ["rm", "ghost", "a"], ["summary", "set", "ghost", "a", "--text", "x"]]) {
      await w.fail(["asset", ...argv], "not_found");
    }
  });
  await w.ok(["asset", "rm", "docs", "brand/mark.bin"]);
  assert.equal(w.has("projects", "docs", "assets", "brand", "mark.bin"), false);
  assert.equal(w.has("projects", "docs", "assets", "brand", "mark.bin.summary.txt"), false);
}

async function secrets(w: World): Promise<void> {
  await w.ok(["project", "create", "--name", "Docs", "--slug", "docs"]);
  const vault = (...parts: string[]) => (w.has(...parts, ".tvault-stub.json") ? w.json(...parts, ".tvault-stub.json") : {});
  const globals = () => vault("vault");
  const docs = () => vault("projects", "docs", "vault");
  const VALUES = /secret-value-\d/;
  const outputs: string[] = [];
  const set = async (argv: string[], opts: { stdin?: string } = {}) => {
    const out = await w.run(["secret", "set", ...argv], opts);
    assert.equal(out.code, 0, out.stderr);
    outputs.push(out.stdout, out.stderr);
  };
  await set(["TOKEN"], { stdin: "secret-value-1\n" });
  await set(["TOKEN", "--project", "docs"], { stdin: "secret-value-2" });
  await set(["FILE_KEY", "--global", "--from-file", await w.write("key.txt", "secret-value-3")]);
  await set(["PIPED", "--stdin"], { stdin: "secret-value-4" });
  assert.ok(globals().TOKEN === "secret-value-1" && docs().TOKEN === "secret-value-2", "stored values differ");
  assert.ok(globals().FILE_KEY === "secret-value-3" && globals().PIPED === "secret-value-4", "stored values differ");
  assert.equal(outputs.some((o) => VALUES.test(o)), false);
  for (const n of [1, 2, 3, 4]) assert.deepEqual(await w.leaks(`secret-value-${n}`, /vault/), []);

  const names = async (...argv: string[]) => (await w.ok(["secret", "list", ...argv])).names.sort();
  assert.deepEqual(await names(), ["FILE_KEY", "PIPED", "TOKEN"]);
  assert.deepEqual(await names("--global"), ["FILE_KEY", "PIPED", "TOKEN"]);
  assert.deepEqual(await names("--project", "docs"), ["TOKEN"]);
  assert.deepEqual(await names("--prefix", "FI"), ["FILE_KEY"]);

  assert.deepEqual(await w.ok(["secret", "resolve", "TOKEN", "--project", "docs"]), { found: "project" });
  assert.deepEqual(await w.ok(["secret", "resolve", "PIPED", "--project", "docs"]), { found: "workspace" });
  const shown = await w.ok(["secret", "resolve", "TOKEN", "--project", "docs", "--show"]);
  assert.ok(shown.value === "secret-value-2", "--show returned another value");
  assert.ok((await w.ok(["secret", "resolve", "TOKEN", "--show"])).value === "secret-value-1", "--show returned another value");
  await w.unchanged(async () => {
    await w.fail(["secret", "resolve", "NOPE"], "not_found");
    await w.fail(["secret", "set", "EMPTY"], "invalid_object", { stdin: "" });
  });
  await w.ok(["secret", "delete", "TOKEN", "--project", "docs"]);
  assert.equal("TOKEN" in docs(), false);
  assert.equal("TOKEN" in globals(), true);
  await w.ok(["secret", "delete", "TOKEN", "--global"]);
  assert.equal("TOKEN" in globals(), false);

  // The vault program is missing, or refuses.
  if (w.pass === "native") {
    const env = { CRONHOUSE_TVAULT_BIN: path.join(w.root, "no-tvault") };
    await w.unchanged(async () => {
      await w.fail(["secret", "list"], "unavailable", { env });
      await w.fail(["secret", "set", "X"], "unavailable", { env, stdin: "x" });
      await w.fail(["secret", "delete", "X"], "unavailable", { env });
      const refuse = { CRONHOUSE_TVAULT_BIN: await w.write("refuse.mjs", 'process.stderr.write("locked\\n"); process.exit(3);') };
      assert.equal(await w.fail(["secret", "list"], "vault", { env: refuse }), "locked");
    });
  }
}

export const org: Group[] = [
  {
    name: "channels",
    leaves: ["channel list", "channel get", "channel create", "channel update", "channel stages set", "channel notices set", "channel reorder", "channel delete"],
    passes: ["native", "proxy"],
    run: channels,
  },
  { name: "tags", leaves: ["tag list", "tag get", "tag create", "tag update", "tag reorder", "tag delete"], passes: ["native", "proxy"], run: tags },
  {
    name: "projects",
    leaves: ["project list", "project get", "project create", "project update", "project delete"],
    passes: ["native", "proxy"],
    postgres: true,
    run: projects,
  },
  { name: "assets", leaves: ["asset list", "asset put", "asset get", "asset mv", "asset rm", "asset summary set"], passes: ["native", "proxy"], run: assets },
  { name: "secrets", leaves: ["secret list", "secret set", "secret delete", "secret resolve"], passes: ["native", "proxy"], run: secrets },
];
