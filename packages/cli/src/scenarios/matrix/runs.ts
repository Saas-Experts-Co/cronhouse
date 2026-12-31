import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { block, OWNER, waitFor, type Group, type World } from "./world.js";

type Script = { turns?: unknown[]; reviews?: unknown[]; analysis?: unknown; suggest?: unknown };
export type Job = { task: string; run: string; dir: string[] };
const APPROVED = {
  verdict: "complete",
  reason: "Everything is there.",
  next_action: null,
  requirements: [{ requirement: "The task", verdict: "satisfied", evidence: "The report" }],
};
const FAILED = block({ status: "failure", message: null, error: "No access to the site", outcome: null, completion: null });
const STEP = [{ title: "Work", outcomeKind: "report" }];

export async function crew(w: World): Promise<void> {
  await w.local(["project", "create", "--name", "Docs", "--slug", "docs"]);
  await w.local(["agent", "create", "--name", "Bot", "--slug", "bot", "--runtime", "codex"]);
  await w.local(["agent", "create", "--name", "Clo", "--slug", "clo", "--runtime", "claude"]);
}

export async function makeTask(
  w: World,
  name: string,
  script: Script,
  opts: { flags?: string[]; body?: Record<string, unknown>; agent?: string } = {},
): Promise<string> {
  const description = `Please do this. ${await w.script(name, script as Record<string, unknown>)}`;
  const file = await w.write(`${name}.json`, { description, subtasks: STEP, ...opts.body });
  const flags = ["--project", "docs", "--assign-agent", opts.agent ?? "bot", ...(opts.flags ?? [])];
  return (await w.ok(["task", "create", "--title", name, ...flags, "--file", file])).id;
}

export async function begin(w: World, name: string, script: Script, opts: Parameters<typeof makeTask>[3] & { run?: string[] } = {}): Promise<Job> {
  const task = await makeTask(w, name, script, opts);
  const run = await w.ok(["task", "run", task, "--detach", ...(opts.run ?? [])]);
  return { task, run: run.id, dir: ["projects", "docs", "tasks", task, "runs", run.id] };
}

export const runFile = (w: World, job: Job) => w.json(...job.dir, "run.json");
export const taskFile = (w: World, job: Job) => w.json("projects", "docs", "tasks", job.task, "task.json");
const driven = (w: World, job: Job) => existsSync(w.file(...job.dir, "worker.lock"));

/** Natively the test drives the run. Over the proxy the daemon must do it unasked. */
export async function settle(w: World, job: Job, status: string): Promise<any> {
  if (w.pass === "native") {
    assert.deepEqual(await w.local(["run-worker", "--run-id", job.run], { timeoutMs: 180_000 }), { id: job.run, status });
  } else {
    await waitFor(`run ${job.run} to stop`, async () => !["planning", "running"].includes(runFile(w, job).status) && !driven(w, job), 180_000);
  }
  const run = runFile(w, job);
  assert.equal(run.status, status, `${run.failureText}`);
  assert.equal((await w.row(job.run))!.status, status);
  return run;
}

const turnsOf = (w: World, script: string, kind = "turn") => w.log("calls").filter((c) => c.script === script && c.kind === kind);

