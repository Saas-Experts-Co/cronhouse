import assert from "node:assert/strict";
import { type Group, type World } from "./world.js";

const account = async (w: World, slug: string) =>
  (
    await w.sql(
      `SELECT u.*, a.password FROM auth_user u LEFT JOIN auth_account a ON a.user_id = u.id AND a.provider_id = 'credential' WHERE u.slug = ?`,
      slug,
    )
  )[0];

async function users(w: World): Promise<void> {
  const mara = await w.ok([
    "user", "create", "--email", "Mara@test.example", "--slug", "mara", "--name", "Mara Hale", "--role", "operator",
    "--avatar-url", "https://test.example/m.png", "--password", "first-password-1",
  ]);
  const { file, row } = await w.stored(mara.id, "users", "mara.json");
  assert.deepEqual(
    { slug: file.slug, name: file.name, role: file.role, avatarUrl: file.avatarUrl, disabled: file.disabled },
    { slug: "mara", name: "Mara Hale", role: "operator", avatarUrl: "https://test.example/m.png", disabled: false },
  );
  assert.equal(row.type, "user");
  assert.equal(row.status, "active");
  const first = await account(w, "mara");
  assert.equal(first.email, "mara@test.example");
  assert.equal(first.role, "operator");
  assert.ok(first.password && !first.password.includes("first-password-1"));
  assert.deepEqual(Object.keys(file).filter((k) => /password|google|session/i.test(k)), []);
  assert.deepEqual(await w.leaks(first.password, /^index\.sqlite/), []);
  assert.deepEqual(await w.leaks("first-password-1", /^$/), []);

  // No password: the person exists and cannot sign in until one is set.
  const quiet = await w.ok(["user", "create", "--email", "quiet@test.example", "--slug", "quiet"]);
  assert.equal(w.json("users", "quiet.json").role, "viewer");
  assert.equal((await account(w, "quiet")).password, null);
  await w.ok(["user", "create", "--email", "piped@test.example", "--slug", "piped", "--password-stdin"], { stdin: "piped-password-1\n" });
  assert.ok((await account(w, "piped")).password);

  await w.unchanged(async () => {
    await w.fail(["user", "create", "--email", "new@test.example", "--slug", "mara"], "conflict");
    await w.fail(["user", "create", "--email", "MARA@test.example", "--slug", "other"], "conflict");
    await w.fail(["user", "create", "--email", "short@test.example", "--slug", "short", "--password", "short"], "invalid_object");
    await w.fail(["user", "create", "--email", "long@test.example", "--slug", "long", "--password", "x".repeat(129)], "invalid_object");
    await w.fail(["user", "create", "--email", "nope", "--slug", "nope"], "invalid_object");
    await w.fail(["user", "create", "--email", "x@test.example", "--slug", "x", "--role", "admin"], "invalid_object");
    await w.fail(["user", "create", "--email", "x@test.example", "--slug", "../x"], "invalid_object");
    // Asking for a password needs a terminal.
    await w.fail(["user", "create", "--email", "x@test.example", "--slug", "x", "--password"], "invalid_object");
  });

  const slugs = async (argv: string[]) => (await w.ok<any[]>(argv)).map((u) => u.slug).sort();
  assert.deepEqual(await slugs(["user", "list"]), ["mara", "piped", "quiet", "root"]);
  assert.deepEqual(await slugs(["user", "list", "--role", "operator"]), ["mara"]);
  assert.match(await w.table(["user", "list"]), /Mara Hale/);
  assert.deepEqual(await w.ok(["user", "get", "mara"]), file);
  assert.deepEqual(await w.ok(["user", "get", mara.id]), file);
  await w.fail(["user", "get", "ghost"], "not_found");

  await w.ok(["user", "update", "mara", "--name", "Mara H", "--email", "mh@test.example", "--role", "viewer", "--avatar-url", "https://test.example/2.png"]);
  const updated = await w.stored(mara.id, "users", "mara.json");
  assert.deepEqual([updated.file.name, updated.file.email, updated.file.role], ["Mara H", "mh@test.example", "viewer"]);
  assert.equal(updated.row.title, "Mara H");
  const changed = await account(w, "mara");
  assert.deepEqual([changed.email, changed.role, changed.password], ["mh@test.example", "viewer", first.password]);

  await w.ok(["user", "update", "quiet", "--disabled"]);
  assert.equal((await w.stored(quiet.id, "users", "quiet.json")).row.status, "disabled");
  assert.ok((await account(w, "quiet")).disabled);
  assert.deepEqual(await slugs(["user", "list", "--disabled"]), ["quiet"]);
  assert.deepEqual(await slugs(["user", "list", "--no-disabled"]), ["mara", "piped", "root"]);
  await w.ok(["user", "update", "quiet", "--no-disabled"]);
  assert.equal(w.json("users", "quiet.json").disabled, false);

  await w.unchanged(async () => {
    await w.fail(["user", "update", "ghost", "--name", "x"], "not_found");
    await w.fail(["user", "update", "quiet", "--email", "mh@test.example"], "conflict");
    await w.fail(["user", "update", "quiet", "--email", "nope"], "invalid_object");
    await w.fail(["user", "update", "root", "--role", "viewer"], "forbidden");
    await w.fail(["user", "update", "root", "--disabled"], "forbidden");
    await w.fail(["user", "delete", "root"], "forbidden");
    await w.fail(["user", "delete", "ghost"], "not_found");
    await w.fail(["user", "passwd", "ghost", "--password", "long-enough-1"], "not_found");
    await w.fail(["user", "passwd", "mara", "--password", "short"], "invalid_object");
    await w.fail(["user", "passwd", "mara"], "invalid_object");
  });

  await w.ok(["user", "passwd", "mara", "--password", "second-password-1"]);
  const second = await account(w, "mara");
  assert.notEqual(second.password, first.password);
  await w.ok(["user", "passwd", "mara", "--password-stdin"], { stdin: "third-password-1" });
  assert.notEqual((await account(w, "mara")).password, second.password);
  assert.deepEqual(await w.leaks("third-password-1", /^$/), []);

  // Deleting someone clears their grants, and needs --force while they hold open work.
  await w.ok(["project", "create", "--name", "Docs", "--slug", "docs"]);
  await w.ok(["project", "grant", "docs", "--user", "mara", "--admin"]);
  await w.ok(["task", "create", "--title", "Hers", "--project", "docs", "--assign-user", "mara"]);
  await w.unchanged(() => w.fail(["user", "delete", "mara"], "conflict"));
  await w.ok(["user", "delete", "mara", "--force"]);
  await w.gone(mara.id, "users", "mara.json");
  assert.equal(await account(w, "mara"), undefined);
  assert.equal((await w.sql("SELECT * FROM auth_account WHERE user_id = ?", first.id)).length, 0);
  assert.deepEqual(w.json("projects", "docs", "access.json").users, []);
  await w.ok(["user", "delete", "quiet"]);
  await w.gone(quiet.id, "users", "quiet.json");
}

