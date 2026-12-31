import type { Ctx } from "../context.js";
import { writeJsonFile } from "../json-file.js";
import { taskPath } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import type { Subtask, Task } from "../schemas/task.js";
import { nowIso } from "../time.js";
import { getTask } from "../objects/tasks.js";
import { newId } from "../ids.js";
import { listProposals, withdrawProposal } from "./proposals.js";
import { writeReport } from "./reports.js";
import { loadRun, persistRun } from "./store.js";
import { fanOutNotice } from "./notices.js";

export async function setStep(
  ctx: Ctx,
  input: { runId: string; stepId: string; activity?: string; percent?: number },
): Promise<Result<{ currentStepId: string }>> {
  const loaded = await loadRun(ctx, input.runId);
  if (!loaded.ok) return loaded;
  const task = await getTask(ctx, loaded.data.run.taskId);
  if (!task.ok) return task;
  const now = nowIso();
  const next: Task = {
    ...task.data,
    subtasks: task.data.subtasks.map((s) => {
      if (s.id === input.stepId) {
        return {
          ...s,
          stepStatus: "in_progress" as const,
          stepStartedAt: s.stepStartedAt ?? now,
          percentComplete: input.percent ?? s.percentComplete,
        };
      }
      if (s.stepStatus === "in_progress" && s.id !== input.stepId) {
        return {
          ...s,
          stepStatus: "done" as const,
          status: "done" as const,
          stepFinishedAt: now,
          percentComplete: 100,
        };
      }
      return s;
    }),
    updatedAt: now,
  };
  await writeJsonFile(taskPath(ctx.home, next.projectSlug, next.id), next);
  await persistRun(ctx, { ...loaded.data.run, currentStepId: input.stepId, lastHeartbeatAt: now }, loaded.data.file);
  return ok({ currentStepId: input.stepId });
}

export async function spawnSubtask(
  ctx: Ctx,
  input: {
    taskId: string;
    runId: string;
    title: string;
    description?: string;
    insertBeforeId?: string;
    outcomeKind?: Subtask["outcomeKind"];
  },
): Promise<Result<Subtask>> {
  const task = await getTask(ctx, input.taskId);
  if (!task.ok) return task;
  const created: Subtask = {
    id: newId(),
    title: input.title,
    description: input.description ?? null,
    status: "todo",
    stepSkillSlug: null,
    stepContext: { mode: "inherit" },
    outcomeKind: input.outcomeKind ?? "report",
    outcomeDestination: "next_step",
    aiGenerated: true,
    createdByRunId: input.runId,
    materializedFromProposalId: null,
    stepOrdinal: 0,
    stepStatus: "pending",
    stepStartedAt: null,
    stepFinishedAt: null,
    stepOutput: null,
    percentComplete: null,
  };
  let items = [...task.data.subtasks];
  const idx = input.insertBeforeId ? items.findIndex((s) => s.id === input.insertBeforeId) : -1;
  if (idx >= 0) items.splice(idx, 0, created);
  else items.push(created);
  items = items.map((s, i) => ({ ...s, stepOrdinal: i + 1 }));
  const next: Task = { ...task.data, subtasks: items, updatedAt: nowIso() };
  await writeJsonFile(taskPath(ctx.home, next.projectSlug, next.id), next);
  return ok(created);
}

export async function failRun(
  ctx: Ctx,
  runId: string,
  input: { reason: string; kind?: string } = { reason: "agent failed the run" },
): Promise<Result<{ id: string }>> {
  const loaded = await loadRun(ctx, runId);
  if (!loaded.ok) return loaded;
  const now = nowIso();
  const open = await listProposals(ctx, { run: runId, status: "open" });
  if (open.ok) {
    for (const p of open.data) {
      await withdrawProposal(ctx, p.id, "run failed");
    }
  }
  const task = await getTask(ctx, loaded.data.run.taskId);
  if (task.ok) {
    await writeJsonFile(taskPath(ctx.home, task.data.projectSlug, task.data.id), {
      ...task.data,
      status: "todo",
      updatedAt: now,
    });
  }
  await persistRun(
    ctx,
    {
      ...loaded.data.run,
      status: "failed",
      failureKind: input.kind ?? "agent_fail",
      failureText: input.reason,
      finishedAt: now,
      failureAnalysis: {
        status: "queued",
        startedAt: null,
        finishedAt: null,
        classification: null,
        summaryTitle: null,
        error: null,
        reportPath: null,
      },
    },
    loaded.data.file,
  );
  await writeReport(ctx, {
    runId,
    reportType: "run_failure",
    summary: input.reason,
    failureKind: input.kind ?? "agent_fail",
    failureText: input.reason,
  });
  if (task.ok) {
    await fanOutNotice(ctx, {
      kind: "run_failed",
      title: `Run failed: ${task.data.title}`,
      detail: input.reason,
      channelSlug: task.data.channelSlug,
      taskId: task.data.id,
      runId,
    });
  }
  const { analyzeFailedRun } = await import("./failure-analysis.js");
  await analyzeFailedRun(ctx, runId);
  return ok({ id: runId });
}

export async function pauseRun(ctx: Ctx, runId: string): Promise<Result<{ id: string }>> {
  const loaded = await loadRun(ctx, runId);
  if (!loaded.ok) return loaded;
  if (loaded.data.run.status === "needs_review") return ok({ id: runId });
  await persistRun(
    ctx,
    { ...loaded.data.run, status: "paused", pauseRequestedAt: nowIso() },
    loaded.data.file,
  );
  return ok({ id: runId });
}

export async function resumeRun(ctx: Ctx, runId: string): Promise<Result<{ id: string }>> {
  const loaded = await loadRun(ctx, runId);
  if (!loaded.ok) return loaded;
  if (loaded.data.run.status !== "paused") return err("conflict", "Run is not paused");
  await persistRun(
    ctx,
    { ...loaded.data.run, status: "running", pauseRequestedAt: null, resumeRequestedAt: nowIso() },
    loaded.data.file,
  );
  return ok({ id: runId });
}