async function runs(w: World): Promise<void> {
  await crew(w);
  const mara = await w.person("mara", "operator");
  await w.local(["channel", "create", "--slug", "ops", "--label", "Ops"]);
  await w.local(["channel", "notices", "set", "ops", "--kind", "runFailed", "--mode", "selected_users", "--user", "mara"]);
  await w.local(["secret", "set", "TOKEN"], { stdin: "secret-value-9" });
  await w.local(["asset", "put", "docs", "brief.md", "--file", await w.write("brief.md", "Read me")]);
  const attached = await w.write("photo.png", "pixels");
  const rawDiagnostic = "Unstructured diagnostic: café\r\n";
  const rawBytes = Buffer.concat([Buffer.from(rawDiagnostic), Buffer.from([0xff])]);
  const split = rawBytes.indexOf(0xc3) + 1;
  const legacy = w.file("agents", "bot", "workspace");
  mkdirSync(legacy, { recursive: true });
  writeFileSync(path.join(legacy, "unrelated.txt"), "Do not stage me");
  // Agents name files either way. Files that are missing or outside the output folder are not recorded.
  const report = { kind: "report", reports: [{ path: "output/files/out.md" }, { path: "none.md", filename: "none.md" }, { path: "../../run.json" }, {}] };

  const plan = await begin(
    w,
    "plan",
    {
      turns: [
        { say: "done" },
        {
          tools: [
            { name: "runs_setPlan", args: { steps: [] } },
            { name: "runs_setPlan", args: { steps: [{ label: "Draft", notes: "Short", skill_slug: "task-writer" }, { label: "Publish", skill_slug: "ghost" }] } },
            { name: "runs_setStep", args: { stepId: "$LAST.currentStepId", activity: "Writing", percent: 40 } },
            { name: "tasks_spawnSubtask", args: { title: "Extra" } },
            { name: "reports_write", args: { filename: "../out.md", body: "# Out" } },
            { name: "secrets_resolve", args: { name: "TOKEN" } },
          ],
          events: ['  { "type": "note", "text": "halfway" }\r'],
          sleepMs: w.pass === "proxy" ? 1_600 : undefined,
          say: block({ outcome: report }),
        },
        { say: block({ outcome: report, completion: null }) },
        { say: block({ status: "continue", next_action: "Keep going", outcome: null }) },
        { say: block({ outcome: report, message: "All written." }) },
      ],
      reviews: ["not a review", { ...APPROVED, verdict: "continue", next_action: "Check links" }, APPROVED],
    },
    {
      body: {
        subtasks: [],
        contextFiles: ["brief.md", "../project.json", "none.md"],
        attachments: [{ id: "7f0c2f0e-6c1d-4a63-9a1c-2f1f3f0a7f11", kind: "file", label: "Photo", urlOrPath: attached }],
      },
    },
  );
  assert.equal(runFile(w, plan).runtime, "codex");
  assert.equal(runFile(w, plan).nativeAgent.name, "bot");
  assert.equal(w.has(...plan.dir, "work", "unrelated.txt"), false);
  assert.ok(w.has(...plan.dir, "work", ".codex", "agents", "bot.toml"));
  assert.equal(w.has(...plan.dir, "work", ".codex", "agents", "cronhouse.toml"), false);
  assert.equal(w.has(...plan.dir, "work", ".agents", "skills", "task-writer", "SKILL.md"), false);
  assert.equal(w.has(...plan.dir, "work", ".agents", "skills", "skill-builder", "SKILL.md"), false);
  const live = w.pass === "proxy"
    ? w.fetch("GET", `/v1/runs/${plan.run}/events`, { token: await w.token(), headers: { accept: "text/event-stream" } })
    : null;
  const fail = await begin(
    w,
    "fail",
    { turns: [{ say: FAILED, stdoutChunks: [rawBytes.subarray(0, split).toString("hex"), rawBytes.subarray(split).toString("hex")] }], analysis: { tools: [{ name: "analyze_task_run_failure", args: { summary_title: "No access", report_md: "The site refused the agent.", classification: "access" } }] } },
    { flags: ["--channel", "ops"], body: { subtasks: [{ title: "First", outcomeKind: "report" }, { title: "Second", outcomeKind: "report" }] } },
  );
  const noblock = await begin(w, "noblock", { turns: [{ say: "I forgot the format.", stdoutOnly: true }] });
  const toolfail = await begin(w, "toolfail", { turns: [{ tools: [{ name: "runs_fail", args: { reason: "Blocked by a captcha" } }] }] });
  const blocked = await begin(w, "blocked", {
    turns: [{ lsp: true, garbage: true, rpc: ["tools/list", "ping", "discover", "server/discover", "nope"], say: "done" }],
    reviews: [{ ...APPROVED, verdict: "blocked", reason: "The source is offline" }],
  });
  const looped = await begin(w, "looped", { turns: [{ say: block({ status: "continue", outcome: null, completion: null }) }], analysis: { exit: 1 } });
  const claude = await begin(w, "claude", { turns: [{ say: "done" }] }, {
    agent: "clo", run: ["--model", "m-9"], body: { stepSkillSlug: "task-writer" },
  });
  assert.ok(w.has(...claude.dir, "work", ".claude", "skills", "task-writer", "SKILL.md"));
  assert.equal(w.has(...claude.dir, "work", ".claude", "skills", "skill-builder", "SKILL.md"), false);

  if (live) {
    const text = (await live).body.toString("utf8");
    const progress = [...text.matchAll(/^event: progress\ndata: (.+)$/gm)].map((match) => JSON.parse(match[1]!));
    assert.ok(progress.some((p) => p.runStatus === "running" && p.taskStatus === "todo"
      && p.steps.some((step: any) => step.id === p.currentStepId && step.title === "Draft"
        && step.stepStatus === "in_progress" && step.percentComplete === 40)), JSON.stringify(progress));
    assert.deepEqual([progress.at(-1).runId, progress.at(-1).taskId, progress.at(-1).runStatus, progress.at(-1).taskStatus],
      [plan.run, plan.task, "completed", "done"]);
    assert.match(text, /event: run\ndata: .*halfway/);
    assert.match(text, /event: end\ndata: \{"status":"completed"\}/);
    const ids = [...text.matchAll(/^id: (\d+)$/gm)].map((match) => Number(match[1]));
    assert.deepEqual(ids, ids.map((_, index) => index + 1));
    assert.ok(ids.length > 0);
    const resumed = await w.fetch("GET", `/v1/runs/${plan.run}/events`, {
      token: await w.token(),
      headers: { accept: "text/event-stream", "Last-Event-ID": String(ids.at(-1)) },
    });
    const replay = resumed.body.toString("utf8");
    assert.match(replay, /event: progress\ndata: .*"runStatus":"completed"/);
    assert.match(replay, /event: end\ndata: \{"status":"completed"\}/);
    assert.doesNotMatch(replay, /event: run\n/);
  }
  const done = await settle(w, plan, "completed");
  assert.ok(w.has(...plan.dir, "work", ".agents", "skills", "task-writer", "SKILL.md"));
  assert.equal(w.has(...plan.dir, "work", ".agents", "skills", "skill-builder", "SKILL.md"), false);
  assert.deepEqual([done.finalSummary, done.nativeSessionId], ["All written.", "fake-plan"]);
  const planned = taskFile(w, plan);
  assert.equal(planned.status, "done");
  assert.deepEqual(planned.subtasks.map((s: any) => s.title), ["Draft", "Publish", "Extra"]);
  assert.equal(planned.subtasks[0].percentComplete, 40);
  assert.equal(done.currentStepId, planned.subtasks[0].id);
  assert.equal((await w.row(plan.task))!.status, "done");
  assert.equal(w.text(...plan.dir, "output", "files", "out.md"), "# Out");
  assert.equal(w.text(...plan.dir, "input", "context", "brief.md"), "Read me");
  assert.equal(w.text(...plan.dir, "input", "attachments", "photo.png"), "pixels");
  assert.equal(w.has(...plan.dir, "input", "context", "project.json"), false);
  const plans = w.toolResults("runs_setPlan");
  assert.equal(plans[0].ok, false);
  assert.match(plans[1].data.warnings[0], /ghost/);
  assert.deepEqual(w.toolResults("secrets_resolve"), [{ ok: true, data: { found: "workspace" } }]);
  assert.deepEqual(await w.leaks("secret-value-9", /vault/), []);
  assert.ok(turnsOf(w, "plan").some((c) => c.prompt === "Check links"));
  assert.ok(turnsOf(w, "plan").some((c) => c.prompt === "Keep going"));

  const failed = await settle(w, fail, "failed");
  assert.deepEqual([failed.failureKind, failed.failureText, failed.failureAnalysis.classification], ["agent_fail", "No access to the site", "access"]);
  assert.equal(w.text(...fail.dir, "output", "files", "failure-analysis.md"), "The site refused the agent.\n");
  const captured = Buffer.concat(w.jsonl(...fail.dir, "events.jsonl").filter((row) => row.stream === "stdout").map((row) =>
    row.base64 === undefined ? Buffer.from(row.text, "utf8") : Buffer.from(row.base64, "base64")));
  assert.deepEqual(captured.subarray(-rawBytes.length), rawBytes);
  assert.ok(turnsOf(w, "fail", "analysis").some((call) => call.prompt.includes(rawDiagnostic.trim())));
  assert.equal(taskFile(w, fail).status, "todo");
  const unread = await settle(w, noblock, "failed");
  assert.deepEqual([unread.failureKind, unread.failureAnalysis.classification], ["invalid_result", "agent_result_invalid"]);
  assert.match(w.text(...noblock.dir, "output", "files", "failure-analysis.md"), /stand-in runtime/);
  const refused = await settle(w, toolfail, "failed");
  assert.deepEqual([refused.failureText, refused.failureAnalysis.status], ["Blocked by a captcha", "completed"]);
  assert.equal((await settle(w, blocked, "failed")).failureText, "The source is offline");
  const rpc = Object.fromEntries(w.log("calls").filter((c) => c.kind === "rpc").map((c) => [c.method, c.reply]));
  assert.ok(rpc["tools/list"].result.tools.some((t: any) => t.name === "runs_fail"));
  assert.ok(rpc.discover.result.supported_versions.length && rpc.nope.error);
  assert.equal(rpc["server/discover"].error.code, -32601);
  const loop = await settle(w, looped, "failed");
  assert.deepEqual([loop.failureKind, loop.failureAnalysis.classification, loop.failureAnalysis.error], ["turn_limit", "loop", "analyzer exit 1"]);
  assert.equal(turnsOf(w, "looped").length, 40);
  const other = await settle(w, claude, "completed");
  assert.deepEqual([other.runtime, other.model], ["claude", "m-9"]);
  assert.ok(turnsOf(w, "claude")[0].argv.join(" ").includes("--model m-9"));
  if (w.pass === "proxy") {
    const stream = await w.fetch("GET", `/v1/runs/${claude.run}/events`, {
      token: await w.token(), headers: { accept: "text/event-stream" },
    });
    const text = stream.body.toString("utf8");
    assert.match(text, /event: progress\ndata: .*"runStatus":"completed"/);
    assert.match(text, /event: run\ndata: .*"type":"assistant"/);
  }

  // Reads.
  assert.deepEqual(await w.ok(["run", "get", plan.run]), done);
  const runIds = async (...argv: string[]) => (await w.ok<any[]>(["run", "list", ...argv])).map((r) => r.id).sort();
  assert.equal((await runIds()).length, 7);
  assert.deepEqual(await runIds("--task", plan.task), [plan.run]);
  assert.deepEqual(await runIds("--status", "completed"), [plan.run, claude.run].sort());
  const events = await w.ok<any[]>(["run", "events", plan.run]);
  assert.ok(events.some((event) => event.event?.text === "halfway"));
  assert.deepEqual(await w.ok(["run", "events", plan.run, "--since", "2"]), events.slice(2));
  const logs = await w.ok<any[]>(["run", "logs", plan.run]);
  assert.equal(w.has(...plan.dir, "logs", "stdout.log"), false);
  assert.ok(logs.some((l) => l.source === "stdout.log" && l.body.includes('  { "type": "note", "text": "halfway" }\r\n')));
  assert.ok(logs.some((l) => l.source === "last-message-2.txt"));

  // A run that started on an older version can still read its original log and events.
  writeFileSync(w.file(...fail.dir, "logs", "stdout.log"), "Older stdout entries\r\n");
  const eventFile = w.file(...fail.dir, "events.jsonl");
  const oldEvent = { at: "2026-01-01T00:00:00.000Z", event: { type: "note", text: "older event" } };
  writeFileSync(eventFile, `${JSON.stringify(oldEvent)}\n${readFileSync(eventFile, "utf8")}`);
  const mixedLogs = await w.ok<any[]>(["run", "logs", fail.run]);
  const mixedStdout = mixedLogs.find((log) => log.source === "stdout.log").body;
  assert.ok(mixedStdout.startsWith("Older stdout entries\r\n") && mixedStdout.endsWith(`${rawDiagnostic}�`));
  assert.deepEqual((await w.ok<any[]>(["run", "events", fail.run]))[0], oldEvent);

  const stored = w.json(...plan.dir, "output", "report.json");
  assert.deepEqual([stored.reportType, stored.runId, stored.summary, stored.files], ["task_outcome", plan.run, "All written.", [{ path: "out.md", filename: "out.md" }]]);
  assert.equal((await w.row(stored.id))!.type, "report");
  assert.deepEqual(await w.ok(["report", "get", stored.id]), stored);
  const reports = async (...argv: string[]) => (await w.ok<any[]>(["report", "list", ...argv])).map((r) => r.runId).sort();
  assert.deepEqual(await reports("--task", plan.task), [plan.run]);
  assert.deepEqual(await reports("--run", claude.run), [claude.run]);
  assert.equal((await reports("--type", "run_failure")).length, 5);
  const out = path.join(w.root, "report-out");
  await w.ok(["report", "get", stored.id, "--out", out]);
  assert.equal(readFileSync(path.join(out, "out.md"), "utf8"), "# Out");

  // Notices follow the channel's rules.
  const notices = async (...argv: string[]) => w.ok<any[]>(["notification", "list", ...argv]);
  const [forMara] = await notices("--user", "mara");
  assert.deepEqual([forMara.kind, forMara.runId, forMara.seen], ["run_failed", fail.run, false]);
  const { seen: _seen, ...record } = forMara;
  assert.deepEqual(w.json("notifications", `${forMara.id}.json`), record);
  assert.equal((await notices("--kind", "run_succeeded")).length, 2);
  await w.ok(["notification", "seen", forMara.id]);
  assert.equal((await w.row(forMara.id))!.status, "read");
  assert.equal((await w.ok(["notification", "get", forMara.id])).seen, true);
  assert.equal((await notices("--unread", "--user", "mara")).length, 0);
  assert.deepEqual(await w.ok(["notification", "seen-all", "--user", "mara"]), { count: 0 });
  assert.ok((await w.ok(["notification", "seen-all"])).count > 0);
  assert.equal((await w.sql("SELECT id FROM objects WHERE type = 'notification' AND status = 'unread'")).length, 0);
  assert.ok(mara.id);

  // Retry, from the start and from a step.
  const [, second] = taskFile(w, fail).subtasks;
  const retry = async (...argv: string[]): Promise<Job> => {
    const run = await w.ok(["run", "retry", fail.run, ...argv]);
    return { task: fail.task, run: run.id, dir: [...fail.dir.slice(0, -1), run.id] };
  };
  const again = await retry("--from-step", second.id);
  assert.deepEqual([runFile(w, again).priorFailedRunId, runFile(w, again).resumeFromStepId], [fail.run, second.id]);
  assert.equal(taskFile(w, fail).subtasks[0].stepStatus, "done");
  await settle(w, again, "failed");
  assert.ok(turnsOf(w, "fail").some((c) => c.prompt.includes("Analyze the prior run transcript") && c.prompt.includes(rawDiagnostic.trim())));
  const whole = await retry();
  assert.equal(runFile(w, whole).resumeFromStepId, null);
  await settle(w, whole, "failed");
  assert.deepEqual(await w.ok(["run", "analyze-failure", fail.run]), { status: "completed" });

  // A new plan can take over a step that exists, and keeps the ones it does not mention.
  const task = await makeTask(w, "replan", {}, { body: { subtasks: [{ title: "Old" }, { title: "Kept" }] } });
  const [old, kept] = w.json("projects", "docs", "tasks", task, "task.json").subtasks;
  await w.script("replan", {
    turns: [
      {
        tools: [
          { name: "runs_setPlan", args: { steps: [{ label: "Lost", absorbs_subtask_id: "ghost" }] } },
          { name: "runs_setPlan", args: { steps: [{ label: "Rewritten", notes: "New words", absorbs_subtask_id: old.id }, { label: "Added" }] } },
          { name: "runs_setStep", args: { stepId: old.id, activity: "Writing" } },
          { name: "runs_setStep", args: { stepId: kept.id, activity: "Next" } },
        ],
        say: FAILED,
      },
    ],
  });
  const started = await w.ok(["task", "run", task, "--detach"]);
  const replan: Job = { task, run: started.id, dir: ["projects", "docs", "tasks", task, "runs", started.id] };
  await settle(w, replan, "failed");
  const steps = taskFile(w, replan).subtasks;
  assert.deepEqual(steps.map((s: any) => s.title), ["Rewritten", "Added", "Kept"]);
  assert.deepEqual([steps[0].id, steps[0].description, steps[0].stepStatus, steps[2].id], [old.id, "New words", "done", kept.id]);
  assert.match(w.toolResults("runs_setPlan").find((r) => /Absorbed/.test(r.error ?? "")).error, /ghost/);

  // A long task may stop between check-ins. The daemon waits five minutes, so only the native pass drives it.
  if (w.pass === "native") {
    const long = await begin(w, "long", { turns: [{}, { say: block({ status: "running", outcome: null, completion: null }) }, { say: "done" }] }, { body: { longRunning: true } });
    assert.equal((await settle(w, long, "running")).waitingCheckIn, true);
    assert.equal((await settle(w, long, "running")).waitingCheckIn, true);
    await settle(w, long, "completed");
    assert.equal(turnsOf(w, "long").filter((c) => c.prompt.startsWith("This is a check-in")).length, 2);
  }

  const loose = (await w.ok(["task", "create", "--title", "Loose"])).id;
  const deleted = await makeTask(w, "deleted", {});
  await w.ok(["task", "delete", deleted]);
  await w.ok(["agent", "create", "--name", "Old", "--slug", "old", "--runtime", "codex"]);
  const orphan = await makeTask(w, "orphan", {}, { agent: "old" });
  await w.ok(["agent", "retire", "old"]);
  await w.unchanged(async () => {
    for (const [id, code] of [["ghost", "not_found"], [loose, "conflict"], [deleted, "conflict"], [orphan, "conflict"]]) {
      await w.fail(["task", "run", id!, "--detach"], code);
    }
    for (const leaf of ["get", "events", "logs", "pause", "resume", "cancel", "retry", "analyze-failure"]) await w.fail(["run", leaf, "ghost"], "not_found");
    await w.fail(["run", "resume", plan.run], "conflict");
    await w.fail(["report", "get", "ghost"], "not_found");
    await w.fail(["report", "get", "ghost", "--out", out], "not_found");
    await w.fail(["notification", "get", "ghost"], "not_found");
    await w.fail(["notification", "seen", "ghost"], "not_found");
  });
}

