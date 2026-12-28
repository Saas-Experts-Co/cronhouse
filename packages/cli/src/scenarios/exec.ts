import { spawn } from "node:child_process";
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
};

function cliRoot(): string {
  return path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
}

function cliPrefix(): string[] {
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
  opts: { stdin?: string; json?: boolean; timeoutMs?: number } = {},
): Promise<CliOut> {
  const json = opts.json !== false;
  const args = [...cliPrefix(), ...argv, "--home", ctx.home];
  if (json) args.push("--json");
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CRONHOUSE_HOME: ctx.home,
  };
  const vaultBin = ctx.vaultStub || process.env.CRONHOUSE_TVAULT_BIN;
  if (vaultBin) env.CRONHOUSE_TVAULT_BIN = vaultBin;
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