async function access(w: World): Promise<void> {
  for (const [slug, role] of [["mara", "operator"], ["vic", "viewer"]] as const) await w.person(slug, role);
  await w.ok(["project", "create", "--name", "Docs", "--slug", "docs"]);
  const users = () => w.json("projects", "docs", "access.json").users;

  assert.deepEqual((await w.ok(["project", "access", "docs"])).users, []);
  assert.deepEqual((await w.ok(["project", "grant", "docs", "--user", "mara"])).users, [{ slug: "mara", role: "member" }]);
  assert.deepEqual(users(), [{ slug: "mara", role: "member" }]);
  await w.ok(["project", "grant", "docs", "--user", "vic", "--admin"]);
  await w.ok(["project", "grant", "docs", "--user", "mara", "--admin"]);
  assert.deepEqual(users(), [{ slug: "mara", role: "admin" }, { slug: "vic", role: "admin" }]);
  await w.ok(["project", "grant", "docs", "--user", "mara"]);
  assert.deepEqual(users()[0], { slug: "mara", role: "member" });
  assert.deepEqual((await w.ok(["project", "access", "docs"])).users, users());
  assert.match(await w.table(["project", "access", "docs"]), /mara\s+member[\s\S]*vic\s+admin/);

  await w.unchanged(async () => {
    await w.fail(["project", "grant", "docs", "--user", "ghost"], "not_found");
    await w.fail(["project", "grant", "ghost", "--user", "mara"], "not_found");
    await w.fail(["project", "revoke", "docs", "--user", "root"], "not_found");
    await w.fail(["project", "revoke", "ghost", "--user", "mara"], "not_found");
    await w.fail(["project", "access", "ghost"], "not_found");
  });
  await w.ok(["project", "revoke", "docs", "--user", "mara"]);
  assert.deepEqual(users(), [{ slug: "vic", role: "admin" }]);
}