/** Agents do not always answer in the exact shape asked for. When the meaning is clear, the run must still read it. */
async function answers(w: World): Promise<void> {
  await crew(w);
  const { completion } = block();
  const pending = { requirements: [{ requirement: "The task", status: "pending", evidence: "Half done" }], remaining_work: [] };
  const cases: Array<{ name: string; turns: unknown[]; summary: string; files?: string[] }> = [
    { name: "noise", turns: [{ events: ["starting up"], say: `All set.\n${JSON.stringify(block({ message: "ok" }))}\nBye.` }], summary: "ok" },
    {
      name: "nested",
      turns: [{ stdoutOnly: true, say: JSON.stringify({ status: "success", report: { tickets: [{ id: "A-1" }, { id: "A-2" }] }, completion, cronhouse_result: 1, message: "done" }) }],
      summary: "done",
    },
    { name: "pretty", turns: [{ stdoutOnly: true, say: JSON.stringify(block({ message: "spaced" }), null, 2) }], summary: "spaced" },
    {
      name: "path",
      turns: [{ files: { "report.md": "# Rows" }, say: { cronhouse_result: 1, status: "success", message: "Listed the rows", report: "output/files/report.md", completion } }],
      summary: "Listed the rows",
      files: ["report.md"],
    },
    {
      name: "inner",
      turns: [{ files: { "access.md": "# Access" }, say: { cronhouse_result: 1, status: "success", outcome: { kind: "report", report: "output/files/access.md", message: "Reported the tickets." }, completion } }],
      summary: "Reported the tickets.",
      files: ["access.md"],
    },
    { name: "complete", turns: [{ say: { cronhouse_result: 1, status: "complete", completion } }], summary: "Task completed." },
    { name: "nostatus", turns: [{ say: { cronhouse_result: 1, completion } }], summary: "Task completed." },
    { name: "unfinished", turns: [{ say: block({ message: "Too soon", completion: pending }) }, { say: block({ message: "Now done" }) }], summary: "Now done" },
  ];
  const jobs: Job[] = [];
  for (const c of cases) jobs.push(await begin(w, c.name, { turns: c.turns }));
  const failure = await begin(w, "reason", { turns: [{ say: { cronhouse_result: 1, status: "failure", message: "brief.md is missing" } }] });

  await Promise.all(
    cases.map(async (c, i) => {
      const job = jobs[i]!;
      assert.equal((await settle(w, job, "completed")).finalSummary, c.summary, c.name);
      assert.equal(taskFile(w, job).status, "done");
      const report = w.json(...job.dir, "output", "report.json");
      assert.deepEqual(report.files, (c.files ?? []).map((name) => ({ path: name, filename: name })), c.name);
    }),
  );
  assert.match(turnsOf(w, "unfinished")[1].prompt, /unfinished or blocked work/);
  const failed = await settle(w, failure, "failed");
  assert.deepEqual([failed.failureKind, failed.failureText], ["agent_fail", "brief.md is missing"]);

  // Codex drops a tool server whose arguments contain spaces, so the launch must have none wherever the home is.
  const work = turnsOf(w, "noise")[0].cwd;
  const server = JSON.parse(readFileSync(path.join(work, ".mcp.json"), "utf8")).mcpServers.cronhouse;
  assert.deepEqual(server.args, ["cronhouse-mcp.mjs"]);
  const toml = readFileSync(path.join(work, ".codex", "config.toml"), "utf8");
  for (const line of [`command = ${JSON.stringify(server.command)}`, "args = [\"cronhouse-mcp.mjs\"]", "required = true"]) {
    assert.ok(toml.split("\n").includes(line), line);
  }
}

