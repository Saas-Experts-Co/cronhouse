import path from "node:path";
import { expectFail, expectMatch, expectNoMatch, expectOk, sh, type SuiteCtx } from "./exec.js";
import { agentCalls, asList, grepTree, MODEL, PROJECT, readUtf8, requireCodex, runRoot, writeBody, writeSecretFile } from "./helpers.js";
import { assert } from "./types.js";

export type CaseFn = (ctx: SuiteCtx) => Promise<{
  trigger: string;
  ids: Record<string, string | null | undefined>;
  evidence: Record<string, unknown>;
}>;

export const HARBOR_CASES: Array<{ id: string; title: string; run: CaseFn }> = [
  { id: "5.1", title: "Review the spring note — human-owned", run: scenario51 },
  { id: "5.2", title: "Flag SKUs below reorder — report now", run: scenario52 },
  { id: "5.3", title: "Propose a reorder, then write exceptions — HITL approve", run: scenario53 },
  { id: "5.4", title: "Triage the support backlog — choice, not the default", run: scenario54 },
  { id: "5.5", title: "Review event listings — due-date launch", run: scenario55 },
  { id: "5.6", title: "Audit a missing brief — failure, chat, retry", run: scenario56 },
  { id: "5.7", title: "Weekly desk note — cron, pause", run: scenario57 },
  { id: "5.8", title: "Which vault supplied the token — project wins", run: scenario58 },
  { id: "6.1", title: "Plan mode does not write", run: scenario61 },
  { id: "6.2", title: "Chat creates a task and proposes an agent edit", run: scenario62 },
  { id: "7", title: "Pause, resume, cancel", run: scenario7 },
];

type IdRow = { id: string; title?: string; status?: string };

async function scenario51(ctx: SuiteCtx) {
  const due = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const file = await writeBody(ctx, "5.1.json", {
    tagSlugs: ["weekly"],
    description: "Mara reads style.md and leaves comments. Cronhouse must not start a run.",
  });
  const task = expectOk<IdRow>(
    await sh(ctx, [
      "task",
      "create",
      "--title",
      "Review the spring catalog note",
      "--project",
      PROJECT,
      "--channel",
      "editorial",
      "--assign-user",
      "mara",
      "--due",
      due,
      "--file",
      file,
    ]),
    "task create",
  );
  expectFail(await sh(ctx, ["task", "run", task.id]), "task run refuses human-owned", "conflict");

  const listed = asList<IdRow>(expectOk(await sh(ctx, ["task", "list", "--project", PROJECT]), "task list"));
  assert(listed.some((t) => t.id === task.id), "default list missing the task", { listed });
  const mara = asList<IdRow>(expectOk(await sh(ctx, ["task", "list", "--assignee", "user:mara"]), "assignee list"));
  assert(mara.some((t) => t.id === task.id), "mara list missing the task");
  const recurring = asList<IdRow>(expectOk(await sh(ctx, ["task", "list", "--recurring"]), "recurring list"));
  assert(recurring.every((t) => t.id !== task.id), "human task appeared in recurring list");

  const human = await sh(ctx, ["task", "list", "--project", PROJECT], { json: false });
  expectMatch(human, /Review the spring catalog note/, "human task list");

  expectOk(await sh(ctx, ["schedule", "tick"]), "schedule tick");
  const runs = asList<IdRow>(expectOk(await sh(ctx, ["run", "list", "--task", task.id]), "run list"));
  assert(runs.length === 0, "scheduler started a run for a human due date", { runs });

  return {
    trigger: "task run refused; schedule tick ignored due",
    ids: { project: PROJECT, task: task.id, assignee: "mara" },
    evidence: { due, runCount: 0, humanList: human.stdout.trim() },
  };
}

