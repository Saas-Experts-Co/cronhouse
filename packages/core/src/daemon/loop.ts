import { spawn } from "node:child_process";
import { homePaths } from "../paths.js";
import type { Ctx } from "../context.js";
import { acquireLock, pidAlive, readLock, releaseLock, touchLock } from "../lockfile.js";
import { err, ok, type Result } from "../result.js";
import { scheduleTick } from "../schedule/tick.js";
import { listRuns } from "../runtime/runs.js";
import { failRun } from "../runtime/steps.js";
import { startRunWorker } from "../worker/run-worker.js";
import { nowIso } from "../time.js";

const TICK_MS = 15_000;
const STALL_MS = 15 * 60 * 1000;

export async function daemonStatus(ctx: Ctx): Promise<
  Result<{ running: boolean; pid: number | null; lastTickAt: string | null; inFlight: number }>
> {
  const lock = await readLock(homePaths(ctx.home).daemonLock);
  const runs = await listRuns(ctx);
  const inFlight = runs.ok
    ? runs.data.filter((r) => ["planning", "running", "paused", "needs_review"].includes(r.status)).length
    : 0;
  const running = Boolean(lock && pidAlive(lock.pid));
  return ok({
    running,
    pid: running ? lock?.pid ?? null : null,
    lastTickAt: lock?.lastTickAt ?? null,
    inFlight,
  });
}

export async function daemonEnsure(ctx: Ctx): Promise<Result<{ started: boolean; pid: number }>> {
  const status = await daemonStatus(ctx);
  if (status.ok && status.data.running && status.data.pid) {
    return ok({ started: false, pid: status.data.pid });
  }
  return spawnDetached(ctx);
}

export async function daemonStart(
  ctx: Ctx,
  opts: { foreground?: boolean; background?: boolean } = {},
): Promise<Result<{ started: boolean; pid: number }>> {
  if (!opts.foreground) return spawnDetached(ctx);
  const lockFile = homePaths(ctx.home).daemonLock;
  const locked = await acquireLock(lockFile, "daemon");
  if (!locked.ok) return locked;
  await loop(ctx, lockFile);
  return ok({ started: true, pid: process.pid });
}

function spawnDetached(ctx: Ctx): Result<{ started: boolean; pid: number }> {
  const bin = process.env.CRONHOUSE_BIN || "cronhouse";
  const child = spawn(bin, ["daemon", "start", "--foreground", "--home", ctx.home], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  return ok({ started: true, pid: child.pid ?? 0 });
}

export async function daemonStop(ctx: Ctx): Promise<Result<{ stopped: boolean }>> {
  const lockFile = homePaths(ctx.home).daemonLock;
  const lock = await readLock(lockFile);
  if (lock && pidAlive(lock.pid) && lock.pid !== process.pid) {
    try {
      process.kill(lock.pid, "SIGTERM");
    } catch {
      return err("unavailable", `Could not stop pid ${lock.pid}`);
    }
  }
  await releaseLock(lockFile);
  return ok({ stopped: true });
}

async function loop(ctx: Ctx, lockFile: string): Promise<void> {
  const stop = () => {
    void releaseLock(lockFile).then(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  while (true) {
    await scheduleTick(ctx);
    await watchdogStuckRuns(ctx);
    const runs = await listRuns(ctx, { status: "running" });
    if (runs.ok) {
      const now = Date.now();
      for (const run of runs.data) {
        const age = now - Date.parse(run.lastHeartbeatAt);
        if (Number.isFinite(age) && age > STALL_MS) continue;
        if (!run.nativeSessionId) void startRunWorker(ctx, run.id);
      }
    }
    await touchLock(lockFile, { lastTickAt: nowIso() });
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
}

export async function watchdogStuckRuns(ctx: Ctx): Promise<void> {
  const runs = await listRuns(ctx, { status: "running" });
  if (!runs.ok) return;
  const now = Date.now();
  for (const run of runs.data) {
    const started = Date.parse(run.startedAt);
    if (Number.isFinite(started) && now - started > 24 * 60 * 60 * 1000) {
      await failRun(ctx, run.id, { reason: "24 hour limit", kind: "long_running_limit" });
    }
  }
}
