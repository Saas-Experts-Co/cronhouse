import { spawnSync } from "node:child_process";
import type { Ctx } from "../context.js";
import { err, ok, type Result } from "../result.js";
import { claudeBin } from "../adapters/claude.js";
import { codexBin } from "../adapters/codex.js";
import { resolveBin } from "../adapters/resolve-bin.js";

export type RuntimeInfo = {
  runtime: "codex" | "claude";
  bin: string;
  found: boolean;
  version: string | null;
};

function probe(bin: string): { found: boolean; version: string | null } {
  const { command, prefixArgs } = resolveBin(bin);
  const ver = spawnSync(command, [...prefixArgs, "--version"], { encoding: "utf8", windowsHide: true });
  if (ver.error) return { found: false, version: null };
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
  const { command, prefixArgs } = resolveBin(bin);
  const login = spawnSync(command, [...prefixArgs, "login"], { stdio: "inherit" });
  if (login.error) return err("unavailable", `Could not run ${bin} login: ${login.error.message}`);
  return ok({ started: true });
}

export async function runtimeStatus(ctx: Ctx): Promise<Result<RuntimeInfo[]>> {
  return listRuntimes(ctx);
}
