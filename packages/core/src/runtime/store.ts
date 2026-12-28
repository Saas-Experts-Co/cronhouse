import path from "node:path";
import type { Ctx } from "../context.js";
import { appendJsonl, readJsonFile, writeJsonFile } from "../json-file.js";
import { err, ok, type Result } from "../result.js";
import { runSchema, type Run } from "../schemas/run.js";
import { nowIso } from "../time.js";

export async function persistRun(ctx: Ctx, run: Run, file: string): Promise<Result<Run>> {
  const parsed = runSchema.safeParse({ ...run, updatedAt: nowIso() });
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const written = await writeJsonFile(file, parsed.data);
  if (!written.ok) return written;
  const row = await ctx.index.get(parsed.data.id);
  if (row) {
    await ctx.index.upsert({ ...row, status: parsed.data.status, updatedAt: parsed.data.updatedAt });
  }
  return ok(parsed.data);
}

export async function runFile(ctx: Ctx, runId: string): Promise<Result<string>> {
  const row = await ctx.index.get(runId);
  if (!row || row.type !== "run") return err("not_found", `Run not found: ${runId}`);
  return ok(row.path);
}

export function runRootFromFile(file: string): string {
  return path.dirname(file);
}

export async function loadRun(ctx: Ctx, runId: string): Promise<Result<{ run: Run; file: string }>> {
  const file = await runFile(ctx, runId);
  if (!file.ok) return file;
  const rec = await readJsonFile(file.data, runSchema);
  if (!rec.ok) return rec;
  return ok({ run: rec.data, file: file.data });
}

export async function appendRunEvent(
  ctx: Ctx,
  runId: string,
  event: Record<string, unknown>,
): Promise<Result<void>> {
  const file = await runFile(ctx, runId);
  if (!file.ok) return file;
  return appendJsonl(path.join(path.dirname(file.data), "events.jsonl"), {
    at: nowIso(),
    ...event,
  });
}

export async function hasInflightRun(ctx: Ctx, taskId: string): Promise<boolean> {
  const rows = await ctx.index.list({ type: "run" });
  const needle = `/tasks/${taskId}/`;
  return rows.some((r) => {
    const normalized = r.path.replaceAll("\\", "/");
    return (
      normalized.includes(needle) &&
      ["planning", "running", "paused", "needs_review"].includes(r.status ?? "")
    );
  });
}
