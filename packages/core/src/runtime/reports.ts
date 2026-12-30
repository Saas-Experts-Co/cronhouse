import { cp, mkdir } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { newId } from "../ids.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { err, ok, type Result } from "../result.js";
import { reportSchema, type Report } from "../schemas/report.js";
import { resolveInside } from "../safe-path.js";
import { nowIso } from "../time.js";
import { getTask } from "../objects/tasks.js";
import { fanOutNotice } from "./notices.js";
import { loadRun, runRootFromFile } from "./store.js";

export async function writeReport(
  ctx: Ctx,
  input: {
    runId: string;
    title?: string;
    summary?: string;
    reportType: Report["reportType"];
    files?: Array<{ path: string; filename: string }>;
    failureKind?: string | null;
    failureText?: string | null;
  },
): Promise<Result<Report>> {
  const loaded = await loadRun(ctx, input.runId);
  if (!loaded.ok) return loaded;
  const task = await getTask(ctx, loaded.data.run.taskId);
  if (!task.ok) return task;
  const root = runRootFromFile(loaded.data.file);
  const filesDir = path.join(root, "output", "files");
  await mkdir(filesDir, { recursive: true });
  const files: Report["files"] = [];
  for (const f of input.files ?? []) {
    const dest = resolveInside(filesDir, f.path);
    if (!dest.ok) return err("invalid_output_path", dest.error);
    files.push({ path: f.path.replaceAll("\\", "/"), filename: f.filename });
  }
  const now = nowIso();
  const report: Report = {
    id: newId(),
    taskId: task.data.id,
    runId: loaded.data.run.id,
    title: input.title ?? task.data.title,
    summary: input.summary ?? null,
    reportType: input.reportType,
    channelSlug: task.data.channelSlug,
    files,
    archived: false,
    failureKind: input.failureKind ?? null,
    failureText: input.failureText ?? null,
    runAt: loaded.data.run.startedAt,
    createdAt: now,
  };
  const parsed = reportSchema.safeParse(report);
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const dest = path.join(root, "output", "report.json");
  const written = await writeJsonFile(dest, parsed.data);
  if (!written.ok) return written;
  await ctx.index.upsert({
    id: parsed.data.id,
    type: "report",
    slug: null,
    title: parsed.data.title,
    status: parsed.data.reportType,
    projectSlug: task.data.projectSlug,
    channelSlug: task.data.channelSlug,
    assigneeKind: "agent",
    assigneeSlug: task.data.assignedAgentSlug,
    path: dest,
    updatedAt: now,
    isDeleted: false,
  });
  if (parsed.data.reportType === "task_outcome") {
    await fanOutNotice(ctx, {
      kind: "outcome_report",
      title: `Report: ${task.data.title}`,
      channelSlug: task.data.channelSlug,
      taskId: task.data.id,
      runId: loaded.data.run.id,
      reportId: parsed.data.id,
    });
  }
  return ok(parsed.data);
}

export async function getReport(ctx: Ctx, id: string): Promise<Result<Report>> {
  const row = await ctx.index.get(id);
  if (!row || row.type !== "report") return err("not_found", `Report not found: ${id}`);
  return readJsonFile(row.path, reportSchema);
}

export async function listReports(
  ctx: Ctx,
  query: { task?: string; run?: string; type?: Report["reportType"] } = {},
): Promise<Result<Report[]>> {
  const rows = await ctx.index.list({ type: "report" });
  const out: Report[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const rec = await readJsonFile(row.path, reportSchema);
    if (!rec.ok) continue;
    if (seen.has(rec.data.id)) continue;
    if (query.task && rec.data.taskId !== query.task) continue;
    if (query.run && rec.data.runId !== query.run) continue;
    if (query.type && rec.data.reportType !== query.type) continue;
    seen.add(rec.data.id);
    out.push(rec.data);
  }
  return ok(out);
}

export async function copyReportFiles(ctx: Ctx, id: string, outDir: string): Promise<Result<{ copied: number }>> {
  const row = await ctx.index.get(id);
  if (!row || row.type !== "report") return err("not_found", `Report not found: ${id}`);
  const rec = await readJsonFile(row.path, reportSchema);
  if (!rec.ok) return rec;
  const filesDir = path.join(path.dirname(row.path), "files");
  await mkdir(outDir, { recursive: true });
  let copied = 0;
  for (const f of rec.data.files) {
    const src = resolveInside(filesDir, f.path);
    if (!src.ok) continue;
    const dest = resolveInside(outDir, f.filename);
    if (!dest.ok) continue;
    await mkdir(path.dirname(dest.data), { recursive: true });
    await cp(src.data, dest.data);
    copied += 1;
  }
  return ok({ copied });
}
