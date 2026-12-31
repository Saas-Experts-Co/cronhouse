import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { err, ok, type Result } from "../result.js";
import { loadRun, runRootFromFile } from "./store.js";
import { readRunStdout } from "./run-output.js";

export type TranscriptEntry = {
  source: string;
  body: string;
};

async function readIfExists(file: string, budget = 80_000): Promise<string> {
  try {
    const raw = await readFile(file, "utf8");
    return raw.length > budget ? raw.slice(-budget) : raw;
  } catch {
    return "";
  }
}

export async function listRunTranscript(ctx: Ctx, runId: string): Promise<Result<TranscriptEntry[]>> {
  const loaded = await loadRun(ctx, runId);
  if (!loaded.ok) return loaded;
  const root = runRootFromFile(loaded.data.file);
  const logs = path.join(root, "logs");
  const out: TranscriptEntry[] = [];
  const stdout = (await readRunStdout(root)).toString("utf8").slice(-80_000);
  const stderr = await readIfExists(path.join(logs, "stderr.log"), 20_000);
  if (stdout.trim()) out.push({ source: "stdout.log", body: stdout });
  if (stderr.trim()) out.push({ source: "stderr.log", body: stderr });
  let names: string[] = [];
  try {
    names = (await readdir(logs)).filter((n) => n.startsWith("last-message-") && n.endsWith(".txt")).sort();
  } catch {
    names = [];
  }
  for (const name of names) {
    const body = await readIfExists(path.join(logs, name));
    if (body.trim()) out.push({ source: name, body });
  }
  if (!out.length) return err("not_found", "No transcript yet");
  return ok(out);
}