async function workspaceConnectors(w: World): Promise<void> {
  await crew(w);
  const workspace = w.file("workspace");
  mkdirSync(workspace, { recursive: true });
  writeFileSync(path.join(workspace, "inventory.mjs"), [
    'import { createInterface } from "node:readline";',
    'for await (const line of createInterface({ input: process.stdin })) {',
    '  const request = JSON.parse(line);',
    '  if (request.id === undefined) continue;',
    '  const body = { ok: true, data: { project: process.env.CRONHOUSE_PROJECT, run: process.env.CRONHOUSE_RUN_ID, chat: process.env.CRONHOUSE_CHAT_ID } };',
    '  const result = request.method === "tools/call" ? { content: [{ type: "text", text: JSON.stringify(body) }] } : {};',
    '  console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));',
    '}',
  ].join("\n"));
  const manifest = path.join(workspace, "mcp.json");
  writeFileSync(manifest, JSON.stringify({ servers: {
    shared_inventory: { entry: "inventory.mjs", grants: [{ scope: "workspace" }], tools: ["read_inventory"] },
    inventory_codex: { entry: "inventory.mjs", runtime: "codex", grants: [{ scope: "agent", agent: "bot", project: "docs" }], tools: ["read_inventory"] },
    inventory_claude: { entry: "inventory.mjs", runtime: "claude", grants: [{ scope: "project", project: "docs" }], tools: ["read_inventory"] },
    private_inventory: { entry: "inventory.mjs", grants: [{ scope: "agent", agent: "bot" }], tools: ["read_inventory"] },
  } }));

  for (const [server, agent] of [["inventory_codex", "bot"], ["inventory_claude", "clo"]] as const) {
    const name = `project-mcp-${agent}`;
    const job = await begin(w, name, { turns: [{ server, tools: [{ name: "read_inventory" }], say: "done" }] }, { agent });
    await settle(w, job, "completed");
    const config = w.json(...job.dir, "work", ".mcp.json");
    const expected = ["cronhouse", server, "shared_inventory"];
    if (agent === "bot") expected.push("private_inventory");
    assert.deepEqual(Object.keys(config.mcpServers).sort(), expected.sort());
    assert.deepEqual(w.toolResults("read_inventory").at(-1), { ok: true, data: { project: "docs", run: job.run } });
    const turn = turnsOf(w, name)[0];
    if (agent === "bot") assert.ok(turn.argv.includes('mcp_servers.inventory_codex.enabled_tools=["read_inventory"]'));
    else assert.ok(turn.argv.includes("--mcp-config"));
  }

  const defaultScript = await w.script("outside-connector-project", { turns: [{ server: "shared_inventory", tools: [{ name: "read_inventory" }], say: "done" }] });
  const defaultFile = await w.write("outside-connector-project.json", { description: defaultScript, subtasks: STEP });
  const other = (await w.ok(["task", "create", "--title", "outside-connector-project", "--assign-agent", "bot", "--file", defaultFile])).id;
  const run = await w.ok(["task", "run", other, "--detach"]);
  const job = { task: other, run: run.id, dir: ["projects", "default", "tasks", other, "runs", run.id] };
  await settle(w, job, "completed");
  assert.deepEqual(Object.keys(w.json(...job.dir, "work", ".mcp.json").mcpServers).sort(), ["cronhouse", "private_inventory", "shared_inventory"]);
  assert.deepEqual(w.toolResults("read_inventory").at(-1), { ok: true, data: { project: "default", run: run.id } });

  const chat = await w.ok(["chat", "start"]);
  const chatScript = await w.script("workspace-mcp-chat", { turns: [{ server: "shared_inventory", tools: [{ name: "read_inventory" }], say: "Read the inventory." }] });
  await w.ok(["chat", "send", chat.id, "--message", chatScript]);
  assert.deepEqual(Object.keys(w.json("chats", chat.id, "work", ".mcp.json").mcpServers), ["cronhouse", "shared_inventory"]);
  assert.deepEqual(w.toolResults("read_inventory").at(-1), { ok: true, data: { chat: chat.id } });

  const agentChat = await w.ok(["chat", "start", "--agent", "bot"]);
  const agentScript = await w.script("agent-mcp-chat", { turns: [{ server: "private_inventory", tools: [{ name: "read_inventory" }], say: "Read the agent inventory." }] });
  await w.ok(["chat", "send", agentChat.id, "--message", agentScript]);
  assert.deepEqual(Object.keys(w.json("chats", agentChat.id, "work", ".mcp.json").mcpServers).sort(), ["cronhouse", "private_inventory", "shared_inventory"]);

  const plan = await w.ok(["chat", "start", "--plan"]);
  const planScript = await w.script("workspace-mcp-plan", { turns: [{ say: "Here is a plan." }] });
  await w.ok(["chat", "send", plan.id, "--message", planScript]);
  assert.deepEqual(Object.keys(w.json("chats", plan.id, "work", ".mcp.json").mcpServers), ["cronhouse"]);

  if (w.pass === "proxy") {
    const member = "connector-member";
    await w.person(member, "operator");
    await w.ok(["project", "grant", "default", "--user", member]);
    await w.ok(["project", "grant", "docs", "--user", member]);
    const scopedTask = await makeTask(w, "scoped-mcp-chat-task", {});
    const scoped = await w.ok(["chat", "start", "--task", scopedTask, "--agent", "clo"], { as: member });
    const scopedScript = await w.script("project-mcp-chat", { turns: [{ server: "inventory_claude", tools: [{ name: "read_inventory" }], say: "Read the project inventory." }] });
    await w.ok(["chat", "send", scoped.id, "--message", scopedScript], { as: member });
    assert.deepEqual(Object.keys(w.json("chats", scoped.id, "work", ".mcp.json").mcpServers).sort(), ["cronhouse", "inventory_claude", "shared_inventory"]);
    assert.deepEqual(w.toolResults("read_inventory").at(-1), { ok: true, data: { project: "docs", chat: scoped.id } });
    await w.ok(["project", "revoke", "docs", "--user", member]);
    await w.fail(["chat", "send", scoped.id, "--message", "Read the inventory again"], "not_found", { as: member });
  }

  writeFileSync(manifest, JSON.stringify({ servers: {
    outside: { entry: "../inventory.mjs", grants: [{ scope: "workspace" }], tools: ["read_inventory"] },
  } }));
  const invalid = await begin(w, "invalid-project-mcp", { turns: [{ say: "done" }] });
  const failure = await settle(w, invalid, "failed");
  assert.equal(failure.failureKind, "invalid_config");
  assert.match(failure.failureText, /must stay inside the workspace/);
  assert.deepEqual(turnsOf(w, "invalid-project-mcp"), []);
}