/** Roles apply only to signed-in people, so these cases run against the daemon. */
async function rbac(w: World): Promise<void> {
  await w.person("mara", "operator");
  await w.person("vic", "viewer");
  await w.person("pat", "viewer");
  for (const slug of ["docs", "site", "hidden"]) await w.ok(["project", "create", "--name", slug, "--slug", slug]);
  await w.ok(["project", "grant", "docs", "--user", "mara"]);
  await w.ok(["project", "grant", "docs", "--user", "vic"]);
  await w.ok(["project", "grant", "docs", "--user", "pat", "--admin"]);
  await w.ok(["project", "grant", "site", "--user", "pat", "--admin"]);
  await w.ok(["agent", "create", "--name", "Shared", "--slug", "shared", "--runtime", "codex", "--global"]);
  await w.ok(["agent", "create", "--name", "Docs bot", "--slug", "docs-bot", "--runtime", "codex", "--no-global", "--project", "docs"]);
  await w.ok(["agent", "create", "--name", "Hidden bot", "--slug", "hidden-bot", "--runtime", "codex", "--no-global", "--project", "hidden"]);
  await w.ok(["channel", "create", "--slug", "ops", "--label", "Ops"]);
  await w.ok(["tag", "create", "--slug", "seo", "--label", "SEO"]);
  const docsTask = await w.ok(["task", "create", "--title", "Docs task", "--project", "docs"]);
  const hiddenTask = await w.ok(["task", "create", "--title", "Hidden task", "--project", "hidden"]);
  const skillDir = await w.write("skill/SKILL.md", "---\nname: helper\ndescription: Helps\n---\nHelp.\n");
  const dir = skillDir.replace(/[\\/]SKILL\.md$/, "");
  await w.ok(["skill", "create", "--slug", "house", "--name", "House", "--dir", dir]);
  await w.ok(["skill", "create", "--slug", "hidden-skill", "--name", "Hidden", "--dir", dir, "--agent", "hidden-bot"]);
  const note = await w.write("note.txt", "hello");
  await w.ok(["asset", "put", "docs", "note.txt", "--file", note]);
  await w.ok(["secret", "set", "DOCS_KEY", "--project", "docs"], { stdin: "docs-value" });

  const list = async (as: string, argv: string[]) => (await w.ok<any[]>(argv, { as })).map((x) => x.slug).sort();
  assert.deepEqual(await list("mara", ["project", "list"]), ["docs"]);
  assert.deepEqual(await list("pat", ["project", "list"]), ["docs", "site"]);
  assert.deepEqual(await list("mara", ["user", "list"]), ["mara"]);
  assert.deepEqual(await list("mara", ["agent", "list"]), ["docs-bot", "shared"]);
  const skills = await list("mara", ["skill", "list"]);
  assert.equal(skills.includes("house") && !skills.includes("hidden-skill"), true);
  assert.deepEqual((await w.ok<any[]>(["task", "list"], { as: "vic" })).map((t) => t.id), [docsTask.id]);
  assert.deepEqual(await list("vic", ["channel", "list"]), ["ops"]);
  assert.deepEqual(await list("vic", ["tag", "list"]), ["seo"]);

  await w.unchanged(async () => {
    // Hidden things answer as if they do not exist.
    for (const argv of [
      ["project", "get", "hidden"],
      ["task", "get", hiddenTask.id],
      ["task", "comment", "list", hiddenTask.id],
      ["task", "create", "--title", "x", "--project", "hidden"],
      ["task", "update", docsTask.id, "--project", "hidden"],
      ["agent", "get", "hidden-bot"],
      ["skill", "get", "hidden-skill"],
      ["asset", "list", "hidden"],
      ["user", "get", "root"],
      ["secret", "list", "--project", "hidden"],
      ["run", "get", hiddenTask.id],
    ]) {
      await w.fail(argv, "not_found", { as: "mara" });
    }
    await w.fail(["project", "access", "hidden"], "forbidden", { as: "mara" });

    // Owner-only for everyone else, including project admins.
    for (const argv of [
      ["config", "get"],
      ["config", "set", "timezone", "UTC"],
      ["run", "prune"],
      ["index", "rebuild"],
      ["user", "create", "--email", "x@test.example", "--slug", "x"],
      ["user", "update", "pat", "--role", "owner"],
      ["user", "delete", "vic"],
      ["user", "passwd", "root", "--password", "long-enough-1"],
      ["project", "create", "--name", "Mine", "--slug", "mine"],
      ["project", "delete", "docs"],
      ["channel", "create", "--slug", "x", "--label", "x"],
      ["channel", "update", "ops", "--label", "x"],
      ["channel", "reorder", "--slugs", "ops"],
      ["channel", "delete", "ops"],
      ["tag", "create", "--slug", "x", "--label", "x"],
      ["tag", "update", "seo", "--label", "x"],
      ["tag", "delete", "seo"],
      ["agent", "create", "--name", "x", "--slug", "x", "--runtime", "codex", "--global"],
      ["agent", "update", "shared", "--name", "x"],
      ["skill", "create", "--slug", "x", "--name", "x", "--dir", dir],
      ["skill", "disable", "house"],
      ["secret", "list"],
      ["secret", "set", "GLOBAL_KEY", "--global"],
      ["secret", "resolve", "DOCS_KEY", "--project", "docs", "--show"],
      ["schedule", "tick"],
    ]) {
      await w.fail(argv, "forbidden", { as: "pat", stdin: argv[0] === "secret" ? "value" : undefined });
    }

    // Members read. Only operators and project admins change work, and only admins change the project.
    for (const argv of [
      ["task", "create", "--title", "x", "--project", "docs"],
      ["task", "update", docsTask.id, "--title", "x"],
      ["task", "delete", docsTask.id],
      ["task", "duplicate", docsTask.id],
      ["task", "comment", "add", docsTask.id, "--body", "x"],
      ["task", "run", docsTask.id],
      ["agent", "update", "docs-bot", "--name", "x"],
      ["chat", "start"],
    ]) {
      await w.fail(argv, "forbidden", { as: "vic" });
    }
    for (const argv of [
      ["project", "update", "docs", "--name", "x"],
      ["project", "grant", "docs", "--user", "mara", "--admin"],
      ["project", "revoke", "docs", "--user", "vic"],
      ["asset", "put", "docs", "x.txt", "--file", note],
      ["asset", "rm", "docs", "note.txt"],
      ["secret", "set", "X", "--project", "docs"],
      ["secret", "delete", "DOCS_KEY", "--project", "docs"],
    ]) {
      await w.fail(argv, "forbidden", { as: "mara", stdin: argv[0] === "secret" ? "value" : undefined });
    }

    // A run copies attachments from disk, so remote people may only name project files.
    const attach = await w.write("attach.json", { attachments: [{ kind: "file", name: "k", urlOrPath: "../../../certs/proxy.key" }] });
    await w.fail(["task", "create", "--title", "x", "--project", "docs", "--file", attach], "forbidden", { as: "mara" });
    const notList = await w.write("attach-bad.json", { attachments: "note.txt" });
    await w.fail(["task", "create", "--title", "x", "--project", "docs", "--file", notList], "invalid_object", { as: "mara" });
    await w.fail(["task", "create", "--title", "x", "--project", "docs", "--assign-agent", "hidden-bot"], "not_found", { as: "mara" });
  });

  assert.equal((await w.ok(["project", "access", "docs"], { as: "vic" })).users.length, 3);
  await w.ok(["asset", "get", "docs", "note.txt", "--out", `${w.root}/vic-note.txt`], { as: "vic" });
  const secret = await w.ok(["secret", "resolve", "DOCS_KEY", "--project", "docs"], { as: "vic" });
  assert.equal(JSON.stringify(secret).includes("docs-value"), false);
  const mine = await w.ok(["task", "create", "--title", "By Mara", "--project", "docs"], { as: "mara" });
  assert.equal((await w.stored(mine.id, "projects", "docs", "tasks", mine.id, "task.json")).row.project_slug, "docs");
  const comment = await w.ok(["task", "comment", "add", mine.id, "--body", "Mine"], { as: "mara" });
  assert.equal(comment.authorSlug, "mara");

  const files = await w.write("attach-ok.json", {
    attachments: [
      { id: crypto.randomUUID(), kind: "file", label: "Note", urlOrPath: "note.txt" },
      { id: crypto.randomUUID(), kind: "url", label: "Site", urlOrPath: "https://docs.test.example" },
    ],
  });
  const withFiles = await w.ok(["task", "create", "--title", "Files", "--project", "docs", "--file", files], { as: "mara" });
  assert.deepEqual(
    w.json("projects", "docs", "tasks", withFiles.id, "task.json").attachments.map((a: any) => a.urlOrPath),
    [w.file("projects", "docs", "assets", "note.txt"), "https://docs.test.example"],
  );

  // People see notices sent to them and notices about tasks they can read. They clear only their own and unaddressed ones.
  const notices = {
    hers: await w.notice({ assignedToUserSlug: "mara" }),
    shared: await w.notice({ taskId: docsTask.id }),
    vics: await w.notice({ taskId: docsTask.id, assignedToUserSlug: "vic" }),
    hidden: await w.notice({ taskId: hiddenTask.id }),
    general: await w.notice(),
  };
  const ids = (rows: any[]) => rows.map((n) => n.id).sort();
  assert.deepEqual(ids(await w.ok(["notification", "list"], { as: "mara" })), [notices.hers, notices.shared, notices.vics].sort());
  await w.unchanged(async () => {
    for (const id of [notices.hidden, notices.general]) {
      await w.fail(["notification", "get", id], "not_found", { as: "mara" });
      await w.fail(["notification", "seen", id], "not_found", { as: "mara" });
    }
    await w.fail(["notification", "seen", notices.vics], "forbidden", { as: "mara" });
    await w.fail(["notification", "seen-all", "--user", "vic"], "forbidden", { as: "mara" });
  });
  await w.ok(["notification", "seen", notices.hers], { as: "mara" });
  assert.deepEqual(await w.ok(["notification", "seen-all"], { as: "mara" }), { count: 1 });
  const read = await w.sql("SELECT id FROM objects WHERE type = 'notification' AND status = 'read'");
  assert.deepEqual(ids(read), [notices.hers, notices.shared].sort());

  // Applying an agent change from chat needs the same rights as changing the agent.
  for (const [slug, allowed] of [["docs-bot", true], ["shared", false]] as const) {
    const chat = await w.ok(["chat", "start", "--agent", slug], { as: "mara" });
    await w.ok(["chat", "propose-agent", chat.id, "--personality", "Brief"], { as: "mara" });
    if (allowed) await w.ok(["chat", "apply", chat.id], { as: "mara" });
    else await w.unchanged(() => w.fail(["chat", "apply", chat.id], "forbidden", { as: "mara" }));
    assert.equal(w.json("agents", slug, "agent.json").personality === "Brief", allowed);
  }

  // A viewer who is a project admin can change that project and its access.
  await w.ok(["project", "update", "docs", "--name", "Docs 2"], { as: "pat" });
  assert.equal(w.json("projects", "docs", "project.json").name, "Docs 2");
  await w.ok(["project", "grant", "site", "--user", "mara"], { as: "pat" });
  await w.ok(["project", "revoke", "site", "--user", "mara"], { as: "pat" });
  await w.ok(["asset", "put", "docs", "pat.txt", "--file", note], { as: "pat" });
  await w.ok(["secret", "set", "PAT_KEY", "--project", "docs"], { as: "pat", stdin: "pat-value" });
  await w.ok(["secret", "delete", "PAT_KEY", "--project", "docs"], { as: "pat" });
  await w.ok(["task", "update", mine.id, "--title", "By Pat"], { as: "pat" });
  await w.ok(["agent", "create", "--name", "Site bot", "--slug", "site-bot", "--runtime", "codex", "--project", "site"], { as: "pat" });
  assert.deepEqual(w.json("agents", "site-bot", "agent.json").projectSlugs, ["site"]);
  assert.equal(w.json("agents", "site-bot", "agent.json").isGlobal, false);
  await w.ok(["skill", "create", "--slug", "site-skill", "--name", "Site", "--dir", dir, "--agent", "site-bot"], { as: "pat" });
  await w.ok(["skill", "disable", "site-skill"], { as: "pat" });
  await w.ok(["agent", "retire", "site-bot"], { as: "pat" });

  // Role changes and revoked grants apply to the next request, without a new sign-in.
  await w.ok(["user", "update", "vic", "--role", "operator"]);
  await w.ok(["task", "update", mine.id, "--title", "By Vic"], { as: "vic" });
  await w.ok(["project", "revoke", "docs", "--user", "vic"]);
  await w.fail(["task", "get", mine.id], "not_found", { as: "vic" });
  for (const argv of [["channel", "list"], ["doctor"], ["runtime", "status"], ["daemon", "status"]]) {
    await w.fail(argv, "forbidden", { as: "vic" });
  }

  // An unreadable access file grants nothing.
  const { writeFile } = await import("node:fs/promises");
  await writeFile(w.file("projects", "docs", "access.json"), "{broken", "utf8");
  await w.fail(["project", "get", "docs"], "not_found", { as: "mara" });
  await w.fail(["project", "grant", "docs", "--user", "mara"], "invalid_json");
}

export const people: Group[] = [
  {
    name: "users",
    leaves: ["user list", "user get", "user create", "user update", "user delete", "user passwd"],
    passes: ["native", "proxy"],
    postgres: true,
    run: users,
  },
  {
    name: "access",
    leaves: ["project access", "project grant", "project revoke"],
    passes: ["native", "proxy"],
    postgres: true,
    run: access,
  },
  { name: "rbac", leaves: [], passes: ["proxy"], postgres: true, run: rbac },
];
