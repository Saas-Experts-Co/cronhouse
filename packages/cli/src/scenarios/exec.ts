import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { request } from "node:https";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { ScenarioFail } from "./types.js";

export type CliOut = {
  argv: string[];
  stdout: string;
  stderr: string;
  code: number;
  json: unknown;
};

export type SuiteCtx = {
  home: string;
  codexFound: boolean;
  vaultStub: string;
  /** Runs the built `crh` entry instead of the TypeScript source. */
  bin?: string;
  /** Extra variables for every command. `undefined` removes one. */
  env?: Record<string, string | undefined>;
  daemon?: { url: string; child: ChildProcess; output: () => string };
};

/** All test homes live under src/temp, never in the system temp folder or ~/.cronhouse. */
export const TEMP_ROOT = path.resolve(fileURLToPath(new URL("../../../../temp", import.meta.url)));

export async function makeTempDir(prefix: string): Promise<string> {
  await mkdir(TEMP_ROOT, { recursive: true });
  return mkdtemp(path.join(TEMP_ROOT, prefix));
}

export async function removeTempDir(dir: string): Promise<boolean> {
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }).catch(() => undefined);
  return !existsSync(dir);
}

/** A developer's own settings must not leak into a test. Only paths to the tools themselves carry over. */
export function childEnv(ctx: SuiteCtx, extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(CRONHOUSE|GOOGLE|SMTP)_/i.test(key) || /^CRONHOUSE_(CODEX|CLAUDE|TVAULT)_BIN$/i.test(key)) env[key] = value;
  }
  env.CRONHOUSE_HOME = ctx.home;
  env.BROWSER = "none";
  if (ctx.vaultStub) env.CRONHOUSE_TVAULT_BIN = ctx.vaultStub;
  return { ...env, ...ctx.env, ...extra };
}

function cliRoot(): string {
  return path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
}

function cliPrefix(ctx: SuiteCtx): string[] {
  if (ctx.bin) return [ctx.bin];
  const here = fileURLToPath(import.meta.url);
  const bin = path.join(path.dirname(here), "..", here.endsWith(".ts") ? "bin.ts" : "bin.js");
  if (bin.endsWith(".ts")) return ["--import", "tsx", bin];
  return [bin];
}

function killChildTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

export async function sh(
  ctx: SuiteCtx,
  argv: string[],
  opts: {
    stdin?: string;
    json?: boolean;
    timeoutMs?: number;
    env?: Record<string, string | undefined>;
    /** Another home, such as a remote client's. */
    home?: string;
    /** Sees stderr while the command is still running. */
    onStderr?: (text: string) => void;
  } = {},
): Promise<CliOut> {
  const json = opts.json !== false;
  const args = [...cliPrefix(ctx), ...argv, "--home", opts.home ?? ctx.home];
  if (json) args.push("--json");
  const env = childEnv(ctx, opts.env);
  const timeoutMs = opts.timeoutMs ?? 60_000;

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: cliRoot(),
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      stderr += `\n[harbor] timed out after ${timeoutMs}ms\n`;
      killChildTree(child.pid);
    }, timeoutMs);
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
      opts.onStderr?.(stderr);
    });
    if (opts.stdin !== undefined) {
      child.stdin.write(opts.stdin);
      child.stdin.end();
    } else {
      child.stdin.end();
    }
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let parsed: unknown = null;
      const trimmed = stdout.trim();
      if (trimmed) {
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          parsed = null;
        }
      }
      resolve({ argv, stdout, stderr, code: code ?? 1, json: parsed });
    });
  });
}

export function expectOk<T = Record<string, unknown>>(out: CliOut, what: string): T {
  const failed =
    out.code !== 0 ||
    (out.json && typeof out.json === "object" && out.json !== null && "ok" in out.json && (out.json as { ok?: boolean }).ok === false);
  if (failed) {
    const errObj = out.json as { error?: string; code?: string } | null;
    throw new ScenarioFail(`${what}: ${errObj?.error ?? (out.stderr.trim() || `exit ${out.code}`)}`, {
      argv: out.argv,
      code: out.code,
      stdout: out.stdout,
      stderr: out.stderr,
      json: out.json,
    });
  }
  return out.json as T;
}