/** Pausing, resuming and cancelling while the agent is working. */
async function control(w: World): Promise<void> {
  await crew(w);
  const slow = { turns: [{ sleepMs: 12_000, say: "done" }, { say: "done" }] };
  const paused = await begin(w, "paused", slow);
  const cancelled = await begin(w, "cancelled", { turns: [{ sleepMs: 90_000, say: "done" }] });
  const drivers =
    w.pass === "native"
      ? [paused, cancelled].map((job) => w.local(["run-worker", "--run-id", job.run], { timeoutMs: 180_000 }))
      : [];
  await waitFor("both agents to start", async () => turnsOf(w, "paused").length && turnsOf(w, "cancelled").length);
  await w.fail(["task", "run", paused.task, "--detach"], "conflict");
  await w.ok(["run", "pause", paused.run]);
  assert.equal(runFile(w, paused).status, "paused");
  await w.ok(["run", "cancel", cancelled.run, "--reason", "Changed my mind"]);

  await waitFor("both workers to let go", async () => !driven(w, paused) && !driven(w, cancelled));
  for (const out of await Promise.all(drivers)) assert.ok(["paused", "cancelled"].includes(out.status));
  // What the person asked for outlasts the turn that was already going.
  const stopped = runFile(w, cancelled);
  assert.deepEqual([stopped.status, stopped.cancelReason, stopped.failureKind], ["cancelled", "Changed my mind", null]);
  assert.equal((await w.row(cancelled.run))!.status, "cancelled");
  assert.deepEqual([runFile(w, paused).status, runFile(w, paused).nativeSessionId], ["paused", "fake-paused"]);

  await w.ok(["run", "resume", paused.run]);
  const resumed = await settle(w, paused, "completed");
  assert.equal(resumed.interruptedResumes, undefined);
  assert.ok(turnsOf(w, "paused")[1].argv.join(" ").includes("resume fake-paused"));

  // `task run` without --detach waits natively, and returns at once over the proxy.
  const task = await makeTask(w, "waits", { turns: [{ say: "done" }] });
  const started = await w.ok(["task", "run", task]);
  assert.equal(started.status, w.pass === "native" ? "completed" : "running");

  if (w.pass === "native") {
    const limited = await begin(w, "limited", { turns: [{ events: [{ type: "error", message: "429 Too Many Requests" }] }, { say: "done" }] });
    await settle(w, limited, "completed");
  }
}

