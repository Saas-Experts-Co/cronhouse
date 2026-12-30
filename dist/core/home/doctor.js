import { access, readFile } from "node:fs/promises";
import { constants, existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { pidAlive, readLock } from "../lockfile.js";
import { homePaths } from "../paths.js";
import { ok } from "../result.js";
async function certFingerprint(file) {
    try {
        return new X509Certificate(await readFile(file)).fingerprint256;
    }
    catch {
        return null;
    }
}
function onPath(bin) {
    // `where` on Windows does not accept a full path.
    if (path.isAbsolute(bin))
        return existsSync(bin);
    const cmd = process.platform === "win32" ? "where" : "which";
    const r = spawnSync(cmd, [bin], { encoding: "utf8" });
    return r.status === 0;
}
export async function doctor(ctx) {
    const p = homePaths(ctx.home);
    const exists = async (file) => {
        try {
            await access(file, constants.F_OK);
            return true;
        }
        catch {
            return false;
        }
    };
    const upcoming = await ctx.index.nextSchedule();
    const lock = await readLock(p.daemonLock);
    const listenUrl = lock && pidAlive(lock.pid) ? lock.listenUrl ?? null : null;
    const config = structuredClone(ctx.config);
    if (config.email?.apiKey)
        config.email = { ...config.email, apiKey: "***" };
    return ok({
        home: ctx.home,
        config,
        index: true,
        objectCounts: await ctx.index.counts(),
        tvault: { found: onPath(ctx.config.vault.bin), bin: ctx.config.vault.bin },
        codex: { found: onPath(process.env.CRONHOUSE_CODEX_BIN || "codex") },
        claude: { found: onPath(process.env.CRONHOUSE_CLAUDE_BIN || "claude") },
        daemonLock: await exists(p.daemonLock),
        proxy: {
            listening: listenUrl !== null,
            listenUrl,
            certFiles: (await exists(p.proxyKey)) && (await exists(p.proxyCert)),
            certFingerprint: await certFingerprint(p.proxyCert),
        },
        nextDue: upcoming?.nextFireAt ?? null,
    });
}
