import { spawn } from "node:child_process";
import { projectVaultDir } from "../paths.js";
import { err, ok } from "../result.js";
function tvaultBin(ctx) {
    return process.env.CRONHOUSE_TVAULT_BIN || ctx.config.vault.bin;
}
function spawnTvault(ctx, args, cwd) {
    const bin = tvaultBin(ctx);
    const js = bin.endsWith(".js") || bin.endsWith(".mjs") || bin.endsWith(".cjs");
    return spawn(js ? process.execPath : bin, js ? [bin, ...args] : args, {
        cwd,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
    });
}
function vaultDir(ctx, project) {
    if (project)
        return projectVaultDir(ctx.home, project);
    return `${ctx.home}/${ctx.config.vault.workspaceDir}`.replace(/\\/g, "/");
}
export async function secretList(ctx, opts = {}) {
    const dir = vaultDir(ctx, opts.global || !opts.project ? undefined : opts.project);
    const listed = await runTvault(ctx, ["list", "--no-agent"], dir);
    if (!listed.ok)
        return listed;
    const names = opts.prefix ? listed.data.names.filter((n) => n.startsWith(opts.prefix)) : listed.data.names;
    return ok({ names });
}
export async function secretSet(ctx, name, value, opts = {}) {
    const dir = vaultDir(ctx, opts.global || !opts.project ? undefined : opts.project);
    const written = await runTvault(ctx, ["set", name, "--stdin"], dir, value);
    if (!written.ok)
        return written;
    return ok({ name });
}
export async function secretRemove(ctx, name, opts = {}) {
    const dir = vaultDir(ctx, opts.global || !opts.project ? undefined : opts.project);
    const removed = await runTvault(ctx, ["delete", name, "--no-agent"], dir);
    if (!removed.ok)
        return removed;
    return ok({ name });
}
export async function secretResolve(ctx, name, opts = {}) {
    if (opts.project) {
        const projectList = await secretList(ctx, { project: opts.project });
        if (projectList.ok && projectList.data.names.includes(name)) {
            if (!opts.show)
                return ok({ found: "project" });
            const value = await readTvault(ctx, name, vaultDir(ctx, opts.project));
            if (!value.ok)
                return value;
            return ok({ found: "project", value: value.data });
        }
    }
    const workspace = await secretList(ctx, { global: true });
    if (workspace.ok && workspace.data.names.includes(name)) {
        if (!opts.show)
            return ok({ found: "workspace" });
        const value = await readTvault(ctx, name, vaultDir(ctx));
        if (!value.ok)
            return value;
        return ok({ found: "workspace", value: value.data });
    }
    return err("not_found", `Secret not found: ${name}`);
}
async function runTvault(ctx, args, cwd, stdin) {
    return new Promise((resolve) => {
        const child = spawnTvault(ctx, args, cwd);
        let out = "";
        let errOut = "";
        child.stdout?.on("data", (d) => {
            out += String(d);
        });
        child.stderr?.on("data", (d) => {
            errOut += String(d);
        });
        child.on("error", () => resolve(err("unavailable", `TinyVault binary not found: ${tvaultBin(ctx)}`)));
        if (stdin !== undefined) {
            child.stdin?.write(stdin);
            child.stdin?.end();
        }
        child.on("close", (code) => {
            if (code !== 0) {
                resolve(err("vault", errOut.trim() || `tvault exited ${code}`));
                return;
            }
            const names = out
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);
            resolve(ok({ names }));
        });
    });
}
async function readTvault(ctx, name, cwd) {
    return new Promise((resolve) => {
        const child = spawnTvault(ctx, ["get", name, "--no-agent"], cwd);
        let out = "";
        let errOut = "";
        child.stdout?.on("data", (d) => {
            out += String(d);
        });
        child.stderr?.on("data", (d) => {
            errOut += String(d);
        });
        child.on("error", () => resolve(err("unavailable", `TinyVault binary not found: ${tvaultBin(ctx)}`)));
        child.on("close", (code) => {
            if (code !== 0) {
                resolve(err("vault", errOut.trim() || `tvault exited ${code}`));
                return;
            }
            resolve(ok(out.replace(/\r?\n$/, "")));
        });
    });
}