async function proposals(w: World): Promise<void> {
  await crew(w);
  const gate = [{ title: "Choose" }, { title: "Delete old pages", outcomeKind: "report" }];
  const offer = (name: string, args: Record<string, unknown>, rest: unknown[] = []) =>
    begin(w, name, { turns: [{ tools: [{ name: "proposals_create", args }] }, ...rest, { say: "done" }] }, { body: { subtasks: gate } });
  const choices = [
    { id: "a", label: "Rewrite", follow_on_steps: [{ label: "Follow up", notes: "Tell them" }] },
    { id: "b", label: "Leave" },
  ];
  const jobs = {
    auto: await begin(w, "auto", { turns: [{ say: "done" }] }, { body: { subtasks: gate } }),
    asked: await begin(w, "asked", { turns: [{ say: block({ message: "Ship <it>?", outcome: { kind: "proposal" }, completion: null }) }, { say: "done" }] }),
    choice: await offer("choice", { prompt: "Which one?", payload: { choices, presentation: "cards" } }, [
      { tools: [{ name: "proposals_create", args: { prompt: "Which one?" } }, { name: "proposals_create", args: { prompt: "Another", requestKey: "extra" } }], say: "done" },
    ]),
    groups: await offer("groups", {
      prompt: "Pick from both",
      proposedEffects: [{ type: "delete_pages", count: 0 }],
      payload: { groups: [{ id: "g1", label: "One", choices }, { id: "g2", label: "Many", selection_mode: "multiple", choices }] },
    }),
    form: await offer("form", { prompt: "Fill in", html: '<form><script>alert(1)</script><a href="javascript:alert(1)" onclick="x()">x</a><input name=x></form>' }),
    redo: await offer("redo", { prompt: "Draft", html: "<p>v1</p>" }),
    no: await offer("no", { prompt: "Drop it?" }),
    list: await offer("list", { kind: "subtask_list", prompt: "Add these?", payload: { subtasks: [{ label: "Extra step" }] } }),
  };
  await Promise.all(Object.values(jobs).map((job) => settle(w, job, "needs_review")));
  const open = async (job: Job): Promise<any> => {
    const [found] = await w.ok<any[]>(["proposal", "list", "--run", job.run, "--status", "open"]);
    return found;
  };
  const file = (p: any) => w.json("projects", "docs", "tasks", p.taskId, "runs", p.runId, "proposals", `${p.id}.json`);
  const by = w.pass === "proxy" ? OWNER : null;

  // Before anything is approved, because the daemon continues approved runs in the background.
  const choice = await open(jobs.choice);
  await w.unchanged(async () => {
    await w.fail(["proposal", "approve", choice.id], "invalid_object");
    await w.fail(["proposal", "approve", choice.id, "--choice", "zzz"], "invalid_object");
    await w.fail(["proposal", "approve", choice.id, "--choice", "a,b"], "invalid_object");
  });

  const auto = await open(jobs.auto);
  assert.deepEqual(file(auto), auto);
  assert.deepEqual([(await w.row(auto.id))!.type, (await w.row(auto.id))!.status], ["proposal", "open"]);
  assert.equal(taskFile(w, jobs.auto).status, "needs_review");
  assert.deepEqual(await w.ok(["proposal", "get", auto.id]), auto);
  assert.equal((await w.ok<any[]>(["proposal", "list", "--task", jobs.auto.task])).length, 1);
  assert.equal((await w.ok<any[]>(["proposal", "list"])).length, 8);
  await w.ok(["proposal", "approve", auto.id, "--form-file", await w.write("form.json", { x: "yes" })]);
  assert.deepEqual([file(auto).status, file(auto).resolutionPayload, file(auto).resolvedByUserSlug], ["approved", { answers: { x: "yes" } }, by]);
  assert.equal((await w.row(auto.id))!.status, "approved");
  assert.equal(taskFile(w, jobs.auto).subtasks[0].stepStatus, "done");

  const asked = await open(jobs.asked);
  assert.match(asked.payload.html, /Ship &lt;it&gt;\?/);
  await w.ok(["proposal", "approve", asked.id]);

  await w.ok(["proposal", "approve", choice.id, "--choice", "a"]);
  assert.deepEqual(file(choice).resolutionPayload.choices.map((c: any) => c.id), ["a"]);
  assert.deepEqual(taskFile(w, jobs.choice).subtasks.map((s: any) => s.title), ["Choose", "Follow up", "Delete old pages"]);

  const groups = await open(jobs.groups);
  await w.fail(["proposal", "approve", groups.id, "--choice-ids", '{"g1":"a"}'], "invalid_object");
  await w.ok(["proposal", "approve", groups.id, "--choice-ids", '{"g1":"b","g2":["a","b"]}']);
  assert.deepEqual(file(groups).resolutionPayload.selected_choice_ids, { g1: "b", g2: ["a", "b"] });
  assert.equal(taskFile(w, jobs.groups).subtasks.find((s: any) => s.title === "Delete old pages").stepStatus, "skipped");

  const form = await open(jobs.form);
  assert.doesNotMatch(form.payload.html, /<script|javascript:|onclick/);
  assert.match(form.payload.html, /<input name=x>/);
  await w.ok(["proposal", "edit", form.id, "--file", await w.write("edit.json", { html: "<p>mine</p><script>x</script>" })]);
  assert.equal(file(form).payload.html.includes("<script"), false);
  assert.equal(file(form).status, "open");
  const split = await w.ok(["proposal", "split", form.id, "--title", "Later", "--project", "default"]);
  assert.deepEqual([w.json("projects", "default", "tasks", split.taskId, "task.json").title, (await w.row(split.taskId))!.project_slug], ["Later", "default"]);
  const plain = await w.ok(["proposal", "split", form.id]);
  assert.equal(w.json("projects", "docs", "tasks", plain.taskId, "task.json").title, "Fill in");
  await w.ok(["proposal", "edit", form.id, "--and-approve"], { stdin: JSON.stringify({ html: "<p>final</p>" }) });
  assert.deepEqual([file(form).status, file(form).resolutionPayload], ["edited_then_approved", { html: "<p>final</p>" }]);

  const no = await open(jobs.no);
  await w.ok(["proposal", "reject", no.id, "--reason", "Not now"]);
  assert.deepEqual([file(no).status, file(no).redoInstructions], ["rejected", "Not now"]);
  assert.deepEqual([runFile(w, jobs.no).status, runFile(w, jobs.no).cancelReason], ["cancelled", "Not now"]);

  const redo = await open(jobs.redo);
  await w.script("redo", {
    turns: [null, { tools: [{ name: "proposals_regenerate", args: { id: redo.id, payload: { html: "<p>v2</p>", follow_on_steps: [{ label: "Send it" }], execution_note_for_downstream: "Keep the archive" } } }] }, { say: "done" }],
  });
  await w.ok(["proposal", "redo", redo.id, "--instructions", "Shorter"]);
  await settle(w, jobs.redo, "needs_review");
  assert.deepEqual([file(redo).status, file(redo).payload.html], ["open", "<p>v2</p>"]);
  assert.ok(turnsOf(w, "redo").some((c) => c.prompt.includes("Shorter")));
  await w.ok(["proposal", "approve", redo.id]);
  assert.deepEqual(taskFile(w, jobs.redo).subtasks.map((s: any) => s.title), ["Choose", "Send it", "Delete old pages"]);
  assert.equal(taskFile(w, jobs.redo).subtasks[2].description, "Keep the archive");
  await w.ok(["proposal", "approve", (await open(jobs.list)).id]);
  assert.deepEqual(taskFile(w, jobs.list).subtasks.map((s: any) => s.title), ["Choose", "Extra step", "Delete old pages"]);

  await Promise.all([jobs.auto, jobs.asked, jobs.choice, jobs.groups, jobs.form, jobs.redo, jobs.list].map((job) => settle(w, job, "completed")));
  // Once decided, the agent cannot ask again.
  const repeats = w.toolResults("proposals_create").filter((r) => r.ok === false);
  assert.match(repeats[0].error, /already made/);
  const extra = (await w.ok<any[]>(["proposal", "list", "--run", jobs.choice.run])).find((p) => p.requestKey === "extra");
  assert.deepEqual([extra.status, extra.redoInstructions], ["rejected", "already resolved"]);

  // Giving up withdraws what was still being asked.
  const quit = await begin(w, "quit", {
    turns: [{ tools: [{ name: "proposals_create", args: { prompt: "Still there?" } }, { name: "runs_fail", args: { reason: "Gave up" } }] }],
  });
  await settle(w, quit, "failed");
  const [dropped] = await w.ok<any[]>(["proposal", "list", "--run", quit.run]);
  assert.deepEqual([dropped.status, dropped.redoInstructions], ["rejected", "run failed"]);

  await w.unchanged(async () => {
    const edit = ["--file", await w.write("edit.json", { html: "x" })];
    for (const [id, code] of [["ghost", "not_found"], [auto.id, "conflict"]]) {
      await w.fail(["proposal", "approve", id], code);
      await w.fail(["proposal", "reject", id], code);
      await w.fail(["proposal", "redo", id, "--instructions", "x"], code);
      await w.fail(["proposal", "edit", id, ...edit], code);
    }
    await w.fail(["proposal", "get", "ghost"], "not_found");
    await w.fail(["proposal", "split", "ghost"], "not_found");
    await w.fail(["proposal", "split", auto.id, "--project", "ghost"], "not_found");
  });
}