async function scenario52(ctx: SuiteCtx) {
  requireCodex(ctx);
  const file = await writeBody(ctx, "5.2.json", {
    tagSlugs: ["inventory"],
    stepSkillSlug: "stock-check",
    contextFiles: ["stock.csv"],
    model: MODEL,
    outcomeKind: "report",
    description: "List SKUs whose on-hand is strictly below reorder. @@fake:stock",
  });
  const task = expectOk<IdRow>(
    await sh(ctx, [
      "task",
      "create",
      "--title",
      "Flag SKUs below reorder",
      "--project",
      PROJECT,
      "--channel",
      "ops",
      "--assign-agent",
      "researcher",
      "--file",
      file,
    ]),
    "task create",
  );
  const run = expectOk<IdRow>(
    await sh(ctx, ["task", "run", task.id, "--model", MODEL]),
    "task run",
  );
  assert(run.status === "completed", "run did not complete", { run });
  const reports = asList<{ id: string; summary?: string | null; files?: Array<{ path: string }> }>(
    expectOk(await sh(ctx, ["report", "list", "--run", run.id, "--type", "task_outcome"]), "report list"),
  );
  assert(reports.length >= 1 && reports[0], "missing success report", { reports });
  const report = expectOk<{ summary?: string | null }>(await sh(ctx, ["report", "get", reports[0].id]), "report get");
  const blob = `${report.summary ?? ""}\n${JSON.stringify(report)}`;
  assert(/SKU-104/.test(blob) && /SKU-221/.test(blob), "report missing below-threshold SKUs", { report });
  assert(!/SKU-110/.test(blob), "threshold SKU-110 leaked into the report", { report });
  const [turn] = await agentCalls(ctx, "stock");
  assert(turn.argv.includes(MODEL), "Codex was not given the model", { argv: turn.argv });
  const written = await readUtf8(path.join(runRoot(ctx, task.id, run.id), "output", "files", "skus.md"));
  assert(/SKU-104/.test(written), "report file is not under the run output", { written });
  const notices = asList<IdRow>(
    expectOk(await sh(ctx, ["notification", "list", "--kind", "run_succeeded", "--user", "jasen"]), "notices"),
  );
  assert(notices.length >= 1, "jasen has no run-succeeded notice", { notices });
  const assets = asList<{ relPath: string }>(expectOk(await sh(ctx, ["asset", "list", PROJECT]), "assets"));
  assert(assets.every((a) => a.relPath !== "skus.txt"), "report file leaked into project assets", { assets });

  return {
    trigger: "task run",
    ids: { project: PROJECT, agent: "researcher", skill: "stock-check", task: task.id, run: run.id },
    evidence: { model: MODEL, finalStatus: run.status, report: reports[0]?.id, fixtureIds: ["SKU-104", "SKU-221"] },
  };
}

async function scenario53(ctx: SuiteCtx) {
  requireCodex(ctx);
  const file = await writeBody(ctx, "5.3.json", {
    tagSlugs: ["hitl"],
    stepSkillSlug: "stock-check",
    contextFiles: ["stock.csv"],
    model: MODEL,
    subtasks: [
      { title: "Inspect the stock file", outcomeKind: "report" },
      { title: "Propose the below-threshold SKUs as an HTML form", outcomeKind: "proposal" },
      { title: "Write an exceptions report that lists only the approved SKUs", outcomeKind: "report" },
    ],
    description: "Do not place supplier orders. Stop for approval before the report. @@fake:reorder",
  });
  const task = expectOk<IdRow>(
    await sh(ctx, [
      "task",
      "create",
      "--title",
      "Propose a reorder, then write exceptions",
      "--project",
      PROJECT,
      "--channel",
      "ops",
      "--assign-agent",
      "researcher",
      "--file",
      file,
    ]),
    "task create",
  );
  const run = expectOk<IdRow>(
    await sh(ctx, ["task", "run", task.id, "--model", MODEL]),
    "task run",
  );
  const waiting = expectOk<IdRow>(await sh(ctx, ["task", "get", task.id]), "task get");
  assert(waiting.status === "needs_review", "task did not pause for review", { waiting, run });
  const proposals = asList<{ id: string; payload?: { html?: string } }>(
    expectOk(await sh(ctx, ["proposal", "list", "--run", run.id]), "proposal list"),
  );
  assert(proposals.length === 1 && proposals[0], "expected one proposal", { proposals });
  const asked = (await agentCalls(ctx, "reorder")).filter((c) => c.name === "proposals_create");
  assert(asked.length === 1 && asked[0].result.ok, "the proposal did not come from the agent", { asked });
  const html = String(proposals[0].payload?.html ?? JSON.stringify(proposals[0]));
  assert(/SKU-104/.test(html) && /SKU-221/.test(html), "proposal missing SKUs", { html });
  assert(!/SKU-110/.test(html), "proposal listed the threshold SKU", { html });
  const hitl = asList<IdRow>(
    expectOk(await sh(ctx, ["notification", "list", "--kind", "needs_intervention", "--user", "jasen"]), "hitl"),
  );
  assert(hitl.length >= 1, "jasen has no needs-intervention notice");
  const approved = expectOk<IdRow>(await sh(ctx, ["proposal", "approve", proposals[0].id]), "proposal approve");
  assert(approved.status === "approved", "proposal not approved", { approved });
  const finished = expectOk<IdRow>(
    await sh(ctx, ["run-worker", "--run-id", run.id]),
    "run-worker resume",
  );
  assert(finished.status === "completed", "run did not complete after approval", { finished });
  const outcome = JSON.stringify(expectOk(await sh(ctx, ["report", "list", "--run", run.id, "--type", "task_outcome"]), "report list"));
  assert(/SKU-104/.test(outcome) && /SKU-221/.test(outcome) && !/SKU-110/.test(outcome), "final report lists the wrong SKUs", { outcome });

  return {
    trigger: "task run; proposal approve",
    ids: {
      project: PROJECT,
      agent: "researcher",
      skill: "stock-check",
      task: task.id,
      run: run.id,
      proposal: proposals[0].id,
    },
    evidence: {
      model: MODEL,
      approval: "approve with no edits",
      taskStatusAtProposal: waiting.status,
      proposalStatus: approved.status,
      finalStatus: finished.status,
    },
  };
}

