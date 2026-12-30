import path from "node:path";
import { appendJsonl, readJsonFile, writeJsonFile } from "../json-file.js";
import { err, ok } from "../result.js";
import { runSchema } from "../schemas/run.js";
import { nowIso } from "../time.js";
export async function persistRun(ctx, run, file) {
    const parsed = runSchema.safeParse({ ...run, updatedAt: nowIso() });
    if (!parsed.success)
        return err("invalid_object", parsed.error.message);
    const written = await writeJsonFile(file, parsed.data);
    if (!written.ok)
        return written;
    const row = await ctx.index.get(parsed.data.id);
    if (row) {
        await ctx.index.upsert({ ...row, status: parsed.data.status, updatedAt: parsed.data.updatedAt });
    }
    return ok(parsed.data);
}
export async function runFile(ctx, runId) {
    const row = await ctx.index.get(runId);
    if (!row || row.type !== "run")
        return err("not_found", `Run not found: ${runId}`);
    return ok(row.path);
}
export function runRootFromFile(file) {
    return path.dirname(file);
}
export async function loadRun(ctx, runId) {
    const file = await runFile(ctx, runId);
    if (!file.ok)
        return file;
    const rec = await readJsonFile(file.data, runSchema);
    if (!rec.ok)
        return rec;
    return ok({ run: rec.data, file: file.data });
}
export async function appendRunEvent(ctx, runId, event) {
    const file = await runFile(ctx, runId);
    if (!file.ok)
        return file;
    return appendJsonl(path.join(path.dirname(file.data), "events.jsonl"), {
        at: nowIso(),
        ...event,
    });
}
async function runRowsOf(ctx, taskId) {
    const rows = await ctx.index.list({ type: "run" });
    return rows.filter((r) => r.path.replaceAll("\\", "/").includes(`/tasks/${taskId}/`));
}
export async function hasInflightRun(ctx, taskId) {
    const rows = await runRowsOf(ctx, taskId);
    return rows.some((r) => ["planning", "running", "paused", "needs_review"].includes(r.status ?? ""));
}
/** Whether the task has run, however it ended, since the given time. */
export async function hasRunSince(ctx, taskId, since) {
    for (const row of await runRowsOf(ctx, taskId)) {
        const run = await readJsonFile(row.path, runSchema);
        if (run.ok && Date.parse(run.data.createdAt) >= Date.parse(since))
            return true;
    }
    return false;
}
