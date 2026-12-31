import type { Ctx } from "../context.js";
import { writeJsonFile } from "../json-file.js";
import { taskPath } from "../paths.js";
import { getTask } from "../objects/tasks.js";
import { ok, type Result } from "../result.js";
import type { Run } from "../schemas/run.js";
import { nowIso } from "../time.js";
import { fanOutNotice } from "./notices.js";
import { writeReport } from "./reports.js";
import { loadRun, persistRun } from "./store.js";

export async function completeSuccessfulRun(
  ctx: Ctx,
  runId: string,
  input: {
    summary?: string;
    files?: Array<{ path: string; filename: string }>;
  } = {},
): Promise<Result<Run>> {
  const loaded = await loadRun(ctx, runId);
  if (!loaded.ok) return loaded;
  const reported = await writeReport(ctx, {
    runId,
    reportType: "task_outcome",
    summary: input.summary,
    files: input.files,
  });
  if (!reported.ok) return reported;
  const now = nowIso();
  const task = await getTask(ctx, loaded.data.run.taskId);
  if (task.ok) {
    const doneStatus = task.data.cronExpression ? "todo" : "done";
    await writeJsonFile(taskPath(ctx.home, task.data.projectSlug, task.data.id), {
      ...task.data,
      status: doneStatus,
      updatedAt: now,
    });
    await ctx.index.upsert({
      id: task.data.id,
      type: "task",
      slug: null,
      title: task.data.title,
      status: doneStatus,
      projectSlug: task.data.projectSlug,
      channelSlug: task.data.channelSlug,
      assigneeKind: task.data.assignedAgentSlug ? "agent" : task.data.assignedToUserSlug ? "user" : "none",
      assigneeSlug: task.data.assignedAgentSlug || task.data.assignedToUserSlug,
      path: taskPath(ctx.home, task.data.projectSlug, task.data.id),
      updatedAt: now,
      isDeleted: task.data.isDeleted,
    });
  }
  // The progress stream closes on the terminal run status.
  const saved = await persistRun(
    ctx,
    {
      ...loaded.data.run,
      status: "completed",
      finishedAt: now,
      finalSummary: input.summary ?? null,
    },
    loaded.data.file,
  );
  if (!saved.ok) return saved;
  if (task.ok) {
    await fanOutNotice(ctx, {
      kind: "run_succeeded",
      title: `Run completed: ${task.data.title}`,
      channelSlug: task.data.channelSlug,
      taskId: task.data.id,
      runId,
      reportId: reported.data.id,
    });
  }
  return ok(saved.data);
}
