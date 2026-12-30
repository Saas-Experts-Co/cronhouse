import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { crew, makeTask, runFile, settle, taskFile, type Job } from "./runs.js";
import { OWNER, waitFor, type Group, type World } from "./world.js";

async function chat(w: World): Promise<void> {
  await crew(w);
  const pack = path.dirname(await w.write("pack/SKILL.md", "# Pack\n"));
  const runnable = await makeTask(w, "runnable", { turns: [{ say: "done" }] });
  const main = await w.ok(["chat", "start", "--title", "Main", "--agent", "bot", "--runtime", "codex", "--model", "m-3", "--skill", "task-writer"]);
  const file = () => w.json("chats", main.id, "session.json");
  assert.deepEqual(file(), main);
  assert.deepEqual(
    [main.title, main.mode, main.userSlug, main.agentSlug, main.model, main.scope.skillSlug],
    ["Main", "agent", w.pass === "proxy" ? OWNER : null, "bot", "m-3", "task-writer"],
  );
  assert.deepEqual([(await w.row(main.id))!.type, (await w.row(main.id))!.title], ["chat", "Main"]);
  assert.deepEqual(await w.ok(["chat", "history", main.id]), []);

  const tools = await w.script("tools", {
    turns: [
      {
        tools: [
          { name: "tasks_create", args: { title: "From chat", description: "Words" } },
          { name: "tasks_get", args: { id: "$LAST.id" } },
          { name: "tasks_update", args: { id: "$LAST.id", title: "Renamed in chat" } },
          { name: "tasks_list", args: { search: "Renamed" } },
          { name: "tasks_get", args: { id: "ghost" } },
          { name: "skills_create", args: { slug: "chatty", name: "Chatty", dir: pack } },
          { name: "skills_update", args: { id: "chatty", name: "Chatty 2" } },
          { name: "runs_start", args: { taskId: runnable } },
          { name: "secrets_resolve", args: { name: "NOPE" } },
          { name: "runs_setStep", args: { stepId: "x" } },
          { name: "no_such_tool" },
        ],
        say: "Created it.",
      },
      { say: "Second reply." },
    ],
    suggest: { say: '```json\n{"schema_version":1,"title":"Drafted","subtasks":[{"title":"One"}]}\n```' },
  });
  assert.deepEqual(await w.ok(["chat", "send", main.id, "--message", `Add a task ${tools}`]), { reply: "Created it." });
  const [created] = w.toolResults("tasks_create");
  const task = await w.stored(created.data.id, "projects", "docs", "tasks", created.data.id, "task.json");
  assert.deepEqual([task.file.title, task.file.aiGenerated, task.file.createdByUserSlug], ["Renamed in chat", true, w.pass === "proxy" ? OWNER : null]);
  assert.equal(w.toolResults("tasks_list")[0].data.length, 1);
  assert.deepEqual(w.toolResults("tasks_get").map((r) => r.ok), [true, false]);
  assert.equal(w.json("skills", "chatty", "skill.json").name, "Chatty 2");
  assert.equal((await w.row(w.toolResults("runs_start")[0].data.id))!.type, "run");
  for (const name of ["secrets_resolve", "runs_setStep", "no_such_tool"]) assert.equal(w.toolResults(name)[0].ok, false, name);
  assert.equal(file().nativeSessionId, "fake-tools");
  assert.deepEqual(await w.ok(["chat", "send", main.id, "--message", "And then?"]), { reply: "Second reply." });
  const history = await w.ok<any[]>(["chat", "history", main.id]);
  assert.deepEqual(history, w.jsonl("chats", main.id, "messages.jsonl"));
  assert.deepEqual(history.map((m) => m.role), ["user", "assistant", "user", "assistant"]);

  const tasksBefore = (await w.sql("SELECT id FROM objects WHERE type = 'task'")).length;
  assert.equal((await w.ok(["chat", "suggest-task", main.id])).title, "Drafted");
  assert.equal((await w.sql("SELECT id FROM objects WHERE type = 'task'")).length, tasksBefore);

  assert.deepEqual(await w.ok(["chat", "apply", main.id]), { applied: false });
  await w.ok(["chat", "propose-agent", main.id, "--personality", "Calm", "--instructions", "Cite sources."]);
  assert.deepEqual(file().pendingAgentProposal, { personality: "Calm", instructions: "Cite sources." });
  assert.notEqual(w.json("agents", "bot", "agent.json").personality, "Calm");
  assert.deepEqual(await w.ok(["chat", "apply", main.id]), { applied: true });
  assert.equal(file().pendingAgentProposal, null);
  assert.equal(w.json("agents", "bot", "agent.json").personality, "Calm");
  assert.equal(w.text("agents", "bot", "AGENTS.md"), "Cite sources.");

  // Plan mode binds no tools.
  const plan = await w.ok(["chat", "start", "--plan", "--runtime", "claude"]);
  assert.deepEqual([plan.mode, plan.runtime, plan.model], ["plan", "claude", null]);
  const looks = await w.script("looks", { turns: [{ rpc: ["tools/list"], tools: [{ name: "tasks_create", args: { title: "Sneaky" } }], exit: 0 }] });
  await w.ok(["chat", "send", plan.id, "--message", looks]);
  assert.deepEqual(w.log("calls").find((c) => c.kind === "rpc").reply.result.tools, []);
  assert.match(w.toolResults("tasks_create").at(-1).error, /Plan mode/);
  assert.equal((await w.sql("SELECT id FROM objects WHERE title = 'Sneaky'")).length, 0);
  await w.fail(["chat", "suggest-task", plan.id], "invalid_object");

  // Chats about a run or a task start with what is known about it.
  const run = w.toolResults("runs_start")[0].data.id;
  const aboutRun = await w.ok(["chat", "start", "--run", run, "--task", runnable]);
  assert.deepEqual([aboutRun.scope.runId, aboutRun.scope.taskId], [run, runnable]);
  const quiet = await w.script("quiet", { turns: [{ say: "Noted." }] });
  await w.ok(["chat", "send", aboutRun.id, "--message", `Why? ${quiet}`]);
  const aboutTask = await w.ok(["chat", "start", "--task", runnable]);
  await w.ok(["chat", "send", aboutTask.id, "--message", `Improve it ${quiet}`]);
  const prompts = w.log("calls").filter((c) => c.script === "quiet").map((c) => c.prompt);
  assert.ok(prompts[0].includes(`scoped to run ${run}`) && prompts[1].includes(`Scoped task: ${runnable}`));
  assert.equal((await w.ok<any[]>(["chat", "list"])).length, 4);

  if (w.pass === "native") {
    const busy = await w.script("busy", { turns: [{ events: [{ type: "error", message: "429 Too Many Requests" }] }, { say: "Back now." }] });
    assert.deepEqual(await w.ok(["chat", "send", aboutTask.id, "--message", `Hello ${busy}`]), { reply: "Back now." });
  }
  const spoken = await w.script("spoken", { turns: [{ say: "Plain words." }] });
  assert.deepEqual(await w.ok(["chat", "send", plan.id, "--message", spoken]), { reply: "Plain words." });

  // The daemon has been working on the run the chat started. Let it finish, so it changes nothing below.
  await settle(w, { task: runnable, run, dir: ["projects", "docs", "tasks", runnable, "runs", run] }, "completed");
  await w.unchanged(async () => {
    await w.fail(["chat", "start", "--task", "not-a-uuid"], undefined);
    await w.fail(["chat", "send", "ghost", "--message", "x"], "not_found");
    for (const leaf of ["history", "propose-agent", "apply", "suggest-task"]) await w.fail(["chat", leaf, "ghost"], "not_found");
  });

  // Over the proxy the chat's tools have the sender's rights and no more.
  if (w.pass === "proxy") {
    await w.person("mara", "operator");
    await w.ok(["project", "create", "--name", "Site", "--slug", "site"]);
    await w.ok(["project", "grant", "site", "--user", "mara"]);
    const hers = await w.ok(["chat", "start"], { as: "mara" });
    const reach = await w.script("reach", {
      turns: [
        {
          tools: [
            { name: "tasks_create", args: { title: "Mine", project: "site" } },
            { name: "tasks_create", args: { title: "Not mine", project: "docs" } },
            { name: "tasks_get", args: { id: runnable } },
          ],
          say: "Tried.",
        },
      ],
    });
    await w.ok(["chat", "send", hers.id, "--message", reach], { as: "mara" });
    assert.deepEqual(w.toolResults("tasks_create").slice(-2).map((r) => r.ok), [true, false]);
    assert.equal(w.toolResults("tasks_get").at(-1).ok, false);
    assert.equal((await w.sql("SELECT id FROM objects WHERE title = 'Not mine'")).length, 0);
    assert.deepEqual((await w.ok<any[]>(["chat", "list"], { as: "mara" })).map((c) => c.id), [hers.id]);
    await w.fail(["chat", "history", main.id], "not_found", { as: "mara" });
  }
}