export function expectFail(out: CliOut, what: string, code?: string): { error: string; code: string } {
  const obj = out.json as { ok?: boolean; error?: string; code?: string } | null;
  const isErr = out.code !== 0 || obj?.ok === false;
  if (!isErr) {
    throw new ScenarioFail(`${what}: expected CLI failure, got success`, {
      argv: out.argv,
      stdout: out.stdout,
      json: out.json,
    });
  }
  if (code && obj?.code !== code) {
    throw new ScenarioFail(`${what}: expected code ${code}, got ${obj?.code ?? out.code}`, {
      argv: out.argv,
      json: out.json,
      stderr: out.stderr,
    });
  }
  return { error: obj?.error ?? out.stderr.trim(), code: obj?.code ?? String(out.code) };
}

export function expectMatch(out: CliOut, re: RegExp, what: string): void {
  if (!re.test(out.stdout)) {
    throw new ScenarioFail(`${what}: stdout did not match ${re}`, { argv: out.argv, stdout: out.stdout });
  }
}

export function expectNoMatch(out: CliOut, re: RegExp, what: string): void {
  if (re.test(out.stdout)) {
    throw new ScenarioFail(`${what}: stdout matched ${re}`, { argv: out.argv, stdout: out.stdout });
  }
}

/** Starts the real daemon with its HTTPS listener on a free port and waits until it answers. */
export async function startDaemon(ctx: SuiteCtx, env: Record<string, string | undefined> = {}): Promise<string> {
  if (ctx.daemon) {
    // Settings given now would be ignored, and a stand-in the test relies on might not be loaded.
    if (Object.keys(env).length) throw new ScenarioFail("The daemon is already running, so it cannot take new settings", { env });
    return ctx.daemon.url;
  }
  expectOk(await sh(ctx, ["config", "set", "proxy.port", "0"]), "config set proxy.port");
  const child = spawn(
    process.execPath,
    [...cliPrefix(ctx), "daemon", "start", "--foreground", "--home", ctx.home, "--json"],
    { cwd: cliRoot(), env: childEnv(ctx, env), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (d) => (output += String(d)));
  child.stderr.on("data", (d) => (output += String(d)));
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && child.exitCode === null) {
    const lock = await readFile(path.join(ctx.home, "daemon.lock"), "utf8").then(JSON.parse).catch(() => null);
    if (lock?.pid === child.pid && lock.listenUrl) {
      ctx.daemon = { url: lock.listenUrl, child, output: () => output };
      return lock.listenUrl;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  killChildTree(child.pid);
  throw new ScenarioFail("The daemon did not start listening", { output });
}

/** Asks the daemon to stop, so it exits cleanly and writes its coverage. */
export async function stopDaemon(ctx: SuiteCtx): Promise<void> {
  const running = ctx.daemon;
  if (!running) return;
  ctx.daemon = undefined;
  const exited = new Promise<void>((resolve) => {
    if (running.child.exitCode !== null) resolve();
    else running.child.once("exit", () => resolve());
  });
  await sh(ctx, ["daemon", "stop"]);
  await Promise.race([exited, new Promise((r) => setTimeout(r, 15_000).unref())]);
  if (running.child.exitCode === null) killChildTree(running.child.pid);
}

/** Runs one command against the daemon over HTTPS, from a client home that holds only its cert and session. */
export async function shViaProxy(
  ctx: SuiteCtx,
  argv: string[],
  opts: Parameters<typeof sh>[2] & { clientHome: string },
): Promise<CliOut> {
  const { clientHome, ...rest } = opts;
  return sh(ctx, [...argv, "--url", await startDaemon(ctx)], { ...rest, home: clientHome });
}

export type HttpOut = { status: number; headers: Record<string, string | string[] | undefined>; body: Buffer; json: any };

export async function proxyFetch(
  ctx: SuiteCtx,
  method: string,
  route: string,
  opts: { token?: string; body?: unknown; form?: FormData; headers?: Record<string, string> } = {},
): Promise<HttpOut> {
  const url = new URL(route, await startDaemon(ctx));
  const ca = await readFile(path.join(ctx.home, "certs", "proxy.crt"), "utf8");
  const headers: Record<string, string> = { ...opts.headers };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  let payload: Buffer | undefined;
  if (opts.form) {
    const encoded = new Response(opts.form);
    headers["content-type"] = encoded.headers.get("content-type") ?? "";
    payload = Buffer.from(await encoded.arrayBuffer());
  } else if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    payload = Buffer.from(typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body));
  }
  if (payload) headers["content-length"] = String(payload.length);
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers, ca, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => {
        const body = Buffer.concat(chunks);
        let json: unknown = null;
        try {
          json = JSON.parse(body.toString("utf8"));
        } catch {
          /* not JSON */
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body, json });
      });
    });
    req.on("error", reject);
    req.end(payload);
  });
}
