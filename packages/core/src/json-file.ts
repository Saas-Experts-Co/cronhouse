import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ZodType } from "zod";
import { err, ok, type Result } from "./result.js";

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

export async function readJsonFile<T>(
  filePath: string,
  schema: ZodType<T>,
): Promise<Result<T>> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return err("not_found", `Missing file: ${filePath}`);
    return err("io", `Cannot read ${filePath}: ${String(e)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return err("invalid_json", `Invalid JSON: ${filePath}`);
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    return err("invalid_object", result.error.message);
  }
  return ok(result.data);
}

export async function writeJsonFile(filePath: string, value: unknown): Promise<Result<void>> {
  try {
    await ensureDir(path.dirname(filePath));
    // The daemon can save one file from two requests at once, so the pid alone is not unique.
    const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    try {
      await rename(tmp, filePath);
    } catch {
      await rm(filePath, { force: true });
      await rename(tmp, filePath);
    }
    return ok(undefined);
  } catch (e) {
    return err("io", `Cannot write ${filePath}: ${String(e)}`);
  }
}

export async function appendJsonl(filePath: string, value: unknown): Promise<Result<void>> {
  try {
    await ensureDir(path.dirname(filePath));
    await writeFile(filePath, `${JSON.stringify(value)}\n`, { encoding: "utf8", flag: "a" });
    return ok(undefined);
  } catch (e) {
    return err("io", `Cannot append ${filePath}: ${String(e)}`);
  }
}
