import { readFile } from "node:fs/promises";
import { readStdinJson } from "./print.js";

export async function loadBody(file?: unknown): Promise<Record<string, unknown> | undefined> {
  if (file === "-") return (await readStdinJson()) as Record<string, unknown> | undefined;
  if (typeof file === "string" && file) {
    const text = await readFile(file, "utf8");
    return JSON.parse(text) as Record<string, unknown>;
  }
  if (!process.stdin.isTTY) return (await readStdinJson()) as Record<string, unknown> | undefined;
  return undefined;
}
