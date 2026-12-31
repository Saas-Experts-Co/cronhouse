import { readFile } from "node:fs/promises";
import { DEFAULT_PROXY, installationConfigSchema, type InstallationConfig } from "../schemas/config.js";
import { writeJsonFile } from "../json-file.js";
import { defaultHome, homePaths } from "../paths.js";
import { err, ok, type Result } from "../result.js";

export async function readConfig(home = defaultHome()): Promise<Result<InstallationConfig>> {
  const file = homePaths(home).config;
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    return err("not_initialized", `No Cronhouse home at ${home}. Run cronhouse init.`);
  }
  try {
    const parsed = installationConfigSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return err("invalid_config", parsed.error.message);
    return ok(parsed.data);
  } catch {
    return err("invalid_config", `Invalid config.json in ${home}`);
  }
}

export async function writeConfig(home: string, config: InstallationConfig): Promise<Result<void>> {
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
  "runs.keepForDays",
  "runs.onExpire",
]);

export async function setConfigKey(home: string, key: string, value: string): Promise<Result<InstallationConfig>> {
  if (!ALLOWED.has(key)) return err("invalid_object", `Config key not writable: ${key}`);
  const cfg = await readConfig(home);
  if (!cfg.ok) return cfg;
  const next = structuredClone(cfg.data) as InstallationConfig & Record<string, unknown>;
  if (key === "index.driver") {
    if (value === "postgres") next.index = { driver: "postgres", postgresUrl: next.index.driver === "postgres" ? next.index.postgresUrl : undefined };
    else next.index = { driver: "sqlite", sqlitePath: next.index.driver === "sqlite" ? next.index.sqlitePath : "index.sqlite" };
  } else if (key === "index.postgresUrl") {
    next.index = { driver: "postgres", postgresUrl: value };
  } else if (key === "index.sqlitePath") {
    next.index = { driver: "sqlite", sqlitePath: value };
  } else if (key === "runtimes") {
    next.runtimes = value.split(",").map((s) => s.trim()).filter(Boolean) as InstallationConfig["runtimes"];
  } else if (key === "defaultRuntime") {
    next.defaultRuntime = value === "null" || value === "" ? null : (value as "codex" | "claude");
  } else if (key === "vault.bin") {
    next.vault.bin = value;
  } else if (key === "vault.workspaceDir") {
    next.vault.workspaceDir = value;
  } else if (key === "email.from") {
    next.email = { from: value, apiKey: next.email?.apiKey || "unset" };
  } else if (key === "email.apiKey") {
    next.email = { from: next.email?.from || "cronhouse@localhost", apiKey: value };
  } else if (key === "proxy.host") {
    next.proxy = { ...DEFAULT_PROXY, ...next.proxy, host: value };
  } else if (key === "proxy.port") {
    next.proxy = { ...DEFAULT_PROXY, ...next.proxy, port: value.trim() ? Number(value) : Number.NaN };
  } else if (key === "runs.keepForDays") {
    const keepForDays = value === "null" || value === "" ? null : Number(value);
    next.runs = {
      keepForDays: keepForDays === null || Number.isInteger(keepForDays) ? keepForDays : Number.NaN,
      onExpire: next.runs?.onExpire ?? "zip",
    };
  } else if (key === "runs.onExpire") {
    next.runs = { keepForDays: next.runs?.keepForDays ?? null, onExpire: value as "delete" | "zip" | "move" };
  }
  const parsed = installationConfigSchema.safeParse(next);
  if (!parsed.success) return err("invalid_config", parsed.error.message);
  const written = await writeConfig(home, parsed.data);
  if (!written.ok) return written;
  return ok(parsed.data);
}

export async function getConfig(ctxHome?: string, key?: string): Promise<Result<unknown>> {
  const home = ctxHome || defaultHome();
  const cfg = await readConfig(home);
  if (!cfg.ok) return cfg;
  if (!key) return ok(cfg.data);
  const parts = key.split(".");
  let cur: unknown = cfg.data;
  for (const p of parts) {
    if (typeof cur !== "object" || cur === null || !(p in cur)) {
      return err("not_found", `Unknown config key ${key}`);
    }
    cur = (cur as Record<string, unknown>)[p];
  }
  return ok(cur);
}
