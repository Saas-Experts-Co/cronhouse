import type { Ctx } from "../context.js";
import { getTask } from "../objects/tasks.js";
import { ok, type Result } from "../result.js";
import { startRun } from "../runtime/runs.js";
import { hasInflightRun } from "../runtime/store.js";
import { nextFireAt } from "./next-fire.js";
import { nowIso } from "../time.js";

export async function scheduleTick(ctx: Ctx): Promise<Result<{ started: string[] }>> {
  const now = nowIso();
  const due = await ctx.index.dueSchedules(now);
  const started: string[] = [];
  for (const row of due) {
    const task = await getTask(ctx, row.taskId);
    if (!task.ok || task.data.isDeleted || !task.data.assignedAgentSlug) continue;
    const run = await startRun(ctx, task.data.id);
    if (run.ok) started.push(run.data.id);
    const next = nextFireAt(row.cronExpression, row.timezone, new Date(now));
    if (next) {
      await ctx.index.upsertSchedule({ ...row, nextFireAt: next });
    }
  }
  const tasks = await ctx.index.list({ type: "task" });
  for (const row of tasks) {
    if (row.assigneeKind !== "agent" || row.isDeleted) continue;
    const task = await getTask(ctx, row.id);
    if (!task.ok) continue;
    if (task.data.cronExpression) continue;
    if (!task.data.dueDate) continue;
    if (task.data.dueDate > now) continue;
    const inflight = await hasInflightRun(ctx, task.data.id);
    if (inflight) continue;
    const run = await startRun(ctx, task.data.id);
    if (run.ok) started.push(run.data.id);
  }
  return ok({ started });
}
