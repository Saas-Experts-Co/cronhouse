import { cp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { zipSync } from "fflate";
import type { Ctx } from "../context.js";
import { readConfig } from "../home/config.js";
import { ensureDir } from "../json-file.js";
import { pidAlive, readLock } from "../lockfile.js";
import { homePaths } from "../paths.js";
import { ok, type Result } from "../result.js";
import type { RunExpireAction } from "../schemas/config.js";
import type { Run } from "../schemas/run.js";
import { listRuns } from "./runs.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const TERMINAL = new Set(["failed", "completed", "cancelled"]);

export type PrunedRun = {
  id: string;
  action: RunExpireAction;
  destination: string | null;
};

export type PruneExpiredRunsResult = {
  keepForDays: number | null;
  onExpire: RunExpireAction | null;
  pruned: PrunedRun[];
};

export async function pruneExpiredRuns(ctx: Ctx): Promise<Result<PruneExpiredRunsResult>> {
  const cfg = await readConfig(ctx.home);
  if (!cfg.ok) return cfg;
  const policy = cfg.data.runs;
  if (!policy?.keepForDays) {
    return ok({ keepForDays: policy?.keepForDays ?? null, onExpire: policy?.onExpire ?? null, pruned: [] });
  }
  const listed = await listRuns(ctx);
  if (!listed.ok) return listed;
  const cutoff = Date.now() - policy.keepForDays * DAY_MS;
  const pruned: PrunedRun[] = [];
  for (const run of listed.data) {
    try {
      const expired = await expireRun(ctx, run, policy.onExpire, cutoff);
      if (expired) pruned.push(expired);
    } catch {
      /* leave the run in place */
    }
  }
  return ok({ keepForDays: policy.keepForDays, onExpire: policy.onExpire, pruned });
}

async function expireRun(
  ctx: Ctx,
  run: Run,
  action: RunExpireAction,
  cutoff: number,
): Promise<PrunedRun | null> {
  if (!TERMINAL.has(run.status) || !run.finishedAt) return null;
  const finished = Date.parse(run.finishedAt);
  if (!Number.isFinite(finished) || finished >= cutoff) return null;
  const row = await ctx.index.get(run.id);
  if (!row || row.type !== "run") return null;
  const root = path.dirname(row.path);
  const lock = await readLock(path.join(root, "worker.lock"));
  if (lock && pidAlive(lock.pid)) return null;
  const related = [
    ...(await ctx.index.list({ type: "proposal" })),
    ...(await ctx.index.list({ type: "report" })),
  ].filter((obj) => inside(root, obj.path));
  const ids = [run.id, ...related.map((obj) => obj.id)];
  const project = row.projectSlug || "unknown";
  if (action === "delete") {
    await rm(root, { recursive: true, force: true });
    await dropIndex(ctx, ids);
    return { id: run.id, action, destination: null };
  }
  const paths = homePaths(ctx.home);
  if (action === "zip") {
    const destination = path.join(paths.runArchive, project, run.taskId, `${run.id}.zip`);
    await ensureDir(path.dirname(destination));
    await writeFile(destination, await zipDir(root));
    await rm(root, { recursive: true, force: true });
    await dropIndex(ctx, ids);
    return { id: run.id, action, destination: rel(ctx.home, destination) };
  }
  const destination = path.join(paths.runBackup, project, run.taskId, run.id);
  await ensureDir(path.dirname(destination));
  await rm(destination, { recursive: true, force: true });
  await moveDir(root, destination);
  await dropIndex(ctx, ids);
  return { id: run.id, action, destination: rel(ctx.home, destination) };
}

async function dropIndex(ctx: Ctx, ids: string[]): Promise<void> {
  for (const id of ids) await ctx.index.remove(id);
}

function inside(root: string, file: string): boolean {
  const base = path.resolve(root);
  const target = path.resolve(file);
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  return target === base || target.startsWith(prefix);
}

function rel(home: string, file: string): string {
  return path.relative(home, file).replaceAll("\\", "/");
}

async function zipDir(dir: string): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  async function walk(relPath: string): Promise<void> {
    for (const entry of await readdir(path.join(dir, relPath), { withFileTypes: true })) {
      const next = relPath ? `${relPath}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(next);
      else if (entry.isFile()) files[next] = new Uint8Array(await readFile(path.join(dir, next)));
    }
  }
  await walk("");
  return zipSync(files);
}

async function moveDir(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch {
    await cp(from, to, { recursive: true });
    await rm(from, { recursive: true, force: true });
  }
}
