import { readFile, rm, writeFile } from "node:fs/promises";
import { err, ok } from "./result.js";
export async function readLock(file) {
    try {
        const raw = JSON.parse(await readFile(file, "utf8"));
        if (typeof raw.pid !== "number")
            return null;
        return raw;
    }
    catch {
        return null;
    }
}
export function pidAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
}
export async function acquireLock(file, kind) {
    const existing = await readLock(file);
    if (existing && pidAlive(existing.pid)) {
        return err("conflict", `${kind} already running (pid ${existing.pid})`);
    }
    const payload = { pid: process.pid, kind, startedAt: new Date().toISOString() };
    await writeFile(file, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    return ok(payload);
}
export async function touchLock(file, patch) {
    const current = (await readLock(file)) ?? {
        pid: process.pid,
        kind: "unknown",
        startedAt: new Date().toISOString(),
    };
    await writeFile(file, `${JSON.stringify({ ...current, ...patch }, null, 2)}\n`, "utf8");
}
export async function releaseLock(file) {
    const existing = await readLock(file);
    if (existing && existing.pid !== process.pid && pidAlive(existing.pid))
        return;
    await rm(file, { force: true });
}
