import { readFile, rm, writeFile } from "node:fs/promises";
import { err, ok, type Result } from "./result.js";

export type LockPayload = {
  pid: number;
  kind: string;
  startedAt: string;
  lastTickAt?: string;
  listenUrl?: string;
  certFingerprint?: string;
};

export async function readLock(file: string): Promise<LockPayload | null> {
  try {
    const raw = JSON.parse(await readFile(file, "utf8")) as LockPayload;
    if (typeof raw.pid !== "number") return null;
    return raw;
  } catch {
    return null;
  }
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function acquireLock(file: string, kind: string): Promise<Result<LockPayload>> {
  const existing = await readLock(file);
  if (existing && pidAlive(existing.pid)) {
    return err("conflict", `${kind} already running (pid ${existing.pid})`);
  }
  const payload: LockPayload = { pid: process.pid, kind, startedAt: new Date().toISOString() };
  await writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return ok(payload);
}

export async function touchLock(file: string, patch: Partial<LockPayload>): Promise<void> {
  const current = (await readLock(file)) ?? {
    pid: process.pid,
    kind: "unknown",
    startedAt: new Date().toISOString(),
  };
  await writeFile(file, `${JSON.stringify({ ...current, ...patch }, null, 2)}\n`, "utf8");
}

export async function releaseLock(file: string): Promise<void> {
  const existing = await readLock(file);
  if (existing && existing.pid !== process.pid && pidAlive(existing.pid)) return;
  await rm(file, { force: true });
}
