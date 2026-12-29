import type { Ctx } from "../context.js";
import { newId } from "../ids.js";
import { writeJsonFile } from "../json-file.js";
import { taskPath } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import type { Subtask, Task } from "../schemas/task.js";
import { nowIso } from "../time.js";
import { getTask } from "../objects/tasks.js";
import { getSkill, listSkills } from "../objects/skills.js";
import { loadRun, persistRun } from "./store.js";

export type PlannerStep = {
  label: string;
  skill_slug?: string | null;
  notes?: string | null;
  absorbs_subtask_id?: string | null;
};

export function validateTaskStepPlan(
  steps: PlannerStep[],
  catalog: Set<string>,
): { ok: boolean; error?: string; warnings: string[] } {
  const labels = steps.filter((s) => s.label?.trim());
  if (!labels.length) return { ok: false, error: "The plan has no steps.", warnings: [] };
  const warnings: string[] = [];
  for (const step of labels) {
    const slug = step.skill_slug?.trim();
    if (slug && !catalog.has(slug)) warnings.push(`Unknown skill ${slug} on "${step.label}"`);
  }
  return { ok: true, warnings };
}

export async function materializeTaskStepPlan(
  ctx: Ctx,
  input: { runId: string; taskId: string; steps: PlannerStep[] },
): Promise<Result<{ stepIds: string[]; currentStepId: string | null; warnings: string[] }>> {
  const task = await getTask(ctx, input.taskId);
  if (!task.ok) return task;
  const loaded = await loadRun(ctx, input.runId);
  if (!loaded.ok) return loaded;
  const catalog = new Set<string>();
  const listed = await listSkills(ctx, { enabled: true });
  if (listed.ok) for (const s of listed.data) catalog.add(s.slug);
  const valid = validateTaskStepPlan(input.steps, catalog);
  if (!valid.ok) return err("invalid_object", valid.error ?? "Invalid plan");

  const absorbed = new Set(
    input.steps.map((s) => s.absorbs_subtask_id).filter((id): id is string => Boolean(id)),
  );
  const now = nowIso();
  const nextSubtasks: Subtask[] = [];
  let ordinal = 1;
  const stepIds: string[] = [];

  for (const step of input.steps) {
    if (!step.label?.trim()) continue;
    const slug = step.skill_slug?.trim() || null;
    if (slug) {
      const skill = await getSkill(ctx, slug);
      if (!skill.ok) {
        /* catalog warning already recorded */
      }
    }
    if (step.absorbs_subtask_id) {
      const existing = task.data.subtasks.find((s) => s.id === step.absorbs_subtask_id);
      if (!existing) return err("not_found", `Absorbed subtask not found: ${step.absorbs_subtask_id}`);
      const updated: Subtask = {
        ...existing,
        title: step.label.trim(),
        description: step.notes?.trim() ? step.notes.trim() : existing.description,
        stepSkillSlug: slug ?? existing.stepSkillSlug,
        stepOrdinal: ordinal,
        stepStatus: "pending",
        stepStartedAt: null,
        stepFinishedAt: null,
        createdByRunId: input.runId,
      };
      nextSubtasks.push(updated);
      stepIds.push(updated.id);
    } else {
      const created: Subtask = {
        id: newId(),
        title: step.label.trim(),
        description: step.notes?.trim() ? step.notes.trim() : null,
        status: "todo",
        stepSkillSlug: slug,
        stepContext: { mode: "inherit" },
        outcomeKind: "report",
        outcomeDestination: "next_step",
        aiGenerated: true,
        createdByRunId: input.runId,
        materializedFromProposalId: null,
        stepOrdinal: ordinal,
        stepStatus: "pending",
        stepStartedAt: null,
        stepFinishedAt: null,
        stepOutput: null,
        percentComplete: null,
      };
      nextSubtasks.push(created);
      stepIds.push(created.id);
    }
    ordinal += 1;
  }

  for (const orphan of task.data.subtasks.filter((s) => !absorbed.has(s.id))) {
    nextSubtasks.push({
      ...orphan,
      stepOrdinal: ordinal,
      stepStatus: "pending",
      stepStartedAt: null,
      stepFinishedAt: null,
    });
    stepIds.push(orphan.id);
    ordinal += 1;
  }

  const next: Task = { ...task.data, subtasks: nextSubtasks, updatedAt: now };
  const written = await writeJsonFile(taskPath(ctx.home, next.projectSlug, next.id), next);
  if (!written.ok) return err("io", written.error);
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
  const currentStepId = stepIds[0] ?? null;
  await persistRun(
    ctx,
    { ...loaded.data.run, status: "running", currentStepId, resumeRequestedAt: now },
    loaded.data.file,
  );
  return ok({ stepIds, currentStepId, warnings: valid.warnings });
}
