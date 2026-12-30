import { spawnSync } from "node:child_process";
import { err, ok } from "../result.js";
import { claudeBin } from "../adapters/claude.js";
import { codexBin } from "../adapters/codex.js";
import { resolveBin } from "../adapters/resolve-bin.js";
function probe(bin) {
    const { command, prefixArgs } = resolveBin(bin);
    const ver = spawnSync(command, [...prefixArgs, "--version"], { encoding: "utf8", windowsHide: true });
    if (ver.error)
        return { found: false, version: null };
    return { found: true, version: ver.stdout.trim() || ver.stderr.trim() || null };
}
export async function listRuntimes(_ctx) {
    return ok([
        { runtime: "codex", bin: codexBin(), ...probe(codexBin()) },
        { runtime: "claude", bin: claudeBin(), ...probe(claudeBin()) },
    ]);
}
export async function runtimeLogin(_ctx, runtime) {
    const bin = runtime === "claude" ? claudeBin() : codexBin();
    const { command, prefixArgs } = resolveBin(bin);
    const login = spawnSync(command, [...prefixArgs, "login"], { stdio: "inherit" });
    if (login.error)
        return err("unavailable", `Could not run ${bin} login: ${login.error.message}`);
    return ok({ started: true });
}
export async function runtimeStatus(ctx) {
    return listRuntimes(ctx);
}