async function scenario54(ctx: SuiteCtx) {
  requireCodex(ctx);
  const file = await writeBody(ctx, "5.4.json", {
    tagSlugs: ["hitl"],
    stepSkillSlug: "ticket-group",
    contextFiles: ["tickets.json"],
    model: MODEL,
    subtasks: [
      { title: "Group the six tickets", outcomeKind: "report" },
      { title: "Propose a queue choice", outcomeKind: "proposal" },
      { title: "Report only the tickets in the approved queue", outcomeKind: "report" },
    ],
    description: "Group the tickets, ask which queue to work, then report on that queue. @@fake:tickets",
  });
  const task = expectOk<IdRow>(
    await sh(ctx, [
      "task",
      "create",
      "--title",
      "Triage the support backlog",
      "--project",
      PROJECT,
      "--channel",
      "ops",
      "--assign-agent",
      "researcher",
      "--file",
      file,
    ]),
    "task create",
  );
  expectOk(await sh(ctx, ["task", "run", task.id, "--model", MODEL]), "task run");
  const runs = asList<IdRow>(expectOk(await sh(ctx, ["run", "list", "--task", task.id]), "run list"));
  assert(runs[0], "missing run");
  const proposals = asList<{ id: string }>(
    expectOk(await sh(ctx, ["proposal", "list", "--run", runs[0].id]), "proposal list"),
  );
  assert(proposals[0], "no proposal");
  const approved = expectOk<{ status?: string; resolutionPayload?: { choices?: Array<{ id: string }> } }>(
    await sh(ctx, ["proposal", "approve", proposals[0].id, "--choice", "Access"]),
    "approve Access",
  );
  const kept = approved.resolutionPayload?.choices?.map((c) => c.id);
  assert(JSON.stringify(kept) === JSON.stringify(["Access"]), "choice was not Access", { approved });
  expectOk(await sh(ctx, ["run-worker", "--run-id", runs[0].id]), "run-worker resume");
  const last = (await agentCalls(ctx, "tickets")).filter((c) => c.kind === "turn").at(-1);
  assert(/Access/.test(last.prompt) && last.argv.includes("resume"), "the agent was not told the approved queue", { last });
  const reports = asList<{ id: string; summary?: string | null }>(
    expectOk(await sh(ctx, ["report", "list", "--run", runs[0].id, "--type", "task_outcome"]), "report list"),
  );
  const blob = JSON.stringify(reports);
  assert(/T-12/.test(blob) && /T-18/.test(blob), "Access tickets missing", { reports });
  assert(!/T-01/.test(blob) && !/T-22/.test(blob), "non-Access tickets leaked", { reports });

  return {
    trigger: "task run; proposal approve Access",
    ids: {
      project: PROJECT,
      agent: "researcher",
      skill: "ticket-group",
      task: task.id,
      run: runs[0].id,
      proposal: proposals[0].id,
    },
    evidence: { model: MODEL, approval: { choice: ["Access"] }, fixtureIds: ["T-12", "T-18"] },
  };
}

