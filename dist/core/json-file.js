import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { err, ok } from "./result.js";
export async function ensureDir(dir) {
    await mkdir(dir, { recursive: true });
}
export async function readJsonFile(filePath, schema) {
    let raw;
    try {
        raw = await readFile(filePath, "utf8");
    }
    catch (e) {
        const code = e.code;
        if (code === "ENOENT")
            return err("not_found", `Missing file: ${filePath}`);
        return err("io", `Cannot read ${filePath}: ${String(e)}`);
    }
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        return err("invalid_json", `Invalid JSON: ${filePath}`);
    }
    const result = schema.safeParse(parsed);
    if (!result.success) {
        return err("invalid_object", result.error.message);
    }
    return ok(result.data);
}
export async function writeJsonFile(filePath, value) {
    try {
        await ensureDir(path.dirname(filePath));
        // The daemon can save one file from two requests at once, so the pid alone is not unique.
        const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
        await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
        try {
            await rename(tmp, filePath);
        }
        catch {
            await rm(filePath, { force: true });
            await rename(tmp, filePath);
        }
        return ok(undefined);
    }
    catch (e) {
        return err("io", `Cannot write ${filePath}: ${String(e)}`);
    }
}
export async function appendJsonl(filePath, value) {
    try {
        await ensureDir(path.dirname(filePath));
        await writeFile(filePath, `${JSON.stringify(value)}\n`, { encoding: "utf8", flag: "a" });
        return ok(undefined);
    }
    catch (e) {
        return err("io", `Cannot append ${filePath}: ${String(e)}`);
    }
}
