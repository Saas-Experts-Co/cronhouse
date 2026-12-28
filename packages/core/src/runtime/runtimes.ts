import { spawnSync } from "node:child_process";
import type { Ctx } from "../context.js";
import { ok, type Result } from "../result.js";
import { claudeBin } from "../adapters/claude.js";
import { codexBin } from "../adapters/codex.js";

export type RuntimeInfo = {
  runtime: "codex" | "claude";
  bin: string;
  found: boolean;
  version: string | null;
};

function probe(bin: string): { found: boolean; version: string | null } {
  const which = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { encoding: "utf8" });
  if (which.status !== 0) return { found: false, version: null };
  const ver = spawnSync(bin, ["--version"], { encoding: "utf8" });
  return { found: true, version: ver.stdout.trim() || ver.stderr.trim() || null };
}

export async function listRuntimes(_ctx: Ctx): Promise<Result<RuntimeInfo[]>> {
  return ok([
    { runtime: "codex", bin: codexBin(), ...probe(codexBin()) },
    { runtime: "claude", bin: claudeBin(), ...probe(claudeBin()) },
  ]);
}

export async function runtimeLogin(_ctx: Ctx, runtime: "codex" | "claude"): Promise<Result<{ started: boolean }>> {
  const bin = runtime === "claude" ? claudeBin() : codexBin();
  spawnSync(bin, ["login"], { stdio: "inherit" });
  return ok({ started: true });
}

export async function runtimeStatus(ctx: Ctx): Promise<Result<RuntimeInfo[]>> {
  return listRuntimes(ctx);
}