/** What the daemon does on its own: stuck runs, old notices, lost chats, and queued mail. */
async function upkeep(w: World): Promise<void> {
  await crew(w);
  await w.local(["config", "set", "email.from", "House <house@test.example>"]);
  await w.local(["config", "set", "email.apiKey", "SG.fake"]);
  await w.script("quick", { turns: [{ say: "done" }] });
  // Everything is set up before the daemon starts, so it finds it all on its first pass.
  const local = async (name: string, change: (run: any) => void, body: Record<string, unknown> = {}): Promise<Job> => {
    const file = await w.write(`${name}.json`, { description: "@@fake:quick", subtasks: [{ title: "Work", outcomeKind: "report" }], ...body });
    const task = await w.local(["task", "create", "--title", name, "--project", "docs", "--assign-agent", "bot", "--file", file]);
    const run = await w.local(["task", "run", task.id, "--detach"]);
    const job = { task: task.id, run: run.id, dir: ["projects", "docs", "tasks", task.id, "runs", run.id] };
    const stored = runFile(w, job);
    stored.nativeSessionId = "fake-old";
    change(stored);
    writeFileSync(w.file(...job.dir, "run.json"), JSON.stringify(stored), "utf8");
    if (stored.status !== run.status) await w.sql("UPDATE objects SET status = ? WHERE id = ?", stored.status, run.id);
    return job;
  };
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const jobs = {
    old: await local("old", (r) => (r.startedAt = ago(25 * 60))),
    lost: await local("lost", (r) => (r.lastHeartbeatAt = ago(3))),
    twice: await local("twice", (r) => Object.assign(r, { lastHeartbeatAt: ago(3), interruptedResumes: { [r.currentStepId]: 1 } })),
    // Both waited on a person or a timer, so neither counts as a crash.
    answered: await local("answered", (r) => Object.assign(r, { lastHeartbeatAt: ago(90), resumeRequestedAt: ago(1), interruptedResumes: { [r.currentStepId]: 1 } })),
    checkin: await local("checkin", (r) => Object.assign(r, { lastHeartbeatAt: ago(6), waitingCheckIn: true, interruptedResumes: { [r.currentStepId]: 1 } }), { longRunning: true }),
    queued: await local("queued", (r) =>
      Object.assign(r, {
        status: "failed",
        failureKind: "agent_fail",
        failureText: "x",
        failureAnalysis: { status: "queued", startedAt: null, finishedAt: null, classification: null, summaryTitle: null, error: null, reportPath: null },
      }),
    ),
    alive: await local("alive", (r) => Object.assign(r, { stalled: true })),
  };
  writeFileSync(w.file(...jobs.alive.dir, "worker.lock"), JSON.stringify({ pid: process.pid, role: "worker", startedAt: ago(1) }), "utf8");

  const stale = await w.notice({ createdAt: ago(8 * 24 * 60) });
  const fresh = await w.notice({ createdAt: ago(1) });
  const unaddressed = await w.notice({ createdAt: ago(1), assignedToUserSlug: "nobody" });
  const mailDown = path.join(w.root, "fake", "mail-down");
  writeFileSync(mailDown, "", "utf8");
  const chatId = (await w.local(["chat", "start", "--title", "Lost"])).id;
  await w.sql("DELETE FROM objects WHERE id = ?", chatId);

  await w.client(OWNER);
  const status = (job: Job) => runFile(w, job).status;
  await waitFor("the daemon to work through it", async () =>
    ["old", "twice"].every((k) => status(jobs[k as keyof typeof jobs]) === "failed") &&
    ["lost", "answered", "checkin"].every((k) => status(jobs[k as keyof typeof jobs]) === "completed"), 120_000);
  assert.equal(runFile(w, jobs.old).failureKind, "long_running_limit");
  assert.equal(runFile(w, jobs.twice).failureKind, "driver_lost");
  assert.equal(Object.values(runFile(w, jobs.lost).interruptedResumes)[0], 1);
  assert.ok(w.log("calls").some((c) => c.prompt?.startsWith("This is a check-in")));
  assert.equal(runFile(w, jobs.queued).failureAnalysis.status, "completed");
  assert.deepEqual([status(jobs.alive), runFile(w, jobs.alive).stalled], ["running", false]);
  assert.equal(taskFile(w, jobs.lost).status, "done");

  await w.gone(stale, "notifications", `${stale}.json`);
  // Mail that could not be sent stays queued. A notice for someone who is not here has nowhere to go.
  assert.ok(w.log("network").some((n) => n.to === "sendgrid"));
  assert.equal(w.json("notifications", `${fresh}.json`).emailedAt, null);
  assert.ok(w.json("notifications", `${unaddressed}.json`).emailedAt);
  rmSync(mailDown);
  await waitFor("the mail to go out", async () => Boolean(w.json("notifications", `${fresh}.json`).emailedAt), 60_000);
  const mail = w.log("network").find((n) => n.body.content[0].value.includes("There"));
  assert.deepEqual([mail.body.personalizations[0].to[0].email, mail.body.from], ["root@test.example", { email: "house@test.example", name: "House" }]);
  assert.equal((await w.row(chatId))!.title, "Lost");
  const daemon = await w.ok(["daemon", "status"]);
  assert.ok(daemon.running && daemon.lastTickAt && daemon.inFlight >= 1);
}

export const talking: Group[] = [
  {
    name: "chat",
    leaves: ["chat start", "chat send", "chat history", "chat list", "chat propose-agent", "chat apply", "chat suggest-task"],
    passes: ["native", "proxy"],
    run: chat,
  },
  { name: "upkeep", leaves: [], passes: ["proxy"], run: upkeep },
];
