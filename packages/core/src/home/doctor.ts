import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { spawnSync } from "node:child_process";
import type { Ctx } from "../context.js";
import { homePaths } from "../paths.js";
import { ok, type Result } from "../result.js";

export type DoctorReport = {
  home: string;
  config: boolean;
  index: boolean;
  objectCounts: Record<string, number>;
  tvault: { found: boolean; bin: string };
  codex: { found: boolean };
  claude: { found: boolean };
  daemonLock: boolean;
  nextDue: string | null;
};

function onPath(bin: string): boolean {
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
  return ok({
    home: ctx.home,
    config: await exists(p.config),
    index: true,
    objectCounts: await ctx.index.counts(),
    tvault: { found: onPath(ctx.config.vault.bin), bin: ctx.config.vault.bin },
    codex: { found: onPath(process.env.CRONHOUSE_CODEX_BIN || "codex") },
    claude: { found: onPath(process.env.CRONHOUSE_CLAUDE_BIN || "claude") },
    daemonLock: await exists(p.daemonLock),
    nextDue: upcoming?.nextFireAt ?? null,
  });
}
