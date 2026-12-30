import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { err, ok, resolveInside } from "#cronhouse/core";
import { unzipSync, zipSync } from "fflate";
const MAX_UNPACKED = 200 * 1024 * 1024;
const MAX_FILES = 5_000;
export async function zipDir(dir) {
    const files = {};
    async function walk(rel) {
        for (const e of await readdir(path.join(dir, rel), { withFileTypes: true })) {
            const next = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory())
                await walk(next);
            else if (e.isFile())
                files[next] = new Uint8Array(await readFile(path.join(dir, next)));
        }
    }
    await walk("");
    return zipSync(files);
}
/** Refuses entries that would land outside `dest` and archives that unpack to an unreasonable size. */
export async function unzipTo(data, dest) {
    let total = 0;
    let count = 0;
    let tooBig = false;
    let entries;
    try {
        entries = unzipSync(data, {
            filter: (file) => {
                total += file.originalSize;
                count += 1;
                if (total > MAX_UNPACKED || count > MAX_FILES)
                    tooBig = true;
                return !tooBig;
            },
        });
    }
    catch {
        return err("invalid_object", "The upload is not a valid zip file");
    }
    if (tooBig)
        return err("invalid_object", "The zip file is too large");
    const files = [];
    for (const [name, body] of Object.entries(entries)) {
        if (name.endsWith("/"))
            continue;
        const target = name.includes("\\") || /^[a-zA-Z]:/.test(name) ? null : resolveInside(dest, name);
        if (!target?.ok)
            return err("invalid_path", `The zip file has an unsafe path: ${name}`);
        await mkdir(path.dirname(target.data), { recursive: true });
        await writeFile(target.data, body);
        files.push(name);
    }
    return ok({ files });
}
