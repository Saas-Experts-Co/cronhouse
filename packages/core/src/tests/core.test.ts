import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { createHome, type CronhouseApi } from "../index.js";
import { sanitizeProposalHtml } from "../runtime/sanitize-html.js";
import { taskCompletionProblem } from "../schemas/result-block.js";
import { nextFireAt } from "../schedule/next-fire.js";
import { decideProposalAnswer } from "../runtime/proposal-flow.js";
import {
  collapseChoiceSetPayload,
  extractFollowOnSteps,
  validateChoiceSetSelections,
} from "../runtime/choice-set.js";
import { isEmailConfigured } from "../runtime/email.js";
import { analyzeFailedRun, buildTemplatedFailureReport } from "../runtime/failure-analysis.js";
import { coerceResultBlock, extractAdapterError, extractResultBlock, isRetryableAdapterError, textFromEvent } from "../adapters/spawn.js";
import { resolveBin } from "../adapters/resolve-bin.js";
import { writeMcpWorkspace } from "../adapters/mcp-launch.js";
import { readFile, writeFile } from "node:fs/promises";

let home: string;
let api: CronhouseApi;

before(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "cronhouse-"));
  const created = await createHome({ home });
  assert.equal(created.ok, true);
  if (!created.ok) throw new Error(created.error);
  api = created.data;
});

after(async () => {
  await api.close();
  await rm(home, { recursive: true, force: true });
});

test("init creates default project", async () => {
  const projects = await api.projects.list();
  assert.equal(projects.ok, true);
  if (!projects.ok) return;
  assert.equal(projects.data.some((p) => p.slug === "default"), true);
});

test("user create and list", async () => {
  const user = await api.users.create({
    email: "jasen@example.com",
    slug: "jasen",
    name: "Jasen",
    role: "owner",
  });
  assert.equal(user.ok, true);
  const listed = await api.users.list();
  assert.equal(listed.ok && listed.data.length === 1, true);
});

test("task create lands in default project", async () => {
  const task = await api.tasks.create({ title: "Review the spring catalog note" });
  assert.equal(task.ok, true);
  if (!task.ok) return;
  assert.equal(task.data.projectSlug, "default");
  const got = await api.tasks.get(task.data.id);
  assert.equal(got.ok && got.data.title.includes("spring"), true);
});

test("task run refuses without an agent", async () => {
  const task = await api.tasks.create({ title: "Human only" });
  assert.equal(task.ok, true);
  if (!task.ok) return;
  const run = await api.runs.start(task.data.id);
  assert.equal(run.ok, false);
  if (run.ok) return;
  assert.equal(run.code, "conflict");
});

test("agent-owned task can start a run directory", async () => {
  const agent = await api.agents.create({
    name: "Researcher",
    slug: "researcher",
    runtime: "codex",
    model: "gpt-6-luna",
  });
  assert.equal(agent.ok, true);
  const task = await api.tasks.create({
    title: "Flag SKUs below reorder",
    assignAgent: "researcher",
  });
  assert.equal(task.ok, true);
  if (!task.ok) return;
  const run = await api.runs.start(task.data.id);
  assert.equal(run.ok, true);
  if (!run.ok) return;
  assert.equal(run.data.model, "gpt-6-luna");
  assert.equal(run.data.status, "planning");
});

test("sanitize proposal html", () => {
  const clean = sanitizeProposalHtml(
    `<p>ok</p><script>alert(1)</script><a href="javascript:alert(1)" onclick="x()">x</a>`,
  );
  assert.equal(clean.includes("script"), false);
  assert.equal(clean.includes("javascript:"), false);
  assert.equal(clean.includes("onclick"), false);
});

test("completion problem matches BoastOS gate", () => {
  assert.ok(taskCompletionProblem({}));
  assert.equal(
    taskCompletionProblem({
      requirements: [{ requirement: "List SKUs", status: "complete", evidence: "report.md" }],
      remaining_work: [],
    }),
    null,
  );
});

test("croner next fire", () => {
  const next = nextFireAt("0 9 * * 1", "UTC", new Date("2026-01-01T00:00:00Z"));
  assert.ok(next);
});

test("proposal answer advances when a later step exists", () => {
  assert.equal(decideProposalAnswer({ status: "approved", hasFollowingStep: true }).action, "advance_to_next_step");
  assert.equal(decideProposalAnswer({ status: "rejected", hasFollowingStep: true }).action, "stop_run");
});

test("extract result block from mixed stdout", () => {
  const block = extractResultBlock(`noise\n{"cronhouse_result":1,"status":"success","message":"ok","next_action":null,"error":null}\n`);
  assert.equal(block?.status, "success");
});

