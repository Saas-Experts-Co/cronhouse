import { access, readFile } from "node:fs/promises";
import { constants, existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import type { Ctx } from "../context.js";
import { pidAlive, readLock } from "../lockfile.js";
import { homePaths } from "../paths.js";
import { ok, type Result } from "../result.js";
import type { InstallationConfig } from "../schemas/config.js";

export type DoctorReport = {
  home: string;
  config: InstallationConfig;
  index: boolean;
  objectCounts: Record<string, number>;
  tvault: { found: boolean; bin: string };
  codex: { found: boolean };
  claude: { found: boolean };
  daemonLock: boolean;
  proxy: { listening: boolean; listenUrl: string | null; certFiles: boolean; certFingerprint: string | null };
  nextDue: string | null;
};

async function certFingerprint(file: string): Promise<string | null> {
  try {
    return new X509Certificate(await readFile(file)).fingerprint256;
  } catch {
    return null;
  }
}

function onPath(bin: string): boolean {
  // `where` on Windows does not accept a full path.
  if (path.isAbsolute(bin)) return existsSync(bin);
  const cmd = process.platform === "win32" ? "where" : "which";
  const r = spawnSync(cmd, [bin], { encoding: "utf8" });
  return r.status === 0;
}

export async function doctor(ctx: Ctx): Promise<Result<DoctorReport>> {
  const p = homePaths(ctx.home);
  const exists = async (file: string) => {
    try {
      await access(file, constants.F_OK);
      return true;
    } catch {
      return false;
    }
  };
  const upcoming = await ctx.index.nextSchedule();
  const lock = await readLock(p.daemonLock);
  const listenUrl = lock && pidAlive(lock.pid) ? lock.listenUrl ?? null : null;
  const config = structuredClone(ctx.config);
  if (config.email?.apiKey) config.email = { ...config.email, apiKey: "***" };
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