async function schedule(w: World): Promise<void> {
  await crew(w);
  const past = "2020-01-01T00:00:00.000Z";
  const quick = { turns: [{ say: "done" }] };
  const daily = await makeTask(w, "daily", quick, { flags: ["--cron", "0 9 * * *"] });
  const moved = await makeTask(w, "moved", quick, { flags: ["--cron", "0 9 * * *"] });
  const held = await makeTask(w, "held", quick, { flags: ["--cron", "0 9 * * *"] });
  const later = await makeTask(w, "later", quick, { flags: ["--due", "2099-01-01T00:00:00.000Z"] });
  const row = async (id: string) => (await w.sql("SELECT * FROM schedules WHERE task_id = ?", id))[0]!;
  const planned = (await row(moved)).next_fire_at;
  assert.match(planned, /T09:00:00\.000Z$/);
  assert.ok(Date.parse(planned) > Date.now() && Date.parse(planned) <= Date.now() + 24 * 60 * 60_000);
  await w.ok(["task", "update", held, "--pause-repeat"]);
  await w.ok(["task", "move-next", moved, "--at", new Date(Date.now() + 60_000).toISOString()]);
  const due = await makeTask(w, "due", quick, { flags: ["--due", past] });
  await w.sql("UPDATE schedules SET next_fire_at = ?", past);

  const started = async (id: string) => (await w.ok<any[]>(["run", "list", "--task", id])).length;
  const tick = await w.ok(["schedule", "tick"]);
  assert.ok(Array.isArray(tick.started));
  await waitFor("the due tasks to start", async () => (await started(daily)) && (await started(moved)) && (await started(due)));
  assert.deepEqual([await started(daily), await started(moved), await started(held), await started(later)], [1, 1, 0, 0]);
  if (w.pass === "native") assert.equal(tick.started.length, 3);
  assert.ok(Date.parse((await row(daily)).next_fire_at) > Date.now());
  // The moved run stands in for the planned one, so the next is the one after it.
  assert.ok(Date.parse((await row(moved)).next_fire_at) > Date.parse(planned));
  assert.equal(w.json("projects", "docs", "tasks", moved, "task.json").movedNextRunAt, null);
  assert.equal((await row(held)).next_fire_at, past);

  // A due date starts a task once, however that run ended.
  const [first] = await w.ok<any[]>(["run", "list", "--task", due]);
  if (w.pass === "native") await w.ok(["run", "cancel", first.id]);
  else await waitFor("the due run to finish", async () => (await w.ok(["run", "get", first.id])).status === "completed", 120_000);
  await w.ok(["schedule", "tick"]);
  assert.equal(await started(due), 1);
  if (w.pass === "native") {
    // A new due date starts it again. A task someone already finished is left alone.
    await w.ok(["task", "update", due, "--due", new Date().toISOString()]);
    const finished = await makeTask(w, "finished", quick, { flags: ["--due", past] });
    await w.ok(["task", "update", finished, "--status", "done"]);
    await w.ok(["schedule", "tick"]);
    assert.deepEqual([await started(due), await started(finished)], [2, 0]);
  }
}

