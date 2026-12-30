import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ScenarioFail } from "./types.js";
import type { SuiteCtx } from "./exec.js";

export const PROJECT = "harbor-press";
export const MODEL = "gpt-5.6-luna" as const;

export function requireCodex(ctx: SuiteCtx): void {
  if (!ctx.codexFound) {
    throw new ScenarioFail("Codex binary not found.", { codexFound: false });
  }
}

export async function writeBody(ctx: SuiteCtx, name: string, body: unknown): Promise<string> {
  const dir = path.join(ctx.home, ".harbor-suite");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await writeFile(file, `${JSON.stringify(body, null, 2)}\n`, "utf8");
  return file;
}

export async function writeSecretFile(ctx: SuiteCtx, name: string, value: string): Promise<string> {
  const dir = path.join(ctx.home, ".harbor-suite");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, name);
  await writeFile(file, value, "utf8");
  return file;
}

export function runRoot(ctx: SuiteCtx, taskId: string, runId: string): string {
  return path.join(ctx.home, "projects", PROJECT, "tasks", taskId, "runs", runId);
}

export async function grepTree(root: string, needles: string[]): Promise<string[]> {
  const hits: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      let text = "";
      try {
        text = await readFile(full, "utf8");
      } catch {
        continue;
      }
      for (const needle of needles) {
        if (text.includes(needle)) hits.push(`${full}: ${needle}`);
      }
    }
  }
  await walk(root);
  return hits;
}

/** What the stand-in agent received and which tools it called, for one prebuilt response. */
export async function agentCalls(ctx: SuiteCtx, response: string): Promise<any[]> {
  const text = await readFile(path.join(ctx.env!.FAKE_DIR!, "calls.jsonl"), "utf8");
  const calls = text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const runs = new Set(calls.filter((c) => c.script === response).map((c) => c.cwd));
  return calls.filter((c) => runs.has(c.cwd));
}

export async function readUtf8(file: string): Promise<string> {
  return readFile(file, "utf8");
}

export function asList<T>(json: unknown): T[] {
  return Array.isArray(json) ? (json as T[]) : [];
}