test("resolveBin unwraps npm cmd shims to node plus js", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cronhouse-bin-"));
  const js = path.join(dir, "tool.js");
  const cmd = path.join(dir, "tool.cmd");
  await writeFile(js, "console.log('ok')\n", "utf8");
  await writeFile(
    cmd,
    `@ECHO off\n"%_prog%"  "%dp0%\\tool.js" %*\n`,
    "utf8",
  );
  const resolved = resolveBin(cmd);
  assert.equal(resolved.command, process.execPath);
  assert.equal(resolved.prefixArgs[0], js);
  await rm(dir, { recursive: true, force: true });
});

test("extract adapter error from Codex JSONL", () => {
  const err = extractAdapterError(
    `{"type":"turn.started"}\n{"type":"error","message":"exceeded retry limit, last status: 429 Too Many Requests"}\n`,
  );
  assert.equal(err?.includes("429"), true);
  assert.equal(isRetryableAdapterError(err ?? ""), true);
});

test("coerce result block maps aliases and keeps the agent message", () => {
  const okBlock = coerceResultBlock({
    cronhouse_result: 1,
    status: "success",
    message: "Listed the matching rows",
    report: "output/files/report.md",
  });
  assert.equal(okBlock?.status, "success");
  assert.equal(okBlock?.message, "Listed the matching rows");

  const failed = coerceResultBlock({
    cronhouse_result: 1,
    status: "failure",
    message: "brief.md is missing",
  });
  assert.equal(failed?.status, "failure");
  assert.equal(failed?.message, "brief.md is missing");
});

test("coerce result block treats complete as success", () => {
  const block = coerceResultBlock({
    cronhouse_result: 1,
    status: "complete",
  });
  assert.equal(block?.status, "success");
  assert.equal(block?.message, "Task completed.");
});

