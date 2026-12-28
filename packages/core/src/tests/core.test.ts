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
  assert.equal(run.data.status, "running");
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

test("path safety rejects parent traversal", async () => {
  const tmp = path.join(home, "sample.txt");
  await writeFile(tmp, "stock\n", "utf8");
  const bad = await api.assets.put("default", "../outside.txt", tmp);
  assert.equal(bad.ok, false);
});
