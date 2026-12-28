import { spawn, type ChildProcess } from "node:child_process";
import type { Ctx } from "../context.js";
import { projectVaultDir } from "../paths.js";
import { err, ok, type Result } from "../result.js";

function tvaultBin(ctx: Ctx): string {
  return process.env.CRONHOUSE_TVAULT_BIN || ctx.config.vault.bin;
}

function spawnTvault(ctx: Ctx, args: string[], cwd: string): ChildProcess {
  const bin = tvaultBin(ctx);
  const js = bin.endsWith(".js") || bin.endsWith(".mjs") || bin.endsWith(".cjs");
  return spawn(js ? process.execPath : bin, js ? [bin, ...args] : args, {
    cwd,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function vaultDir(ctx: Ctx, project?: string): string {
  if (project) return projectVaultDir(ctx.home, project);
  return `${ctx.home}/${ctx.config.vault.workspaceDir}`.replace(/\\/g, "/");
}

export async function secretList(
  ctx: Ctx,
  opts: { project?: string; global?: boolean; prefix?: string } = {},
): Promise<Result<{ names: string[] }>> {
  const dir = vaultDir(ctx, opts.global || !opts.project ? undefined : opts.project);
  const listed = await runTvault(ctx, ["list", "--no-agent"], dir);
  if (!listed.ok) return listed;
  const names = opts.prefix ? listed.data.names.filter((n) => n.startsWith(opts.prefix!)) : listed.data.names;
  return ok({ names });
}

export async function secretSet(
  ctx: Ctx,
  name: string,
  value: string,
  opts: { project?: string; global?: boolean } = {},
): Promise<Result<{ name: string }>> {
  const dir = vaultDir(ctx, opts.global || !opts.project ? undefined : opts.project);
  const written = await runTvault(ctx, ["set", name, "--stdin"], dir, value);
  if (!written.ok) return written;
  return ok({ name });
}

export async function secretRemove(
  ctx: Ctx,
  name: string,
  opts: { project?: string; global?: boolean } = {},
): Promise<Result<{ name: string }>> {
  const dir = vaultDir(ctx, opts.global || !opts.project ? undefined : opts.project);
  const removed = await runTvault(ctx, ["delete", name, "--no-agent"], dir);
  if (!removed.ok) return removed;
  return ok({ name });
}

export async function secretResolve(
  ctx: Ctx,
  name: string,
  opts: { project?: string; show?: boolean } = {},
): Promise<Result<{ found: "project" | "workspace"; value?: string }>> {
  if (opts.project) {
    const projectList = await secretList(ctx, { project: opts.project });
    if (projectList.ok && projectList.data.names.includes(name)) {
      if (!opts.show) return ok({ found: "project" });
      const value = await readTvault(ctx, name, vaultDir(ctx, opts.project));
      if (!value.ok) return value;
      return ok({ found: "project", value: value.data });
    }
  }
  const workspace = await secretList(ctx, { global: true });
  if (workspace.ok && workspace.data.names.includes(name)) {
    if (!opts.show) return ok({ found: "workspace" });
    const value = await readTvault(ctx, name, vaultDir(ctx));
    if (!value.ok) return value;
    return ok({ found: "workspace", value: value.data });
  }
  return err("not_found", `Secret not found: ${name}`);
}

async function runTvault(
  ctx: Ctx,
  args: string[],
  cwd: string,
  stdin?: string,
): Promise<Result<{ names: string[] }>> {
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

async function readTvault(ctx: Ctx, name: string, cwd: string): Promise<Result<string>> {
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
