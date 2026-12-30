import { getTask } from "../objects/tasks.js";
import { ok } from "../result.js";
import { startRun } from "../runtime/runs.js";
import { hasInflightRun, hasRunSince } from "../runtime/store.js";
import { nextFireAt } from "./next-fire.js";
import { nowIso } from "../time.js";
export async function scheduleTick(ctx) {
    const now = nowIso();
    const due = await ctx.index.dueSchedules(now);
    const started = [];
    for (const row of due) {
        const task = await getTask(ctx, row.taskId);
        if (!task.ok || task.data.isDeleted || !task.data.assignedAgentSlug)
            continue;
        const run = await startRun(ctx, task.data.id);
        if (run.ok)
            started.push(run.data.id);
        const movedOriginal = task.data.movedOriginalAt;
        const next = movedOriginal
            ? nextFireAt(row.cronExpression, row.timezone, new Date(movedOriginal))
            : nextFireAt(row.cronExpression, row.timezone, new Date(now));
        if (task.data.movedNextRunAt || task.data.movedOriginalAt) {
            const { persistTaskMovedClear } = await import("../objects/tasks.js");
            await persistTaskMovedClear(ctx, task.data.id);
        }
        if (next) {
            await ctx.index.upsertSchedule({ ...row, nextFireAt: next });
        }
    }
    const tasks = await ctx.index.list({ type: "task" });
    for (const row of tasks) {
        if (row.assigneeKind !== "agent" || row.isDeleted)
            continue;
        const task = await getTask(ctx, row.id);
        if (!task.ok)
            continue;
        if (task.data.cronExpression)
            continue;
        if (!task.data.dueDate)
            continue;
        if (task.data.dueDate > now)
            continue;
        // A due date starts a task once. Without this, every tick would start a finished or failed task again.
        if (task.data.status === "done" || (await hasRunSince(ctx, task.data.id, task.data.dueDate)))
            continue;
        const inflight = await hasInflightRun(ctx, task.data.id);
        if (inflight)
            continue;
        const run = await startRun(ctx, task.data.id);
        if (run.ok)
            started.push(run.data.id);
    }
    return ok({ started });
}
