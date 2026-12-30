import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { homePaths } from "../paths.js";
import { err, ok } from "../result.js";
import { resolveInside } from "../safe-path.js";
import { slugSchema } from "../schemas/shared.js";
const identifier = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const manifestSchema = z.strictObject({
    servers: z.record(identifier.refine((name) => name !== "cronhouse"), z.strictObject({
        entry: z.string().min(1).endsWith(".mjs"),
        runtime: z.enum(["codex", "claude", "both"]).default("both"),
        agent: slugSchema.optional(),
        tools: z.array(identifier).min(1),
        toolTimeoutSeconds: z.number().int().min(1).max(1800).optional(),
    })),
});
export async function loadProjectMcp(ctx, scope) {
    const workspace = homePaths(ctx.home).workspace;
    const root = path.join(workspace, "projects", scope.project);
    const file = path.join(root, "mcp.json");
    let text;
    try {
        const actual = await realpath(file);
        const expected = path.join(await realpath(workspace), "projects", scope.project, "mcp.json");
        if (path.relative(expected, actual)) {
            return err("invalid_path", `Project MCP configuration for ${scope.project} must be stored in its own project folder`);
        }
        text = await readFile(actual, "utf8");
    }
    catch (error) {
        if (error.code === "ENOENT")
            return ok([]);
        return err("io", `Cannot read project MCP configuration for ${scope.project}`);
    }
    let data;
    try {
        data = JSON.parse(text);
    }
    catch {
        return err("invalid_object", `Invalid JSON in project MCP configuration for ${scope.project}`);
    }
    const manifest = manifestSchema.safeParse(data);
    if (!manifest.success) {
        return err("invalid_object", `Invalid project MCP configuration for ${scope.project}: ${manifest.error.issues.map((issue) => issue.path.join(".")).join(", ")}`);
    }
    const servers = [];
    for (const [name, server] of Object.entries(manifest.data.servers)) {
        if (server.runtime !== "both" && server.runtime !== scope.runtime)
            continue;
        if (server.agent && server.agent !== scope.agent)
            continue;
        const entry = resolveInside(root, server.entry);
        if (!entry.ok)
            return err("invalid_path", `MCP entry for ${name} must stay inside project ${scope.project}`);
        try {
            const actual = await realpath(entry.data);
            const relative = path.relative(await realpath(root), actual);
            if (!resolveInside(root, relative).ok || !(await stat(actual)).isFile()) {
                return err("invalid_path", `MCP entry for ${name} must be a file inside project ${scope.project}`);
            }
            servers.push({ name, entry: actual, tools: server.tools, toolTimeoutSeconds: server.toolTimeoutSeconds });
        }
        catch {
            return err("io", `Cannot open MCP entry for ${name} in project ${scope.project}`);
        }
    }
    return ok(servers);
}