async function scenario55(ctx: SuiteCtx) {
  const file = await writeBody(ctx, "5.5.json", {
    stepSkillSlug: "listing-review",
    contextFiles: ["events.json", "style.md"],
    model: MODEL,
    description: "Name listings that lack a registration URL. @@fake:listings",
  });
  const task = expectOk<IdRow>(
    await sh(ctx, [
      "task",
      "create",
      "--title",
      "Review event listings",
      "--project",
      PROJECT,
      "--channel",
      "editorial",
      "--assign-agent",
      "editor",
      "--due",
      new Date(Date.now() - 1000).toISOString(),
      "--file",
      file,
    ]),
    "task create",
  );
  const before = asList<IdRow>(expectOk(await sh(ctx, ["run", "list", "--task", task.id]), "runs before tick"));
  assert(before.length === 0, "saving the task started a run", { before });
  const tick = expectOk<{ started: string[] }>(await sh(ctx, ["schedule", "tick"]), "schedule tick");
  assert(tick.started.length === 1, "tick did not start exactly one run", { tick });
  const again = expectOk<{ started: string[] }>(await sh(ctx, ["schedule", "tick"]), "second tick");
  assert(again.started.length === 0, "second tick started another run", { again });
  const runId = tick.started[0];
  assert(runId, "tick returned no run id", { tick });
  requireCodex(ctx);
  const finished = expectOk<IdRow>(
    await sh(ctx, ["run-worker", "--run-id", runId]),
    "run-worker",
  );
  const reports = asList<{ summary?: string | null }>(
    expectOk(await sh(ctx, ["report", "list", "--run", runId, "--type", "task_outcome"]), "report list"),
  );
  const blob = JSON.stringify(reports);
  assert(/EVT-2/.test(blob) && /EVT-4/.test(blob), "missing event ids", { reports });
  assert(!/EVT-1/.test(blob) && !/EVT-3/.test(blob), "complete listings leaked", { reports });
  const later = expectOk<{ started: string[] }>(await sh(ctx, ["schedule", "tick"]), "tick after the run");
  assert(later.started.length === 0, "a finished one-time task started again", { later });

  return {
    trigger: "schedule tick; run-worker",
    ids: { project: PROJECT, agent: "editor", skill: "listing-review", task: task.id, run: runId },
    evidence: { model: MODEL, finalStatus: finished.status, fixtureIds: ["EVT-2", "EVT-4"] },
  };
}

