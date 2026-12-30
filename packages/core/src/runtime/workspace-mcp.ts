import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { WorkspaceMcpServer, RuntimeKind } from "../adapters/types.js";
import type { Ctx } from "../context.js";
import { homePaths } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import { resolveInside } from "../safe-path.js";
import { slugSchema } from "../schemas/shared.js";

const identifier = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const grantSchema = z.discriminatedUnion("scope", [
  z.strictObject({ scope: z.literal("workspace") }),
  z.strictObject({ scope: z.literal("project"), project: slugSchema }),
  z.strictObject({ scope: z.literal("agent"), agent: slugSchema, project: slugSchema.optional() }),
]);
const manifestSchema = z.strictObject({
  servers: z.record(identifier.refine((name) => name !== "cronhouse"), z.strictObject({
    entry: z.string().min(1).endsWith(".mjs"),
    runtime: z.enum(["codex", "claude", "both"]).default("both"),
    grants: z.array(grantSchema).min(1),
    tools: z.array(identifier).min(1),
    toolTimeoutSeconds: z.number().int().min(1).max(1800).optional(),
  })),
});

export async function loadWorkspaceMcp(
  ctx: Ctx,
  scope: { project?: string; agent?: string; runtime: RuntimeKind },
): Promise<Result<WorkspaceMcpServer[]>> {
  const root = homePaths(ctx.home).workspace;
  const file = path.join(root, "mcp.json");
  let text: string;
  try {
    const actual = await realpath(file);
    const expected = path.join(await realpath(root), "mcp.json");
    if (path.relative(expected, actual)) {
      return err("invalid_path", "The MCP registry must be stored in the cronhouse workspace");
    }
    text = await readFile(actual, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return ok([]);
    return err("io", "Cannot read workspace MCP configuration");
  }

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return err("invalid_object", "Invalid JSON in workspace MCP configuration");
  }
  const manifest = manifestSchema.safeParse(data);
  if (!manifest.success) {
    return err("invalid_object", `Invalid workspace MCP configuration: ${manifest.error.issues.map((issue) => issue.path.join(".")).join(", ")}`);
  }

  const servers: WorkspaceMcpServer[] = [];
  for (const [name, server] of Object.entries(manifest.data.servers)) {
    if (server.runtime !== "both" && server.runtime !== scope.runtime) continue;
    const granted = server.grants.some((grant) => {
      if (grant.scope === "workspace") return true;
      if (grant.scope === "project") return grant.project === scope.project;
      return grant.agent === scope.agent && (!grant.project || grant.project === scope.project);
    });
    if (!granted) continue;
    const entry = resolveInside(root, server.entry);
    if (!entry.ok) return err("invalid_path", `MCP entry for ${name} must stay inside the workspace`);
    try {
      const actual = await realpath(entry.data);
      const relative = path.relative(await realpath(root), actual);
      if (!resolveInside(root, relative).ok || !(await stat(actual)).isFile()) {
        return err("invalid_path", `MCP entry for ${name} must be a file inside the workspace`);
      }
      servers.push({ name, entry: actual, tools: server.tools, toolTimeoutSeconds: server.toolTimeoutSeconds });
    } catch {
      return err("io", `Cannot open workspace MCP entry for ${name}`);
    }
  }
  return ok(servers);
}
