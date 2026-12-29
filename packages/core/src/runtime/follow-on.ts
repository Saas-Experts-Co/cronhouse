import type { Ctx } from "../context.js";
import { newId } from "../ids.js";
import { writeJsonFile } from "../json-file.js";
import { taskPath } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import type { Subtask, Task } from "../schemas/task.js";
import { nowIso } from "../time.js";
import { getTask } from "../objects/tasks.js";
import type { FollowOnStepInput } from "./choice-set.js";

export async function materializeFollowOnSteps(
  ctx: Ctx,
  input: {
    taskId: string;
    runId: string;
    afterStepId: string;
    proposalId: string;
    steps: FollowOnStepInput[];
  },
): Promise<Result<{ insertedStepIds: string[] }>> {
  if (input.steps.length === 0) return ok({ insertedStepIds: [] });
  const task = await getTask(ctx, input.taskId);
  if (!task.ok) return task;
  if (task.data.subtasks.some((s) => s.materializedFromProposalId === input.proposalId)) {
    return ok({ insertedStepIds: [] });
  }

  const after = task.data.subtasks.find((s) => s.id === input.afterStepId);
  const anchor = after?.stepOrdinal ?? task.data.subtasks.length;
  const created: Subtask[] = input.steps.map((step, i) => ({
    id: newId(),
    title: step.label,
    description: step.notes?.trim() ? step.notes.trim() : null,
    status: "todo",
    stepSkillSlug: step.skill_slug?.trim() ? step.skill_slug.trim() : null,
    stepContext: { mode: "inherit" },
    outcomeKind: "report",
    outcomeDestination: "next_step",
    aiGenerated: true,
    createdByRunId: input.runId,
    materializedFromProposalId: input.proposalId,
    stepOrdinal: anchor + i + 1,
    stepStatus: "pending",
    stepStartedAt: null,
    stepFinishedAt: null,
    stepOutput: null,
    percentComplete: null,
  }));

  const shifted = task.data.subtasks.map((s) =>
    s.stepOrdinal > anchor ? { ...s, stepOrdinal: s.stepOrdinal + created.length } : s,
  );
  const next: Task = {
    ...task.data,
    subtasks: [...shifted, ...created].sort((a, b) => a.stepOrdinal - b.stepOrdinal),
    updatedAt: nowIso(),
  };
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
    updatedAt: next.updatedAt,
    isDeleted: next.isDeleted,
  });
  const inserted = created.map((s) => s.id);
  if (inserted.length) {
    const { loadRun, persistRun } = await import("./store.js");
    const loaded = await loadRun(ctx, input.runId);
    if (loaded.ok && loaded.data.run.status === "completed") {
      await persistRun(
        ctx,
        {
          ...loaded.data.run,
          status: "running",
          finishedAt: null,
          resumeRequestedAt: nowIso(),
        },
        loaded.data.file,
      );
    }
  }
  return ok({ insertedStepIds: inserted });
}
