import path from "node:path";
import { readdir } from "node:fs/promises";
import type { Ctx } from "../context.js";
import { adapterFor, extractAdapterError, isRetryableAdapterError, runAdapterTurn } from "../adapters/index.js";
import { writeMcpWorkspace } from "../adapters/mcp-launch.js";
import { dumpFromTask, formatTaskRunDump } from "../runtime/briefing.js";
import { failRun } from "../runtime/steps.js";
import { completeSuccessfulRun } from "../runtime/complete.js";
import { createProposal, listProposals, withdrawProposal } from "../runtime/proposals.js";
import { loadRun, persistRun, runRootFromFile } from "../runtime/store.js";
import { appendJsonl } from "../json-file.js";
import { getTask } from "../objects/tasks.js";
import { secretList, secretResolve } from "../vault/tinyvault.js";
import { taskCompletionProblem } from "../schemas/result-block.js";
import { ok, type Result } from "../result.js";
import { nowIso } from "../time.js";
import type { Proposal } from "../schemas/proposal.js";

const TURN_LIMIT = 40;
const MAX_RATE_LIMIT_RETRIES = 3;

function mcpEnv(ctx: Ctx, extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {
    CRONHOUSE_HOME: ctx.home,
    ...extra,
  };
  const vault = process.env.CRONHOUSE_TVAULT_BIN || ctx.config.vault.bin;
  if (vault) env.CRONHOUSE_TVAULT_BIN = vault;
  return env;
}

function formatResolutions(proposals: Proposal[]): string {
  const resolved = proposals.filter((p) => p.status !== "open");
  if (!resolved.length) return "";
  const lines = [
    "",
    "Already resolved proposals. Do not recreate them. Continue the remaining report work using the person's decision. Do not include ids the person did not approve.",
  ];
  for (const p of resolved) {
    lines.push(
      `- ${p.id} ${p.status}. Resolution: ${JSON.stringify(p.resolutionPayload)}. Redo: ${p.redoInstructions ?? "none"}.`,
    );
  }
  return lines.join("\n");
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function proposalHtml(message: string | null | undefined, lastMessage: string): string {
  const text = [message, lastMessage].filter((s) => Boolean(s && s.trim())).join("\n\n").slice(0, 8000);
  return `<pre>${escapeHtml(text || "Needs a decision")}</pre>`;
}

async function listWorkFiles(work: string): Promise<string> {
  const names: string[] = [];
  async function walk(dir: string, rel: string, depth: number): Promise<void> {
    if (depth > 3) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === ".codex" || entry.name === "node_modules" || entry.name === "mcp-env.json") continue;
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), next, depth + 1);
      else names.push(next);
    }
  }
  await walk(work, "", 0);
  if (!names.length) return "\n\nWorking directory files: (none)";
  return `\n\nWorking directory files:\n${names.sort().map((n) => `- ${n}`).join("\n")}`;
}

async function secretBrief(ctx: Ctx, project: string): Promise<string> {
  const names = new Set<string>();
  const projectList = await secretList(ctx, { project });
  const workspaceList = await secretList(ctx, { global: true });
  if (projectList.ok) for (const name of projectList.data.names) names.add(name);
  if (workspaceList.ok) for (const name of workspaceList.data.names) names.add(name);
  if (!names.size) return "";
  const lines = ["", "Named secrets (values are never shown):"];
  for (const name of [...names].sort()) {
    const resolved = await secretResolve(ctx, name, { project, show: false });
    if (resolved.ok) lines.push(`- ${name}: ${resolved.data.found} vault`);
  }
  lines.push("Call secrets_resolve to confirm. Do not print values.");
  return lines.join("\n");
}