async function scenario56(ctx: SuiteCtx) {
  requireCodex(ctx);
  const file = await writeBody(ctx, "5.6.json", {
    model: MODEL,
    description: "The staged file brief.md is required. If it is absent, fail. Do not invent a brief. @@fake:brief",
  });
  const task = expectOk<IdRow>(
    await sh(ctx, [
      "task",
      "create",
      "--title",
      "Audit the missing brief",
      "--project",
      PROJECT,
      "--channel",
      "ops",
      "--assign-agent",
      "researcher",
      "--file",
      file,
    ]),
    "task create",
  );
  const failedRun = expectOk<IdRow>(
    await sh(ctx, ["task", "run", task.id, "--model", MODEL]),
    "task run",
  );
  const got = expectOk<IdRow & { failureText?: string }>(await sh(ctx, ["run", "get", failedRun.id]), "run get");
  assert(got.status === "failed", "first run was not failed", { got, failedRun });
  assert(/brief\.md/.test(got.failureText ?? ""), "the failure does not name the missing file", { got });
  const reports = asList<IdRow>(
    expectOk(await sh(ctx, ["report", "list", "--run", failedRun.id, "--type", "run_failure"]), "failure reports"),
  );
  assert(reports.length === 1, "missing failure report", { reports });
  const notices = asList<IdRow>(
    expectOk(await sh(ctx, ["notification", "list", "--kind", "run_failed", "--user", "jasen"]), "fail notices"),
  );
  assert(notices.length >= 1, "jasen has no run-failed notice");

  const chat = expectOk<{ id: string; scope?: { runId?: string } }>(
    await sh(ctx, ["chat", "start", "--title", "Why did this fail?", "--run", failedRun.id]),
    "chat start",
  );
  assert(chat.scope?.runId === failedRun.id, "chat is not scoped to the failed run", { chat });
  expectOk(
    await sh(ctx, ["chat", "send", chat.id, "--message", "What file is missing? @@fake:why-failed"]),
    "chat send",
  );
  const still = expectOk<IdRow>(await sh(ctx, ["task", "get", task.id]), "task after chat");
  assert(still.status !== "done", "chat marked the failed task done", { still });

  const attach = await writeBody(ctx, "5.6-retry.json", { contextFiles: ["brief.md"] });
  expectOk(await sh(ctx, ["task", "update", task.id, "--file", attach]), "attach brief");
  const retried = expectOk<{ id: string; priorFailedRunId?: string }>(
    await sh(ctx, ["run", "retry", failedRun.id]),
    "run retry",
  );
  assert(retried.priorFailedRunId === failedRun.id, "retry did not point at the failed run", { retried });
  const finished = expectOk<IdRow>(
    await sh(ctx, ["run-worker", "--run-id", retried.id]),
    "retry worker",
  );
  assert(finished.status === "completed", "retry did not complete with the brief attached", { finished });

  return {
    trigger: "task run fail; chat; run retry",
    ids: {
      project: PROJECT,
      agent: "researcher",
      task: task.id,
      failedRun: failedRun.id,
      retryRun: retried.id,
      chat: chat.id,
    },
    evidence: { model: MODEL, firstStatus: got.status, finalStatus: finished.status },
  };
}

async function scenario57(ctx: SuiteCtx) {
  const file = await writeBody(ctx, "5.7.json", {
    tagSlugs: ["weekly"],
    contextFiles: ["style.md"],
    liveContext: ["recent_reports"],
    model: MODEL,
    description: "Three bullets: what shipped, what is blocked, what is next.",
  });
  const task = expectOk<{ id: string; cronExpression?: string | null }>(
    await sh(ctx, [
      "task",
      "create",
      "--title",
      "Weekly desk note",
      "--project",
      PROJECT,
      "--channel",
      "editorial",
      "--assign-agent",
      "editor",
      "--cron",
      "0 9 * * 1",
      "--tz",
      "America/New_York",
      "--file",
      file,
    ]),
    "task create",
  );
  assert(task.cronExpression === "0 9 * * 1", "cron was not stored", { task });
  const doctor = expectOk<{ nextDue?: string | null }>(await sh(ctx, ["doctor"]), "doctor");
  assert(Boolean(doctor.nextDue), "doctor has no next due", { doctor });
  const paused = expectOk<{ recurringSchedulePaused?: boolean; cronExpression?: string | null }>(
    await sh(ctx, ["task", "update", task.id, "--pause-repeat"]),
    "pause-repeat",
  );
  assert(paused.recurringSchedulePaused === true, "pause-repeat did not pause", { paused });
  assert(paused.cronExpression === "0 9 * * 1", "pause-repeat cleared the cron text", { paused });
  expectOk(await sh(ctx, ["schedule", "tick"]), "tick while paused");
  const runs = asList<IdRow>(expectOk(await sh(ctx, ["run", "list", "--task", task.id]), "runs"));
  assert(runs.length === 0, "paused cron still fired", { runs });

  return {
    trigger: "cron register; pause-repeat; schedule tick",
    ids: { project: PROJECT, agent: "editor", task: task.id },
    evidence: { model: MODEL, cron: task.cronExpression, nextDue: doctor.nextDue, paused: true, runCount: 0 },
  };
}