function ageRun(w: World, job: Job, days: number): void {
  const file = runFile(w, job);
  const at = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  writeFileSync(w.file(...job.dir, "run.json"), `${JSON.stringify({ ...file, finishedAt: at, updatedAt: at }, null, 2)}\n`);
}

async function expiredJob(w: World, name: string): Promise<Job> {
  const job = await begin(w, name, { turns: [{ say: "done" }] });
  await w.ok(["run", "cancel", job.run]);
  ageRun(w, job, 40);
  return job;
}

function assertPruned(
  result: { pruned: Array<{ id: string; action: string; destination: string | null }> },
  job: Job,
  action: string,
  destination: string | null,
): void {
  if (!result.pruned.length) return;
  assert.deepEqual(
    result.pruned.map((row) => ({ id: row.id, action: row.action, destination: row.destination })),
    [{ id: job.run, action, destination }],
  );
}

async function retention(w: World): Promise<void> {
  await crew(w);
  const live = await begin(w, "retain-live", { turns: [{ sleepMs: 90_000, say: "done" }] });
  const fresh = await begin(w, "retain-fresh", { turns: [{ say: "done" }] });
  await w.ok(["run", "cancel", fresh.run]);
  const idle = await w.ok(["run", "prune"]);
  assert.deepEqual([idle.keepForDays, idle.onExpire, idle.pruned], [null, null, []]);

  await w.ok(["config", "set", "runs.keepForDays", "30"]);
  await w.ok(["config", "set", "runs.onExpire", "delete"]);
  const doomedDelete = await begin(w, "retain-delete", { turns: [{ say: "done" }] });
  await settle(w, doomedDelete, "completed");
  const report = w.json(...doomedDelete.dir, "output", "report.json");
  ageRun(w, doomedDelete, 40);
  const deleted = await w.ok(["run", "prune"]);
  assertPruned(deleted, doomedDelete, "delete", null);
  await w.gone(doomedDelete.run, ...doomedDelete.dir, "run.json");
  await w.gone(report.id, ...doomedDelete.dir, "output", "report.json");
  assert.equal(w.has(...fresh.dir, "run.json"), true);
  assert.equal(w.has(...live.dir, "run.json"), true);
  assert.equal((await w.row(fresh.run))!.status, "cancelled");
  assert.ok(await w.row(live.run));

  await w.ok(["config", "set", "runs.onExpire", "zip"]);
  const doomedZip = await expiredJob(w, "retain-zip");
  const zipRel = ["workspace", "run-archive", "docs", doomedZip.task, `${doomedZip.run}.zip`];
  assertPruned(await w.ok(["run", "prune"]), doomedZip, "zip", zipRel.join("/"));
  await w.gone(doomedZip.run, ...doomedZip.dir, "run.json");
  assert.equal(readFileSync(w.file(...zipRel)).subarray(0, 2).toString(), "PK");

  await w.ok(["config", "set", "runs.onExpire", "move"]);
  const doomedMove = await expiredJob(w, "retain-move");
  const dest = ["workspace", "run-backup", "docs", doomedMove.task, doomedMove.run];
  assertPruned(await w.ok(["run", "prune"]), doomedMove, "move", dest.join("/"));
  await w.gone(doomedMove.run, ...doomedMove.dir, "run.json");
  assert.equal(w.json(...dest, "run.json").id, doomedMove.run);
  await w.ok(["run", "cancel", live.run]);
}

export const running: Group[] = [
  {
    name: "runs",
    leaves: [
      "run list", "run get", "run events", "run logs", "run retry", "run analyze-failure", "report list", "report get",
      "notification list", "notification get", "notification seen", "notification seen-all",
    ],
    passes: ["native", "proxy"],
    run: runs,
  },
  { name: "answers", leaves: [], passes: ["native", "proxy"], run: answers },
  { name: "workspace-connectors", leaves: [], passes: ["native", "proxy"], run: workspaceConnectors },
  { name: "control", leaves: ["task run", "run pause", "run resume", "run cancel"], passes: ["native", "proxy"], postgres: true, run: control },
  { name: "retention", leaves: ["run prune"], passes: ["native", "proxy"], postgres: true, run: retention },
  {
    name: "proposals",
    leaves: ["proposal list", "proposal get", "proposal approve", "proposal edit", "proposal reject", "proposal redo", "proposal split"],
    passes: ["native", "proxy"],
    run: proposals,
  },
  { name: "schedule", leaves: ["schedule tick"], passes: ["native", "proxy"], postgres: true, run: schedule },
];