export async function startRunWorker(ctx: Ctx, runId: string): Promise<Result<{ id: string; status: string }>> {
  const loaded = await loadRun(ctx, runId);
  if (!loaded.ok) return loaded;
  const task = await getTask(ctx, loaded.data.run.taskId);
  if (!task.ok) return task;
  const root = runRootFromFile(loaded.data.file);
  const work = path.join(root, "work");
  const logs = path.join(root, "logs");
  const spec = adapterFor(loaded.data.run.runtime);
  const existing = await listProposals(ctx, { run: runId });
  let prompt =
    formatTaskRunDump(dumpFromTask(task.data, runId)) +
    (await listWorkFiles(work)) +
    (await secretBrief(ctx, task.data.projectSlug)) +
    formatResolutions(existing.ok ? existing.data : []);
  let turns = 0;
  let rateLimitRetries = 0;
  let sessionId = loaded.data.run.nativeSessionId;
  await writeMcpWorkspace(
    work,
    mcpEnv(ctx, {
      CRONHOUSE_RUN_ID: runId,
      CRONHOUSE_RUN_ROOT: root,
      CRONHOUSE_PROJECT: task.data.projectSlug,
    }),
  );

  while (turns < TURN_LIMIT) {
    turns += 1;
    const current = await loadRun(ctx, runId);
    if (!current.ok) return current;
    if (current.data.run.cancelRequestedAt) {
      return ok({ id: runId, status: current.data.run.status });
    }
    if (current.data.run.status === "paused" || current.data.run.status === "needs_review") {
      return ok({ id: runId, status: current.data.run.status });
    }

    const lastMessagePath = path.join(logs, `last-message-${turns}.txt`);
    const turn = await runAdapterTurn(
      spec,
      {
        cwd: work,
        model: current.data.run.model,
        prompt,
        resumeSessionId: sessionId,
        lastMessagePath,
      },
      logs,
      (event) => {
        void appendJsonl(path.join(root, "events.jsonl"), { at: nowIso(), event });
      },
    );
    if (turn.sessionId) sessionId = turn.sessionId;
    await persistRun(
      ctx,
      {
        ...current.data.run,
        nativeSessionId: sessionId,
        lastHeartbeatAt: nowIso(),
      },
      current.data.file,
    );

    const open = await listProposals(ctx, { run: runId, status: "open" });
    const already = await listProposals(ctx, { run: runId });
    const hasResolvedAlready =
      already.ok && already.data.some((p) => p.status === "approved" || p.status === "edited_then_approved");
    if (open.ok && open.data.length) {
      if (hasResolvedAlready) {
        for (const proposal of open.data) {
          await withdrawProposal(ctx, proposal.id, "already resolved");
        }
      } else {
        await persistRun(ctx, { ...current.data.run, status: "needs_review", nativeSessionId: sessionId }, current.data.file);
        return ok({ id: runId, status: "needs_review" });
      }
    }

    if (!turn.result) {
      const adapterErr = extractAdapterError(turn.stdout) ?? extractAdapterError(turn.stderr);
      if (adapterErr && isRetryableAdapterError(adapterErr) && rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
        rateLimitRetries += 1;
        await new Promise((r) => setTimeout(r, 20_000));
        continue;
      }
      if (task.data.longRunning && turn.exitCode === 0) {
        await persistRun(ctx, { ...current.data.run, status: "running" }, current.data.file);
        return ok({ id: runId, status: "running" });
      }
      const latest = await loadRun(ctx, runId);
      if (latest.ok && latest.data.run.status === "failed") {
        return ok({ id: runId, status: "failed" });
      }
      await failRun(ctx, runId, { reason: adapterErr || "No result block", kind: "invalid_result" });
      return ok({ id: runId, status: "failed" });
    }

    const block = turn.result;
    if (block.status === "continue") {
      prompt = block.next_action || "Continue the remaining work.";
      continue;
    }
    if (block.status === "running") {
      await persistRun(ctx, { ...current.data.run, status: "running" }, current.data.file);
      return ok({ id: runId, status: "running" });
    }
    if (block.status === "failure") {
      const latest = await loadRun(ctx, runId);
      if (latest.ok && latest.data.run.status === "failed") {
        return ok({ id: runId, status: "failed" });
      }
      await failRun(ctx, runId, { reason: block.error || block.message || "failure", kind: "agent_fail" });
      return ok({ id: runId, status: "failed" });
    }

    if (block.outcome?.kind === "proposal") {
      if (block.outcome.proposal_id) {
        await persistRun(ctx, { ...current.data.run, status: "needs_review" }, current.data.file);
        return ok({ id: runId, status: "needs_review" });
      }
      const created = await createProposal(ctx, {
        runId,
        kind: "html_form",
        requestKey: "proposal",
        prompt: block.message || "Needs a decision",
        payload: { html: proposalHtml(block.message, turn.lastMessage) },
      });
      if (!created.ok) return created;
      return ok({ id: runId, status: "needs_review" });
    }

    const latestTask = await getTask(ctx, task.data.id);
    const listed = await listProposals(ctx, { run: runId });
    const hasResolved = listed.ok && listed.data.some((p) => p.status === "approved" || p.status === "edited_then_approved");
    const pendingProposalStep =
      latestTask.ok &&
      latestTask.data.subtasks.some((s) => s.outcomeKind === "proposal" && s.stepStatus !== "done");
    if (pendingProposalStep && !hasResolved) {
      const created = await createProposal(ctx, {
        runId,
        kind: "html_form",
        requestKey: "proposal",
        prompt: block.message || "Needs a decision",
        payload: { html: proposalHtml(block.message, turn.lastMessage) },
      });
      if (!created.ok) return created;
      return ok({ id: runId, status: "needs_review" });
    }

    const completionProblem = taskCompletionProblem(block.completion);
    if (completionProblem) {
      prompt = completionProblem;
      continue;
    }

    const finished = await completeSuccessfulRun(ctx, runId, {
      summary: block.message ?? undefined,
      files: block.outcome?.reports,
    });
    if (!finished.ok) return finished;
    return ok({ id: runId, status: "completed" });
  }

  await failRun(ctx, runId, { reason: "Turn limit reached", kind: "turn_limit" });
  return ok({ id: runId, status: "failed" });
}
