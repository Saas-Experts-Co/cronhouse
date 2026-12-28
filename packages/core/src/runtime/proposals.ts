import path from "node:path";
import type { Ctx } from "../context.js";
import { newId } from "../ids.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { err, ok, type Result } from "../result.js";
import { proposalSchema, type Proposal } from "../schemas/proposal.js";
import { nowIso } from "../time.js";
import { getTask } from "../objects/tasks.js";
import { taskPath } from "../paths.js";
import { fanOutNotice } from "./notices.js";
import { decideProposalAnswer, isApprovedStatus } from "./proposal-flow.js";
import { sanitizeProposalHtml } from "./sanitize-html.js";
import { hasInflightRun, loadRun, persistRun, runRootFromFile } from "./store.js";

function sanitizePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const next = { ...payload };
  if (typeof next.html === "string") next.html = sanitizeProposalHtml(next.html);
  return next;
}

export async function createProposal(
  ctx: Ctx,
  input: {
    runId: string;
    stepId?: string;
    kind: Proposal["kind"];
    requestKey: string;
    prompt: string;
    payload: Record<string, unknown>;
    proposedEffects?: unknown;
  },
): Promise<Result<Proposal>> {
  const loaded = await loadRun(ctx, input.runId);
  if (!loaded.ok) return loaded;
  const { run, file } = loaded.data;
  const task = await getTask(ctx, run.taskId);
  if (!task.ok) return task;
  const existing = await listProposals(ctx, { run: run.id });
  if (existing.ok) {
    const hit = existing.data.find((p) => p.requestKey === input.requestKey && p.status === "open");
    if (hit) return ok(hit);
    const resolved = existing.data.find(
      (p) =>
        p.requestKey === input.requestKey &&
        (p.status === "approved" || p.status === "edited_then_approved"),
    );
    if (resolved) {
      return err(
        "conflict",
        "This decision was already made. Continue the remaining work using the person's choice.",
      );
    }
  }
  const now = nowIso();
  const proposal: Proposal = {
    id: newId(),
    taskId: run.taskId,
    runId: run.id,
    stepId: input.stepId ?? run.currentStepId ?? task.data.id,
    kind: input.kind,
    requestKey: input.requestKey,
    prompt: input.prompt,
    payload: sanitizePayload(input.payload),
    proposedEffects: input.proposedEffects ?? null,
    status: "open",
    resolutionPayload: null,
    redoInstructions: null,
    resolvedByUserSlug: null,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const parsed = proposalSchema.safeParse(proposal);
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const dest = path.join(runRootFromFile(file), "proposals", `${parsed.data.id}.json`);
  const written = await writeJsonFile(dest, parsed.data);
  if (!written.ok) return written;
  await ctx.index.upsert({
    id: parsed.data.id,
    type: "proposal",
    slug: null,
    title: parsed.data.prompt.slice(0, 120),
    status: parsed.data.status,
    projectSlug: task.data.projectSlug,
    channelSlug: task.data.channelSlug,
    assigneeKind: "agent",
    assigneeSlug: task.data.assignedAgentSlug,
    path: dest,
    updatedAt: now,
    isDeleted: false,
  });
  await persistRun(ctx, { ...run, status: "needs_review" }, file);
  await writeJsonFile(taskPath(ctx.home, task.data.projectSlug, task.data.id), {
    ...task.data,
    status: "needs_review",
    updatedAt: now,
  });
  await ctx.index.upsert({
    id: task.data.id,
    type: "task",
    slug: null,
    title: task.data.title,
    status: "needs_review",
    projectSlug: task.data.projectSlug,
    channelSlug: task.data.channelSlug,
    assigneeKind: "agent",
    assigneeSlug: task.data.assignedAgentSlug,
    path: taskPath(ctx.home, task.data.projectSlug, task.data.id),
    updatedAt: now,
    isDeleted: false,
  });
  await fanOutNotice(ctx, {
    kind: "proposal_approval",
    title: `Proposal waiting: ${task.data.title}`,
    channelSlug: task.data.channelSlug,
    taskId: task.data.id,
    runId: run.id,
    proposalId: parsed.data.id,
  });
  await fanOutNotice(ctx, {
    kind: "needs_intervention",
    title: `Needs a decision: ${task.data.title}`,
    channelSlug: task.data.channelSlug,
    taskId: task.data.id,
    runId: run.id,
    proposalId: parsed.data.id,
  });
  return ok(parsed.data);
}

export async function getProposal(ctx: Ctx, id: string): Promise<Result<Proposal>> {
  const row = await ctx.index.get(id);
  if (!row || row.type !== "proposal") return err("not_found", `Proposal not found: ${id}`);
  return readJsonFile(row.path, proposalSchema);
}

export async function listProposals(
  ctx: Ctx,
  query: { status?: string; task?: string; run?: string } = {},
): Promise<Result<Proposal[]>> {
  const rows = await ctx.index.list({ type: "proposal", status: query.status });
  const out: Proposal[] = [];
  for (const row of rows) {
    const rec = await readJsonFile(row.path, proposalSchema);
    if (!rec.ok) continue;
    if (query.task && rec.data.taskId !== query.task) continue;
    if (query.run && rec.data.runId !== query.run) continue;
    out.push(rec.data);
  }
  return ok(out);
}

async function writeProposal(ctx: Ctx, proposal: Proposal): Promise<Result<Proposal>> {
  const row = await ctx.index.get(proposal.id);
  if (!row) return err("not_found", "Proposal index row missing");
  const parsed = proposalSchema.safeParse({ ...proposal, updatedAt: nowIso() });
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const written = await writeJsonFile(row.path, parsed.data);
  if (!written.ok) return written;
  await ctx.index.upsert({ ...row, status: parsed.data.status, updatedAt: parsed.data.updatedAt });
  return ok(parsed.data);
}

export async function editProposal(
  ctx: Ctx,
  id: string,
  payload: Record<string, unknown>,
): Promise<Result<Proposal>> {
  const current = await getProposal(ctx, id);
  if (!current.ok) return current;
  if (current.data.status !== "open" && current.data.status !== "redo_requested") {
    return err("conflict", "Proposal is already resolved");
  }
  return writeProposal(ctx, { ...current.data, payload: sanitizePayload(payload) });
}

async function resolveProposal(
  ctx: Ctx,
  id: string,
  status: Proposal["status"],
  extra: Partial<Proposal> = {},
): Promise<Result<Proposal>> {
  const current = await getProposal(ctx, id);
  if (!current.ok) return current;
  if (current.data.status !== "open" && current.data.status !== "redo_requested") {
    return err("conflict", "Proposal is already resolved");
  }
  const now = nowIso();
  const next = await writeProposal(ctx, {
    ...current.data,
    ...extra,
    status,
    resolvedAt: status === "redo_requested" ? null : now,
  });
  if (!next.ok) return next;
  const loaded = await loadRun(ctx, next.data.runId);
  if (!loaded.ok) return next;
  const task = await getTask(ctx, next.data.taskId);
  const following = task.ok
    ? task.data.subtasks.some((s) => s.stepOrdinal > (task.data.subtasks.find((x) => x.id === next.data.stepId)?.stepOrdinal ?? 0) && s.stepStatus !== "done")
    : false;
  const action = decideProposalAnswer({
    status: status as "approved" | "edited_then_approved" | "rejected" | "redo_requested",
    hasFollowingStep: following,
  });
  if (action.action === "stop_run") {
    await persistRun(
      ctx,
      {
        ...loaded.data.run,
        status: "cancelled",
        cancelRequestedAt: now,
        cancelReason: extra.redoInstructions ?? "proposal rejected",
        finishedAt: now,
      },
      loaded.data.file,
    );
  } else if (isApprovedStatus(status) || status === "redo_requested") {
    await persistRun(ctx, { ...loaded.data.run, status: "running" }, loaded.data.file);
  }
  void hasInflightRun;
  return next;
}

export async function approveProposal(
  ctx: Ctx,
  id: string,
  input: { choice?: string[]; form?: Record<string, unknown>; edited?: boolean } = {},
): Promise<Result<Proposal>> {
  return resolveProposal(ctx, id, input.edited ? "edited_then_approved" : "approved", {
    resolutionPayload: input.form ?? (input.choice ? { choice: input.choice } : null),
  });
}

export async function rejectProposal(ctx: Ctx, id: string, reason?: string): Promise<Result<Proposal>> {
  return resolveProposal(ctx, id, "rejected", { redoInstructions: reason ?? null });
}

export async function redoProposal(ctx: Ctx, id: string, instructions: string): Promise<Result<Proposal>> {
  return resolveProposal(ctx, id, "redo_requested", { redoInstructions: instructions });
}

export async function withdrawProposal(ctx: Ctx, id: string, reason: string): Promise<Result<Proposal>> {
  const current = await getProposal(ctx, id);
  if (!current.ok) return current;
  return writeProposal(ctx, {
    ...current.data,
    status: "rejected",
    redoInstructions: reason,
    resolvedAt: nowIso(),
  });
}

export async function regenerateProposal(
  ctx: Ctx,
  id: string,
  payload: Record<string, unknown>,
): Promise<Result<Proposal>> {
  const current = await getProposal(ctx, id);
  if (!current.ok) return current;
  return writeProposal(ctx, {
    ...current.data,
    payload: sanitizePayload(payload),
    status: "open",
    redoInstructions: null,
    resolutionPayload: null,
    resolvedAt: null,
  });
}
