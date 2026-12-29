import { spawn } from "node:child_process";
import path from "node:path";
import { homePaths } from "../paths.js";
import type { Ctx } from "../context.js";
import { acquireLock, pidAlive, readLock, releaseLock, touchLock } from "../lockfile.js";
import { err, ok, type Result } from "../result.js";
import { scheduleTick } from "../schedule/tick.js";
import { listRuns } from "../runtime/runs.js";
import { failRun } from "../runtime/steps.js";
import { flushNotificationEmail } from "../runtime/email.js";
import { analyzeQueuedFailures } from "../runtime/failure-analysis.js";
import { startRunWorker } from "../worker/run-worker.js";
import { nowIso } from "../time.js";
import { loadRun, persistRun } from "../runtime/store.js";
import { getTask } from "../objects/tasks.js";
import { listNotifications, removeNotification } from "../runtime/notifications.js";

const TICK_MS = 15_000;
const STALL_MS = 15 * 60 * 1000;
const DRIVER_LOST_MS = 2 * 60 * 1000;
const CHECK_IN_MS = 5 * 60 * 1000;
const NOTICE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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
    await pruneOldNotifications(ctx);
    const { recoverOrphanChats } = await import("../chat/sessions.js");
    await recoverOrphanChats(ctx);
    await flushNotificationEmail(ctx);
    await analyzeQueuedFailures(ctx);
    const running = await listRuns(ctx, { status: "running" });
    const planning = await listRuns(ctx, { status: "planning" });
    const inflight = [...(running.ok ? running.data : []), ...(planning.ok ? planning.data : [])];
    const now = Date.now();
    for (const run of inflight) {
      const age = now - Date.parse(run.lastHeartbeatAt);
      const row = await ctx.index.get(run.id);
      const lock = row ? await readLock(path.join(path.dirname(row.path), "worker.lock")) : null;
      const driverAlive = Boolean(lock && pidAlive(lock.pid));
      if (driverAlive) continue;
      if (run.waitingCheckIn && Number.isFinite(age) && age >= CHECK_IN_MS) {
        void startRunWorker(ctx, run.id);
        continue;
      }
      if (!run.nativeSessionId || run.resumeRequestedAt) void startRunWorker(ctx, run.id);
    }
    await touchLock(lockFile, { lastTickAt: nowIso() });
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
}

export async function watchdogStuckRuns(ctx: Ctx): Promise<void> {
  const running = await listRuns(ctx, { status: "running" });
  const planning = await listRuns(ctx, { status: "planning" });
  const rows = [...(running.ok ? running.data : []), ...(planning.ok ? planning.data : [])];
  const now = Date.now();
  for (const run of rows) {
    const started = Date.parse(run.startedAt);
    if (Number.isFinite(started) && now - started > 24 * 60 * 60 * 1000) {
      await failRun(ctx, run.id, { reason: "24 hour limit", kind: "long_running_limit" });
      continue;
    }
    const age = now - Date.parse(run.lastHeartbeatAt);
    if (!Number.isFinite(age)) continue;
    if (run.status === "needs_review" || run.status === "paused") continue;
    const row = await ctx.index.get(run.id);
    const lock = row ? await readLock(path.join(path.dirname(row.path), "worker.lock")) : null;
    const driverAlive = Boolean(lock && pidAlive(lock.pid));
    if (driverAlive) {
      if (run.stalled) {
        const loaded = await loadRun(ctx, run.id);
        if (loaded.ok) await persistRun(ctx, { ...loaded.data.run, stalled: false }, loaded.data.file);
      }
      continue;
    }
    if (age >= DRIVER_LOST_MS && (run.status === "running" || run.status === "planning")) {
      const stepKey = run.currentStepId ?? "run";
      const resumes = { ...(run.interruptedResumes ?? {}) };
      if ((resumes[stepKey] ?? 0) >= 1) {
        await failRun(ctx, run.id, {
          reason:
            "This run stopped unexpectedly twice on the same step, so it was ended. Check the run log, then run the task again.",
          kind: "driver_lost",
        });
        continue;
      }
      resumes[stepKey] = (resumes[stepKey] ?? 0) + 1;
      const loaded = await loadRun(ctx, run.id);
      if (loaded.ok) {
        await persistRun(
          ctx,
          { ...loaded.data.run, interruptedResumes: resumes, resumeRequestedAt: nowIso(), stalled: false },
          loaded.data.file,
        );
      }
      continue;
    }
    if (age >= STALL_MS) {
      const loaded = await loadRun(ctx, run.id);
      if (loaded.ok) await persistRun(ctx, { ...loaded.data.run, stalled: true }, loaded.data.file);
    }
    const task = await getTask(ctx, run.taskId);
    if (task.ok && task.data.longRunning && age >= CHECK_IN_MS && run.waitingCheckIn) {
      const loaded = await loadRun(ctx, run.id);
      if (loaded.ok) {
        await persistRun(ctx, { ...loaded.data.run, resumeRequestedAt: nowIso() }, loaded.data.file);
      }
    }
  }
}

export async function pruneOldNotifications(ctx: Ctx): Promise<number> {
  const listed = await listNotifications(ctx);
  if (!listed.ok) return 0;
  const cutoff = Date.now() - NOTICE_TTL_MS;
  let removed = 0;
  for (const n of listed.data) {
    const created = Date.parse(n.createdAt);
    if (Number.isFinite(created) && created < cutoff) {
      await removeNotification(ctx, n.id);
      removed += 1;
    }
  }
  return removed;
}
