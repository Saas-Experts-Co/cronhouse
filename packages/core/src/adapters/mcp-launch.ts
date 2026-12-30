import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { resultBlockJsonSchema } from "../schemas/result-block.js";
import type { BoundWorkspaceMcp, WorkspaceMcpServer } from "./types.js";

export function mcpServerPath(): string {
  const here = fileURLToPath(import.meta.url);
  const ts = here.endsWith(".ts");
  return path
    .join(path.dirname(here), "..", "worker", ts ? "mcp-server.ts" : "mcp-server.js")
    .replace(/\\/g, "/");
}

export function mcpServerLaunch(envFile?: string): { command: string; args: string[] } {
  const here = fileURLToPath(import.meta.url);
  const ts = here.endsWith(".ts");
  const server = mcpServerPath();
  const command = process.execPath.replace(/\\/g, "/");
  const extra = envFile ? [envFile.replace(/\\/g, "/")] : [];
  if (ts) return { command, args: ["--import", "tsx", server, ...extra] };
  return { command, args: [server, ...extra] };
}

/** Space-free MCP argv so Codex `-c` does not drop the server. */
export async function writeMcpWorkspace(
  workDir: string,
  env: Record<string, string>,
  servers: WorkspaceMcpServer[] = [],
): Promise<{ command: string; args: string[]; mcpConfigPath: string; workspaceMcp: BoundWorkspaceMcp[] }> {
  await mkdir(path.join(workDir, ".codex"), { recursive: true });
  const server = mcpServerPath();
  await writeFile(
    path.join(workDir, "mcp-env.json"),
    `${JSON.stringify({ ...env, _server: server }, null, 2)}\n`,
    "utf8",
  );
  await writeFile(
    path.join(workDir, "cronhouse-mcp.mjs"),
    [
      "import { appendFileSync, readFileSync } from \"node:fs\";",
      "import { pathToFileURL } from \"node:url\";",
      "const boot = new URL(\"./mcp-boot.log\", import.meta.url);",
      "appendFileSync(boot, `${new Date().toISOString()} start\\n`);",
      "const env = JSON.parse(readFileSync(new URL(\"./mcp-env.json\", import.meta.url), \"utf8\"));",
      "for (const [k, v] of Object.entries(env)) {",
      "  if (k === \"_server\") continue;",
      "  if (typeof v === \"string\") process.env[k] = v;",
      "}",
      "appendFileSync(boot, `${new Date().toISOString()} env\\n`);",
      "await import(pathToFileURL(env._server).href);",
      "appendFileSync(boot, `${new Date().toISOString()} imported\\n`);",
      "",
    ].join("\n"),
    "utf8",
  );
  const command = process.execPath.replace(/\\/g, "/");
  const args = ["cronhouse-mcp.mjs"];
  const scopedEnv = ["CRONHOUSE_HOME", "CRONHOUSE_PROJECT", "CRONHOUSE_RUN_ID", "CRONHOUSE_RUN_ROOT", "CRONHOUSE_CHAT_ID", "CRONHOUSE_TVAULT_BIN"];
  const context = Object.fromEntries(scopedEnv.flatMap((name) => {
    if (!env[name] || (env.CRONHOUSE_CHAT_ID && name.startsWith("CRONHOUSE_RUN_"))) return [];
    return [[name, env[name]]];
  }));
  const workspaceMcp = await Promise.all(servers.map(async ({ entry, ...server }) => {
    const filename = `cronhouse-mcp-${server.name}.mjs`;
    await writeFile(path.join(workDir, filename), [
      'import { pathToFileURL } from "node:url";',
      `for (const name of ${JSON.stringify(scopedEnv)}) delete process.env[name];`,
      `Object.assign(process.env, ${JSON.stringify(context)});`,
      `await import(pathToFileURL(${JSON.stringify(entry)}).href);`,
      "",
    ].join("\n"), "utf8");
    return { ...server, command, args: [filename] };
  }));
  await writeFile(
    path.join(workDir, ".codex", "config.toml"),
    [
      "[mcp_servers.cronhouse]",
      `command = ${JSON.stringify(command)}`,
      `args = ${JSON.stringify(args)}`,
      "startup_timeout_sec = 30",
      "required = true",
      "enabled = true",
      "",
    ].join("\n"),
    "utf8",
  );
  const mcpConfigPath = path.join(workDir, ".mcp.json").replace(/\\/g, "/");
  await writeFile(
    mcpConfigPath,
    `${JSON.stringify(
      {
        mcpServers: {
          cronhouse: {
            type: "stdio",
            command,
            args,
          },
          ...Object.fromEntries(workspaceMcp.map((server) => [server.name, {
            type: "stdio", command: server.command, args: server.args,
          }])),
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  return { command, args, mcpConfigPath, workspaceMcp };
}

export async function writeResultSchema(workDir: string): Promise<string> {
  const dest = path.join(workDir, "cronhouse-result.schema.json");
  await writeFile(dest, `${JSON.stringify(resultBlockJsonSchema, null, 2)}\n`, "utf8");
  return dest;
}

export function tomlInline(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `[${value.map(tomlInline).join(", ")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([k, v]) => `${JSON.stringify(k)}=${tomlInline(v)}`,
    );
    return `{${entries.join(", ")}}`;
  }
  return JSON.stringify(value);
}

export function mcpConfigArgs(mcp: { command: string; args: string[]; env: Record<string, string> }): string[] {
  const prefix = "mcp_servers.cronhouse";
  const args = [
    "-c",
    `${prefix}.command=${tomlInline(mcp.command)}`,
    "-c",
    `${prefix}.args=${tomlInline(mcp.args)}`,
    "-c",
    `${prefix}.startup_timeout_sec=30`,
    "-c",
    `${prefix}.required=true`,
    "-c",
    `${prefix}.enabled=true`,
  ];
  if (Object.keys(mcp.env).length) {
    args.push("-c", `${prefix}.env=${tomlInline(mcp.env)}`);
  }
  return args;
}

export function workspaceMcpConfigArgs(server: BoundWorkspaceMcp): string[] {
  const prefix = `mcp_servers.${server.name}`;
  return [
    "-c", `${prefix}.command=${tomlInline(server.command)}`,
    "-c", `${prefix}.args=${tomlInline(server.args)}`,
    "-c", `${prefix}.enabled_tools=${tomlInline(server.tools)}`,
    "-c", `${prefix}.tool_timeout_sec=${server.toolTimeoutSeconds ?? 60}`,
    "-c", `${prefix}.required=true`,
    "-c", `${prefix}.enabled=true`,
  ];
}