test("MCP workspace launch args have no spaces", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cronhouse-mcp-"));
  try {
    const launch = await writeMcpWorkspace(dir, { CRONHOUSE_HOME: dir });
    assert.deepEqual(launch.args, ["cronhouse-mcp.mjs"]);
    assert.equal(launch.args.some((a) => /\s/.test(a)), false);
    const toml = await readFile(path.join(dir, ".codex", "config.toml"), "utf8");
    assert.equal(toml.includes("cronhouse-mcp.mjs"), true);
    assert.equal(toml.includes("required = true"), true);
    assert.equal(toml.includes(`command = ${JSON.stringify(launch.command)}`), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("coerce result block fills status from completion", () => {
  const block = coerceResultBlock({
    cronhouse_result: 1,
    completion: {
      requirements: [{ requirement: "Write the report", status: "complete", evidence: "report.md" }],
      remaining_work: [],
    },
  });
  assert.equal(block?.status, "success");
  assert.equal(block?.message, "Task completed.");
});

test("coerce result block accepts outcome.report as a file path", () => {
  const block = coerceResultBlock({
    cronhouse_result: 1,
    status: "success",
    outcome: {
      kind: "report",
      report: "output/files/access.md",
      message: "Reported the approved tickets.",
    },
  });
  assert.equal(block?.status, "success");
  assert.equal(block?.message, "Reported the approved tickets.");
  assert.equal(block?.outcome?.kind, "report");
});

test("extract result block from compact JSON with nested braces before the key", () => {
  const compact = JSON.stringify({
    status: "success",
    report: { tickets: [{ id: "A-1" }, { id: "A-2" }] },
    cronhouse_result: 1,
    message: "done",
  });
  const block = extractResultBlock(compact);
  assert.equal(block?.status, "success");
  assert.equal(block?.message, "done");
});

test("extract result block from Codex JSONL agent text", () => {
  const inner = `{\n  "cronhouse_result": 1,\n  "status": "success",\n  "message": "done",\n  "next_action": null,\n  "error": null\n}`;
  const jsonl = JSON.stringify({
    type: "item.completed",
    item: { type: "agent_message", text: inner },
  });
  const event = JSON.parse(jsonl) as unknown;
  const block = extractResultBlock(textFromEvent(event));
  assert.equal(block?.status, "success");
  assert.equal(block?.message, "done");
});

test("comments, assets, and proposals", async () => {
  const created = await api.tasks.create({ title: "Note on the Harbor catalog" });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const added = await api.tasks.addComment(created.data.id, { body: "Check remaining SKUs." });
  assert.equal(added.ok, true);
  const listed = await api.tasks.listComments(created.data.id);
  assert.equal(listed.ok && listed.data.length === 1, true);

  const tmp = path.join(home, "sample.txt");
  await writeFile(tmp, "stock\n", "utf8");
  const put = await api.assets.put("default", "notes/sample.txt", tmp);
  assert.equal(put.ok, true);
  const assets = await api.assets.list("default");
  assert.equal(assets.ok && assets.data.some((a) => a.relPath === "notes/sample.txt"), true);

  const agent = await api.agents.create({ name: "Editor", slug: "editor", runtime: "codex", model: "gpt-6-luna" });
  assert.equal(agent.ok, true);
  const task = await api.tasks.create({ title: "Draft the spring note", assignAgent: "editor" });
  assert.equal(task.ok, true);
  if (!task.ok) return;
  const run = await api.runs.start(task.data.id);
  assert.equal(run.ok, true);
  if (!run.ok) return;
  const proposal = await api.proposals.create({
    runId: run.data.id,
    kind: "markdown",
    requestKey: "headline",
    prompt: "Pick a headline",
    payload: { html: "<p>ok</p><script>x</script>" },
  });
  assert.equal(proposal.ok, true);
  if (!proposal.ok) return;
  assert.equal(String(proposal.data.payload.html).includes("script"), false);
  const approved = await api.proposals.approve(proposal.data.id);
  assert.equal(approved.ok && approved.data.status === "approved", true);
});

test("choice_set collapse, validate, and follow-on steps", () => {
  const offer = {
    groups: [
      {
        id: "queue",
        label: "Queue",
        choices: [
          { id: "access", label: "Access", follow_on_steps: [{ label: "Report Access tickets" }] },
          { id: "billing", label: "Billing", follow_on_steps: [{ label: "Report Billing tickets" }] },
        ],
      },
    ],
  };
  assert.equal(validateChoiceSetSelections(offer, { queue: "access" }), null);
  assert.ok(validateChoiceSetSelections(offer, {}));
  const collapsed = collapseChoiceSetPayload(offer, { queue: "access" });
  const groups = collapsed.groups as Array<{ choices: Array<{ id: string }> }>;
  assert.equal(groups[0]?.choices.map((c) => c.id).join(), "access");
  const steps = extractFollowOnSteps("choice_set", offer, null, { queue: "access" });
  assert.deepEqual(steps.map((s) => s.label), ["Report Access tickets"]);
});

test("approving a choice_set inserts follow-on subtasks", async () => {
  const agent = await api.agents.create({ name: "Chooser", slug: "chooser", runtime: "codex", model: "gpt-6-luna" });
  assert.equal(agent.ok, true);
  const task = await api.tasks.create({
    title: "Pick a queue",
    assignAgent: "chooser",
    body: {
      subtasks: [
        { title: "Propose a queue", outcomeKind: "proposal" },
        { title: "Write the leftover report", outcomeKind: "report" },
      ],
    },
  });
  assert.equal(task.ok, true);
  if (!task.ok) return;
  const run = await api.runs.start(task.data.id);
  assert.equal(run.ok, true);
  if (!run.ok) return;
  const proposal = await api.proposals.create({
    runId: run.data.id,
    stepId: task.data.subtasks[0]?.id,
    kind: "choice_set",
    requestKey: "queue",
    prompt: "Which queue?",
    payload: {
      choices: [
        { id: "access", label: "Access", follow_on_steps: [{ label: "Report Access only" }] },
        { id: "billing", label: "Billing", follow_on_steps: [{ label: "Report Billing only" }] },
      ],
    },
  });
  assert.equal(proposal.ok, true);
  if (!proposal.ok) return;
  const missing = await api.proposals.approve(proposal.data.id);
  assert.equal(missing.ok, false);
  const approved = await api.proposals.approve(proposal.data.id, { choice: ["access"] });
  assert.equal(approved.ok, true);
  const after = await api.tasks.get(task.data.id);
  assert.equal(after.ok, true);
  if (!after.ok) return;
  assert.equal(after.data.subtasks.some((s) => s.title === "Report Access only"), true);
  assert.equal(after.data.subtasks.some((s) => s.title === "Report Billing only"), false);
});

test("email is off until config or SMTP env is set", () => {
  assert.equal(isEmailConfigured(api.ctx.config), false);
});

test("failed runs write an analysis report", async () => {
  const agent = await api.agents.create({ name: "Breaker", slug: "breaker", runtime: "codex", model: "gpt-6-luna" });
  assert.equal(agent.ok, true);
  const task = await api.tasks.create({ title: "This will fail", assignAgent: "breaker" });
  assert.equal(task.ok, true);
  if (!task.ok) return;
  const run = await api.runs.start(task.data.id);
  assert.equal(run.ok, true);
  if (!run.ok) return;
  const failed = await api.runs.fail(run.data.id, { reason: "Missing the required brief", kind: "agent_fail" });
  assert.equal(failed.ok, true);
  const analyzed = await api.runs.get(run.data.id);
  assert.equal(analyzed.ok, true);
  if (!analyzed.ok) return;
  assert.equal(analyzed.data.failureAnalysis?.status, "completed");
  assert.ok(analyzed.data.failureAnalysis?.reportPath);
  const templated = buildTemplatedFailureReport(analyzed.data, task.data);
  assert.equal(templated.classification, "agent_reported_failure");
  const again = await analyzeFailedRun(api.ctx, run.data.id);
  assert.equal(again.ok && again.data.status === "completed", true);
});

test("init seeds house skills and native agent defs", async () => {
  const skills = await api.skills.list({ enabled: true });
  assert.equal(skills.ok, true);
  if (!skills.ok) return;
  const slugs = new Set(skills.data.map((s) => s.slug));
  for (const slug of [
    "cronhouse-task-failure-analyzer",
    "cronhouse-task-manager",
    "chat-session-to-task",
    "skill-builder",
    "agent-builder",
    "task-writer",
  ]) {
    assert.equal(slugs.has(slug), true, slug);
  }
  const houseClaude = await readFile(path.join(home, "workspace", ".claude", "agents", "cronhouse.md"), "utf8");
  assert.equal(houseClaude.includes("name: cronhouse"), true);
});

test("duplicate task copies subtasks with new ids", async () => {
  const src = await api.tasks.create({
    title: "Original catalog pass",
    body: { subtasks: [{ title: "Review", outcomeKind: "proposal" }, { title: "Write", outcomeKind: "report" }] },
  });
  assert.equal(src.ok, true);
  if (!src.ok) return;
  const copy = await api.tasks.duplicate(src.data.id);
  assert.equal(copy.ok, true);
  if (!copy.ok) return;
  assert.equal(copy.data.title.startsWith("Copy of "), true);
  assert.notEqual(copy.data.id, src.data.id);
  assert.equal(copy.data.subtasks.length, 2);
  assert.notEqual(copy.data.subtasks[0]?.id, src.data.subtasks[0]?.id);
});

test("notices fan out when the task has no channel", async () => {
  const agent = await api.agents.create({ name: "Herald", slug: "herald", runtime: "codex", model: "gpt-6-luna" });
  assert.equal(agent.ok, true);
  const task = await api.tasks.create({ title: "No channel notice", assignAgent: "herald" });
  assert.equal(task.ok, true);
  if (!task.ok) return;
  const run = await api.runs.start(task.data.id);
  assert.equal(run.ok, true);
  if (!run.ok) return;
  await api.runs.fail(run.data.id, { reason: "Stopped on purpose", kind: "agent_fail" });
  const notices = await api.notifications.list({ kind: "run_failed" });
  assert.equal(notices.ok, true);
  if (!notices.ok) return;
  assert.equal(notices.data.some((n) => n.taskId === task.data.id), true);
});

test("recoverOrphanChats indexes session files missing from the search index", async () => {
  const chat = await api.chat.start({ title: "Orphan me" });
  assert.equal(chat.ok, true);
  if (!chat.ok) return;
  await api.ctx.index.remove(chat.data.id);
  const recovered = await api.chat.recoverOrphans();
  assert.equal(recovered >= 1, true);
  const listed = await api.chat.list();
  assert.equal(listed.ok && listed.data.some((c) => c.id === chat.data.id), true);
});

test("proposal split creates a new task", async () => {
  const agent = await api.agents.create({ name: "Splitter", slug: "splitter", runtime: "codex", model: "gpt-6-luna" });
  assert.equal(agent.ok, true);
  const task = await api.tasks.create({ title: "Parent with a proposal", assignAgent: "splitter" });
  assert.equal(task.ok, true);
  if (!task.ok) return;
  const run = await api.runs.start(task.data.id);
  assert.equal(run.ok, true);
  if (!run.ok) return;
  const proposal = await api.proposals.create({
    runId: run.data.id,
    kind: "markdown",
    requestKey: "split-me",
    prompt: "Follow up on leftover SKUs",
    payload: { html: "<p>Do the leftover work</p>" },
  });
  assert.equal(proposal.ok, true);
  if (!proposal.ok) return;
  const split = await api.proposals.split(proposal.data.id);
  assert.equal(split.ok, true);
  if (!split.ok) return;
  const created = await api.tasks.get(split.data.taskId);
  assert.equal(created.ok && created.data.title.includes("Follow up"), true);
});

test("html_form follow_on_steps materialize", async () => {
  const agent = await api.agents.create({ name: "Former", slug: "former", runtime: "codex", model: "gpt-6-luna" });
  assert.equal(agent.ok, true);
  const task = await api.tasks.create({
    title: "Form then write",
    assignAgent: "former",
    body: { subtasks: [{ title: "Ask", outcomeKind: "proposal" }, { title: "Write", outcomeKind: "report" }] },
  });
  assert.equal(task.ok, true);
  if (!task.ok) return;
  const run = await api.runs.start(task.data.id);
  assert.equal(run.ok, true);
  if (!run.ok) return;
  const proposal = await api.proposals.create({
    runId: run.data.id,
    stepId: task.data.subtasks[0]?.id,
    kind: "html_form",
    requestKey: "form",
    prompt: "Approve the send",
    payload: {
      html: "<form><button type=\"submit\">Submit</button></form>",
      follow_on_steps: [{ label: "Send the approved note" }],
    },
  });
  assert.equal(proposal.ok, true);
  if (!proposal.ok) return;
  const approved = await api.proposals.approve(proposal.data.id, { form: { ok: "yes" } });
  assert.equal(approved.ok, true);
  const after = await api.tasks.get(task.data.id);
  assert.equal(after.ok && after.data.subtasks.some((s) => s.title === "Send the approved note"), true);
});

test("planner materializes ordered steps", async () => {
  const agent = await api.agents.create({ name: "Planner", slug: "planner", runtime: "codex", model: "gpt-6-luna" });
  assert.equal(agent.ok, true);
  const task = await api.tasks.create({ title: "Plan this work", assignAgent: "planner" });
  assert.equal(task.ok, true);
  if (!task.ok) return;
  const run = await api.runs.start(task.data.id);
  assert.equal(run.ok, true);
  if (!run.ok) return;
  const { materializeTaskStepPlan } = await import("../runtime/plan.js");
  const planned = await materializeTaskStepPlan(api.ctx, {
    runId: run.data.id,
    taskId: task.data.id,
    steps: [{ label: "Research" }, { label: "Write the note" }],
  });
  assert.equal(planned.ok, true);
  if (!planned.ok) return;
  assert.equal(planned.data.stepIds.length, 2);
  const after = await api.tasks.get(task.data.id);
  assert.equal(after.ok && after.data.subtasks.map((s) => s.title).join(","), "Research,Write the note");
});

test("amendment hints skip delete steps when count is zero", async () => {
  const { applyAmendmentHints, deriveAmendmentHints } = await import("../runtime/amendments.js");
  const hints = deriveAmendmentHints({}, [{ type: "delete_rows", count: 0 }]);
  assert.equal(hints.skipStepTitlePatterns.length, 1);
  const now = new Date().toISOString();
  const patched = applyAmendmentHints(
    [
      {
        id: "11111111-1111-4111-8111-111111111111",
        title: "Review",
        description: null,
        status: "done",
        stepSkillSlug: null,
        stepContext: { mode: "inherit" },
        outcomeKind: "proposal",
        outcomeDestination: "next_step",
        aiGenerated: false,
        createdByRunId: null,
        stepOrdinal: 1,
        stepStatus: "done",
        stepStartedAt: null,
        stepFinishedAt: now,
        stepOutput: null,
        percentComplete: 100,
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        title: "Delete leftover rows",
        description: null,
        status: "todo",
        stepSkillSlug: null,
        stepContext: { mode: "inherit" },
        outcomeKind: "report",
        outcomeDestination: "external_report",
        aiGenerated: false,
        createdByRunId: null,
        stepOrdinal: 2,
        stepStatus: "pending",
        stepStartedAt: null,
        stepFinishedAt: null,
        stepOutput: null,
        percentComplete: null,
      },
    ],
    "11111111-1111-4111-8111-111111111111",
    hints,
    "33333333-3333-4333-8333-333333333333",
    now,
  );
  assert.equal(patched[1]?.stepStatus, "skipped");
});

test("parse task draft from fenced json", async () => {
  const { parseTaskDraft } = await import("../chat/suggest-task.js");
  const draft = parseTaskDraft('```json\n{"schema_version":1,"title":"Write the note"}\n```');
  assert.equal(draft?.title, "Write the note");
});

test("path safety rejects parent traversal", async () => {
  const tmp = path.join(home, "sample.txt");
  await writeFile(tmp, "stock\n", "utf8");
  const bad = await api.assets.put("default", "../outside.txt", tmp);
  assert.equal(bad.ok, false);
});
