import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { listDirs } from "../fs-list.js";
import { newId } from "../ids.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../json-file.js";
import { agentDir, agentPath, homePaths } from "../paths.js";
import { defined, err, ok, type Result } from "../result.js";
import { agentSchema, type Agent } from "../schemas/agent.js";
import { slugSchema } from "../schemas/shared.js";
import { nowIso } from "../time.js";
import { createNativeDefinitions, nativeRuntimes, retireOwnedDefinitions, updateOwnedDefinitions } from "../runtime/agent-defs.js";

export async function listAgents(
  ctx: Ctx,
  query: { runtime?: string; status?: string; project?: string } = {},
): Promise<Result<Agent[]>> {
  const dirs = await listDirs(path.join(ctx.home, "agents"));
  const out: Agent[] = [];
  for (const dir of dirs) {
    const rec = await readJsonFile(path.join(dir, "agent.json"), agentSchema);
    if (!rec.ok) continue;
    if (query.status && rec.data.status !== query.status) continue;
    if (query.runtime && rec.data.runtime !== "both" && rec.data.runtime !== query.runtime) continue;
    if (query.project && !rec.data.isGlobal && !rec.data.projectSlugs.includes(query.project)) continue;
    out.push(rec.data);
  }
  return ok(out);
}

export async function getAgent(ctx: Ctx, slugOrId: string): Promise<Result<Agent>> {
  const all = await listAgents(ctx);
  if (!all.ok) return all;
  const found = all.data.find((a) => a.slug === slugOrId || a.id === slugOrId);
  if (!found) return err("not_found", `Agent not found: ${slugOrId}`);
  return ok(found);
}

