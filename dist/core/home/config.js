import { readFile } from "node:fs/promises";
import { DEFAULT_PROXY, installationConfigSchema } from "../schemas/config.js";
import { writeJsonFile } from "../json-file.js";
import { defaultHome, homePaths } from "../paths.js";
import { err, ok } from "../result.js";
export async function readConfig(home = defaultHome()) {
    const file = homePaths(home).config;
    let raw;
    try {
        raw = await readFile(file, "utf8");
    }
    catch {
        return err("not_initialized", `No Cronhouse home at ${home}. Run cronhouse init.`);
    }
    try {
        const parsed = installationConfigSchema.safeParse(JSON.parse(raw));
        if (!parsed.success)
            return err("invalid_config", parsed.error.message);
        return ok(parsed.data);
    }
    catch {
        return err("invalid_config", `Invalid config.json in ${home}`);
    }
}
export async function writeConfig(home, config) {
    return writeJsonFile(homePaths(home).config, config);
}
const ALLOWED = new Set([
    "index.driver",
    "index.postgresUrl",
    "index.sqlitePath",
    "runtimes",
    "defaultRuntime",
    "vault.bin",
    "vault.workspaceDir",
    "email.from",
    "email.apiKey",
    "proxy.host",
    "proxy.port",
]);
export async function setConfigKey(home, key, value) {
    if (!ALLOWED.has(key))
        return err("invalid_object", `Config key not writable: ${key}`);
    const cfg = await readConfig(home);
    if (!cfg.ok)
        return cfg;
    const next = structuredClone(cfg.data);
    if (key === "index.driver") {
        if (value === "postgres")
            next.index = { driver: "postgres", postgresUrl: next.index.driver === "postgres" ? next.index.postgresUrl : undefined };
        else
            next.index = { driver: "sqlite", sqlitePath: next.index.driver === "sqlite" ? next.index.sqlitePath : "index.sqlite" };
    }
    else if (key === "index.postgresUrl") {
        next.index = { driver: "postgres", postgresUrl: value };
    }
    else if (key === "index.sqlitePath") {
        next.index = { driver: "sqlite", sqlitePath: value };
    }
    else if (key === "runtimes") {
        next.runtimes = value.split(",").map((s) => s.trim()).filter(Boolean);
    }
    else if (key === "defaultRuntime") {
        next.defaultRuntime = value === "null" || value === "" ? null : value;
    }
    else if (key === "vault.bin") {
        next.vault.bin = value;
    }
    else if (key === "vault.workspaceDir") {
        next.vault.workspaceDir = value;
    }
    else if (key === "email.from") {
        next.email = { from: value, apiKey: next.email?.apiKey || "unset" };
    }
    else if (key === "email.apiKey") {
        next.email = { from: next.email?.from || "cronhouse@localhost", apiKey: value };
    }
    else if (key === "proxy.host") {
        next.proxy = { ...DEFAULT_PROXY, ...next.proxy, host: value };
    }
    else if (key === "proxy.port") {
        next.proxy = { ...DEFAULT_PROXY, ...next.proxy, port: value.trim() ? Number(value) : Number.NaN };
    }
    const parsed = installationConfigSchema.safeParse(next);
    if (!parsed.success)
        return err("invalid_config", parsed.error.message);
    const written = await writeConfig(home, parsed.data);
    if (!written.ok)
        return written;
    return ok(parsed.data);
}
export async function getConfig(ctxHome, key) {
    const home = ctxHome || defaultHome();
    const cfg = await readConfig(home);
    if (!cfg.ok)
        return cfg;
    if (!key)
        return ok(cfg.data);
    const parts = key.split(".");
    let cur = cfg.data;
    for (const p of parts) {
        if (typeof cur !== "object" || cur === null || !(p in cur)) {
            return err("not_found", `Unknown config key ${key}`);
        }
        cur = cur[p];
    }
    return ok(cur);
}