async function scenario58(ctx: SuiteCtx) {
  const workspaceFile = await writeSecretFile(ctx, "workspace-home.txt", "workspace-home");
  const projectFile = await writeSecretFile(ctx, "project-harbor.txt", "project-harbor");
  expectOk(await sh(ctx, ["secret", "set", "DUMMY_TOKEN", "--global", "--from-file", workspaceFile]), "workspace secret");
  expectOk(
    await sh(ctx, ["secret", "set", "DUMMY_TOKEN", "--project", PROJECT, "--from-file", projectFile]),
    "project secret",
  );
  const resolved = expectOk<{ found?: string; value?: string }>(
    await sh(ctx, ["secret", "resolve", "DUMMY_TOKEN", "--project", PROJECT]),
    "resolve",
  );
  assert(resolved.found === "project", "project vault did not win", { resolved });
  expectNoMatch(
    await sh(ctx, ["secret", "resolve", "DUMMY_TOKEN", "--project", PROJECT], { json: false }),
    /project-harbor|workspace-home/,
    "resolve stdout must not print secret values",
  );
  const shown = expectOk<{ found?: string; value?: string }>(
    await sh(ctx, ["secret", "resolve", "DUMMY_TOKEN", "--project", PROJECT, "--show"]),
    "show",
  );
  assert(shown.value === "project-harbor", "unexpected project value", { shown });
  const workspaceOnly = expectOk<{ found?: string }>(await sh(ctx, ["secret", "resolve", "DUMMY_TOKEN"]), "workspace resolve");
  assert(workspaceOnly.found === "workspace", "workspace resolve missed", { workspaceOnly });

  requireCodex(ctx);
  const file = await writeBody(ctx, "5.8.json", {
    model: MODEL,
    description: "Resolve DUMMY_TOKEN. Report only project or workspace. Do not print the value. @@fake:vault",
  });
  const task = expectOk<IdRow>(
    await sh(ctx, [
      "task",
      "create",
      "--title",
      "Which vault supplied the token",
      "--project",
      PROJECT,
      "--channel",
      "ops",
      "--assign-agent",
      "researcher",
      "--file",
      file,
    ]),
    "task create",
  );
  const run = expectOk<IdRow>(
    await sh(ctx, ["task", "run", task.id, "--model", MODEL]),
    "task run",
  );
  const reports = asList<{ summary?: string | null }>(
    expectOk(await sh(ctx, ["report", "list", "--run", run.id, "--type", "task_outcome"]), "report list"),
  );
  const blob = JSON.stringify(reports);
  assert(/project/i.test(blob), "report does not say project", { reports });
  const leaks = await grepTree(runRoot(ctx, task.id, run.id), ["project-harbor", "workspace-home"]);
  assert(leaks.length === 0, "secret values leaked into the run tree", { leaks });
  const seen = JSON.stringify(await agentCalls(ctx, "vault"));
  assert(!/project-harbor|workspace-home/.test(seen), "the agent was given a secret value");

  return {
    trigger: "secret resolve; task run",
    ids: { project: PROJECT, agent: "researcher", task: task.id, run: run.id },
    evidence: { model: MODEL, found: resolved.found, secretValuesAbsent: true, grepHits: leaks },
  };
}

async function scenario61(ctx: SuiteCtx) {
  const before = asList<IdRow>(
    expectOk(await sh(ctx, ["task", "list", "--project", PROJECT, "--include-deleted"]), "list before"),
  );
  const chat = expectOk<{ id: string; mode?: string }>(
    await sh(ctx, ["chat", "start", "--title", "Subscriber thank-you", "--plan"]),
    "plan chat",
  );
  assert(chat.mode === "plan", "chat is not plan mode", { chat });
  const sent = expectOk<{ reply?: string }>(
    await sh(ctx, ["chat", "send", chat.id, "--message", "Draft a task that thanks a subscriber. @@fake:plan-draft"]),
    "chat send",
  );
  const after = asList<IdRow>(
    expectOk(await sh(ctx, ["task", "list", "--project", PROJECT, "--include-deleted"]), "list after"),
  );
  assert(after.length === before.length, "plan mode wrote a task", { before: before.length, after: after.length });
  const tried = (await agentCalls(ctx, "plan-draft")).find((c) => c.kind === "tool");
  assert(tried?.result?.ok === false, "plan mode did not refuse the write", { tried });

  return {
    trigger: "chat start --plan",
    ids: { project: PROJECT, chat: chat.id },
    evidence: { taskCountBefore: before.length, taskCountAfter: after.length, mode: chat.mode, reply: sent.reply },
  };
}