export async function createAgent(
  ctx: Ctx,
  input: {
    name: string;
    slug: string;
    runtime: Agent["runtime"];
    model?: string;
    description?: string;
    instructions?: string;
    personality?: string;
    global?: boolean;
    project?: string;
    codexDefinition?: string;
    claudeDefinition?: string;
  },
): Promise<Result<Agent>> {
  if (!slugSchema.safeParse(input.slug).success) return err("invalid_object", `Invalid slug: ${input.slug}`);
  if (input.project && !slugSchema.safeParse(input.project).success) return err("invalid_object", "Invalid project slug");
  if (input.global === false && !input.project) return err("invalid_object", "A project-scoped agent requires --project");
  if ((input.codexDefinition && input.runtime === "claude") || (input.claudeDefinition && input.runtime === "codex")) {
    return err("invalid_object", "The definition must match the agent runtime");
  }
  const exists = await getAgent(ctx, input.slug);
  if (exists.ok) return err("conflict", `Agent exists: ${input.slug}`);
  const all = await listAgents(ctx);
  if (all.ok) {
    const taken = all.data.some(
      (a) => a.status !== "retired" && a.name.toLowerCase() === input.name.toLowerCase(),
    );
    if (taken) return err("conflict", `Agent name in use: ${input.name}`);
  }
  const now = nowIso();
  const agent: Agent = {
    id: newId(),
    slug: input.slug,
    name: input.name,
    description: input.description ?? null,
    avatarUrl: null,
    instructions: input.instructions ?? null,
    personality: input.personality ?? null,
    runtime: input.runtime,
    model: input.model ?? null,
    isGlobal: input.global ?? true,
    projectSlugs: input.project && !input.global ? [input.project] : [],
    status: "active",
    lastSyncError: null,
    lastSyncedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  const validated = agentSchema.safeParse(agent);
  if (!validated.success) return err("invalid_object", validated.error.message);
  const workspace = homePaths(ctx.home).workspace;
  const native = await createNativeDefinitions(workspace, agent, { codex: input.codexDefinition, claude: input.claudeDefinition }, all.ok ? all.data : []);
  if (!native.ok) return native;
  agent.nativeDefinitions = native.data;
  const dir = agentDir(ctx.home, agent.slug);
  await ensureDir(path.join(dir, "scripts"));
  await ensureDir(path.join(dir, "files"));
  await writeFile(path.join(dir, "AGENTS.md"), agent.instructions ?? "", "utf8");
  await writeFile(path.join(dir, "SOUL.md"), agent.personality ?? "", "utf8");
  return saveAndPublish(ctx, agent);
}

async function saveAndPublish(ctx: Ctx, agent: Agent): Promise<Result<Agent>> {
  const saved = await persistAgent(ctx, agent);
  if (saved.ok) {
    const { publishProjectWorkspaces } = await import("../runtime/workspace.js");
    await publishProjectWorkspaces(ctx);
  }
  return saved;
}

export async function migrateNativeAgents(ctx: Ctx): Promise<void> {
  const listed = await listAgents(ctx, { status: "active" });
  if (!listed.ok) return;
  const workspace = homePaths(ctx.home).workspace;
  for (const agent of listed.data) {
    if (agent.nativeDefinitions || agent.lastSyncError) continue;
    const legacy = await readFile(path.join(agentDir(ctx.home, agent.slug), "workspace", "AGENTS.md"), "utf8").catch(() => "");
    const shared = await readFile(path.join(workspace, "AGENTS.md"), "utf8").catch(() => "");
    const preserved = legacy.trim().startsWith(shared.trim()) ? legacy.trim().slice(shared.trim().length).trim() : legacy.trim();
    const instructions = [...new Set([agent.instructions?.trim(), preserved].filter(Boolean))].join("\n\n") || null;
    const result = await createNativeDefinitions(workspace, { ...agent, instructions }, {}, listed.data.filter((other) => other.id !== agent.id));
    const next = result.ok
      ? { ...agent, instructions, nativeDefinitions: result.data, lastSyncedAt: nowIso() }
      : { ...agent, lastSyncError: result.error };
    const latest = await getAgent(ctx, agent.id);
    if (latest.ok && !latest.data.nativeDefinitions && latest.data.updatedAt === agent.updatedAt) await persistAgent(ctx, next);
  }
}

async function persistAgent(ctx: Ctx, agent: Agent): Promise<Result<Agent>> {
  const parsed = agentSchema.safeParse(agent);
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const file = agentPath(ctx.home, parsed.data.slug);
  const written = await writeJsonFile(file, parsed.data);
  if (!written.ok) return written;
  await ctx.index.upsert({
    id: parsed.data.id,
    type: "agent",
    slug: parsed.data.slug,
    title: parsed.data.name,
    status: parsed.data.status,
    projectSlug: parsed.data.isGlobal ? null : parsed.data.projectSlugs[0] ?? null,
    channelSlug: null,
    assigneeKind: "none",
    assigneeSlug: null,
    path: file,
    updatedAt: parsed.data.updatedAt,
    isDeleted: parsed.data.status === "retired",
  });
  return ok(parsed.data);
}

export async function updateAgent(
  ctx: Ctx,
  slugOrId: string,
  patch: Partial<Pick<Agent, "name" | "description" | "instructions" | "personality" | "model" | "runtime">>,
): Promise<Result<Agent>> {
  const current = await getAgent(ctx, slugOrId);
  if (!current.ok) return current;
  const next: Agent = { ...current.data, ...defined(patch), updatedAt: nowIso() };
  const valid = agentSchema.safeParse(next);
  if (!valid.success) return err("invalid_object", valid.error.message);
  if (patch.runtime && nativeRuntimes(patch.runtime).some((runtime) => next.nativeDefinitions && !next.nativeDefinitions[runtime])) {
    return err("invalid_object", "Register the native definition before changing the agent runtime");
  }
  await updateOwnedDefinitions(homePaths(ctx.home).workspace, current.data, next);
  if (patch.instructions !== undefined) {
    await writeFile(path.join(agentDir(ctx.home, next.slug), "AGENTS.md"), next.instructions ?? "", "utf8");
  }
  if (patch.personality !== undefined) {
    await writeFile(path.join(agentDir(ctx.home, next.slug), "SOUL.md"), next.personality ?? "", "utf8");
  }
  return saveAndPublish(ctx, next);
}

export async function retireAgent(ctx: Ctx, slugOrId: string): Promise<Result<Agent>> {
  const current = await getAgent(ctx, slugOrId);
  if (!current.ok) return current;
  await retireOwnedDefinitions(homePaths(ctx.home).workspace, current.data);
  return saveAndPublish(ctx, { ...current.data, status: "retired", updatedAt: nowIso() });
}

export async function removeAgent(ctx: Ctx, slugOrId: string, force = false): Promise<Result<{ id: string }>> {
  const current = await getAgent(ctx, slugOrId);
  if (!current.ok) return current;
  if (current.data.status !== "retired" && !force) {
    return err("conflict", "Retire the agent before deleting, or pass force");
  }
  await retireOwnedDefinitions(homePaths(ctx.home).workspace, current.data);
  await rm(agentDir(ctx.home, current.data.slug), { recursive: true, force: true });
  await ctx.index.remove(current.data.id);
  const { publishProjectWorkspaces } = await import("../runtime/workspace.js");
  await publishProjectWorkspaces(ctx);
  return ok({ id: current.data.id });
}
