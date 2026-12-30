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
import {
  collapseChoiceSetPayload,
  extractFollowOnSteps,
  normalizeChoiceSetSelections,
  validateChoiceSetSelections,
  type ChoiceSetSelections,
} from "./choice-set.js";
import { materializeFollowOnSteps } from "./follow-on.js";
import { decideProposalAnswer, isApprovedStatus } from "./proposal-flow.js";
import { sanitizeProposalHtml } from "./sanitize-html.js";
import { loadRun, persistRun, runRootFromFile } from "./store.js";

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

async function markProposalStepDone(ctx: Ctx, taskId: string, stepId: string): Promise<void> {
  const task = await getTask(ctx, taskId);
  if (!task.ok) return;
  const now = nowIso();
  const next = {
    ...task.data,
    status: "in_progress" as const,
    subtasks: task.data.subtasks.map((s) =>
      s.id === stepId
        ? { ...s, stepStatus: "done" as const, status: "done" as const, stepFinishedAt: now, percentComplete: 100 }
        : s,
    ),
    updatedAt: now,
  };
  await writeJsonFile(taskPath(ctx.home, next.projectSlug, next.id), next);
  await ctx.index.upsert({
    id: next.id,
    type: "task",
    slug: null,
    title: next.title,
    status: next.status,
    projectSlug: next.projectSlug,
    channelSlug: next.channelSlug,
    assigneeKind: next.assignedAgentSlug ? "agent" : next.assignedToUserSlug ? "user" : "none",
    assigneeSlug: next.assignedAgentSlug || next.assignedToUserSlug,
    path: taskPath(ctx.home, next.projectSlug, next.id),
    updatedAt: now,
    isDeleted: next.isDeleted,
  });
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
    resolvedByUserSlug: ctx.actor?.slug ?? null,
    resolvedAt: status === "redo_requested" ? null : now,
  });
  if (!next.ok) return next;
  const loaded = await loadRun(ctx, next.data.runId);
  if (!loaded.ok) return next;
  if (isApprovedStatus(status)) {
    await markProposalStepDone(ctx, next.data.taskId, next.data.stepId);
  }
  const task = await getTask(ctx, next.data.taskId);
  const following = task.ok
    ? task.data.subtasks.some(
        (s) =>
          s.stepOrdinal > (task.data.subtasks.find((x) => x.id === next.data.stepId)?.stepOrdinal ?? 0) &&
          s.stepStatus !== "done",
      )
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
    await persistRun(
      ctx,
      { ...loaded.data.run, status: "running", resumeRequestedAt: now },
      loaded.data.file,
    );
  }
  return next;
}

export async function approveProposal(
  ctx: Ctx,
  id: string,
  input: {
    choice?: string[];
    selectedChoiceId?: string;
    selectedChoiceIds?: ChoiceSetSelections;
    form?: Record<string, unknown>;
    edited?: boolean;
    editedPayload?: Record<string, unknown>;
  } = {},
): Promise<Result<Proposal>> {
  const current = await getProposal(ctx, id);
  if (!current.ok) return current;
  if (current.data.status !== "open" && current.data.status !== "redo_requested") {
    return err("conflict", "Proposal is already resolved");
  }
  const status = input.edited ? "edited_then_approved" : "approved";
  const offer = input.editedPayload ?? current.data.payload;
  let resolutionPayload: unknown = input.form
    ? { answers: input.form }
    : input.choice
      ? { choice: input.choice }
      : input.editedPayload ?? null;
  let selections: ChoiceSetSelections | null = null;
  let collapsed: Record<string, unknown> | null = null;

  if (current.data.kind === "choice_set") {
    const fromList =
      input.selectedChoiceIds ??
      (input.choice && input.choice.length > 1
        ? { default: input.choice }
        : input.choice && input.choice.length === 1
          ? { default: input.choice[0]! }
          : null);
    selections = normalizeChoiceSetSelections(
      offer,
      fromList,
      input.selectedChoiceId ?? (input.choice?.length === 1 ? input.choice[0] : null),
    );
    const selectionError = validateChoiceSetSelections(offer, selections);
    if (selectionError) return err("invalid_object", selectionError);
    collapsed = collapseChoiceSetPayload(offer, selections);
    resolutionPayload = collapsed;
  } else if (current.data.kind === "html_form" && input.form) {
    resolutionPayload = { answers: input.form };
  }

  const resolved = await resolveProposal(ctx, id, status, { resolutionPayload });
  if (!resolved.ok) return resolved;
  const steps = extractFollowOnSteps(
    current.data.kind,
    offer,
    input.selectedChoiceId ?? null,
    selections,
  );
  await materializeFollowOnSteps(ctx, {
    taskId: current.data.taskId,
    runId: current.data.runId,
    afterStepId: current.data.stepId,
    proposalId: current.data.id,
    steps,
  });
  const { applyAmendmentHints, deriveAmendmentHints } = await import("./amendments.js");
  const hints = deriveAmendmentHints(resolutionPayload ?? offer, current.data.proposedEffects);
  const afterTask = await getTask(ctx, current.data.taskId);
  if (afterTask.ok) {
    const now = nowIso();
    const patched = applyAmendmentHints(afterTask.data.subtasks, current.data.stepId, hints, current.data.id, now);
    await writeJsonFile(taskPath(ctx.home, afterTask.data.projectSlug, afterTask.data.id), {
      ...afterTask.data,
      subtasks: patched,
      updatedAt: now,
    });
  }
  return resolved;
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

export async function splitProposalToTask(
  ctx: Ctx,
  id: string,
  input: { title?: string; project?: string } = {},
): Promise<Result<{ taskId: string; proposalId: string }>> {
  const current = await getProposal(ctx, id);
  if (!current.ok) return current;
  const parent = await getTask(ctx, current.data.taskId);
  if (!parent.ok) return parent;
  const { createTask } = await import("../objects/tasks.js");
  const body =
    typeof current.data.payload.html === "string"
      ? String(current.data.payload.html)
      : JSON.stringify(current.data.payload, null, 2);
  const created = await createTask(ctx, {
    title: input.title?.trim() || current.data.prompt.slice(0, 120) || "Split proposal",
    project: input.project ?? parent.data.projectSlug,
    body: {
      description: `${current.data.prompt}\n\n${body}`.slice(0, 20_000),
      channelSlug: parent.data.channelSlug,
      tagSlugs: parent.data.tagSlugs,
      aiGenerated: true,
    },
  });
  if (!created.ok) return created;
  return ok({ taskId: created.data.id, proposalId: current.data.id });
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