async function scenario62(ctx: SuiteCtx) {
  const beforeAgent = expectOk<{ personality?: string | null }>(await sh(ctx, ["agent", "get", "editor"]), "agent before");
  const chat = expectOk<{ id: string }>(await sh(ctx, ["chat", "start", "--agent", "editor"]), "agent chat");
  expectOk(
    await sh(ctx, ["chat", "propose-agent", chat.id, "--personality", "Quiet desk editor. Short sentences."]),
    "propose-agent",
  );
  const pending = expectOk<{ personality?: string | null }>(await sh(ctx, ["agent", "get", "editor"]), "agent pending");
  assert(pending.personality === beforeAgent.personality, "propose wrote the agent before apply", { pending, beforeAgent });
  const applied = expectOk<{ applied?: boolean }>(await sh(ctx, ["chat", "apply", chat.id]), "chat apply");
  assert(applied.applied === true, "apply did not write", { applied });
  const after = expectOk<{ personality?: string | null }>(await sh(ctx, ["agent", "get", "editor"]), "agent after");
  assert(after.personality === "Quiet desk editor. Short sentences.", "apply did not change personality", { after });

  const beforeTasks = asList<IdRow>(expectOk(await sh(ctx, ["task", "list", "--project", PROJECT]), "tasks before"));
  const createChat = expectOk<{ id: string }>(await sh(ctx, ["chat", "start"]), "chat start");
  expectOk(
    await sh(
      ctx,
      ["chat", "send", createChat.id, "--message", "Add a task titled Catalog leftover SKUs. @@fake:add-task"],
    ),
    "chat send",
  );
  const afterTasks = asList<IdRow>(expectOk(await sh(ctx, ["task", "list", "--project", PROJECT]), "tasks after"));
  const created = afterTasks.find((t) => t.title === "Catalog leftover SKUs");
  assert(created, "chat send did not create Catalog leftover SKUs", {
    before: beforeTasks.length,
    after: afterTasks.length,
  });
  const got = expectOk<{ aiGenerated?: boolean; assignedAgentSlug?: string | null; cronExpression?: string | null }>(
    await sh(ctx, ["task", "get", created.id]),
    "task get",
  );
  assert(got.aiGenerated === true, "aiGenerated is not true", { got });
  assert(got.assignedAgentSlug == null, "chat-created task assigned an agent", { got });
  assert(got.cronExpression == null, "chat-created task set cron", { got });

  return {
    trigger: "chat start; chat propose-agent; chat apply; chat send",
    ids: { project: PROJECT, task: created.id, agent: "editor", chat: chat.id },
    evidence: { personality: after.personality, aiGenerated: got.aiGenerated },
  };
}

async function scenario7(ctx: SuiteCtx) {
  const file = await writeBody(ctx, "7.json", { model: MODEL });
  const task = expectOk<IdRow>(
    await sh(ctx, [
      "task",
      "create",
      "--title",
      "Throwaway pause cancel",
      "--project",
      PROJECT,
      "--channel",
      "ops",
      "--assign-agent",
      "researcher",
      "--file",
      file,
    ]),
    "task create",
  );
  const run = expectOk<IdRow>(await sh(ctx, ["task", "run", task.id, "--detach"]), "task run --detach");
  expectOk(await sh(ctx, ["run", "pause", run.id]), "run pause");
  const paused = expectOk<IdRow>(await sh(ctx, ["run", "get", run.id]), "paused get");
  assert(paused.status === "paused", "run is not paused", { paused });
  expectOk(await sh(ctx, ["run", "resume", run.id]), "run resume");
  expectOk(await sh(ctx, ["run", "cancel", run.id, "--reason", "scenario 7"]), "run cancel");
  const got = expectOk<IdRow>(await sh(ctx, ["run", "get", run.id]), "cancelled get");
  assert(got.status === "cancelled", "run is not cancelled", { got });
  const success = asList<IdRow>(
    expectOk(await sh(ctx, ["report", "list", "--run", run.id, "--type", "task_outcome"]), "success reports"),
  );
  assert(success.length === 0, "cancelled run wrote a success report", { success });

  return {
    trigger: "task run --detach; run pause; resume; cancel",
    ids: { project: PROJECT, agent: "researcher", task: task.id, run: run.id },
    evidence: { model: MODEL, finalStatus: got.status, successReports: success.length },
  };
}
