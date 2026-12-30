import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { listDirs } from "../fs-list.js";
import { newId } from "../ids.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../json-file.js";
import { agentDir, agentPath } from "../paths.js";
import { defined, err, ok, type Result } from "../result.js";
import { agentSchema, type Agent } from "../schemas/agent.js";
import { slugSchema } from "../schemas/shared.js";
import { nowIso } from "../time.js";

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
  },
): Promise<Result<Agent>> {
  if (!slugSchema.safeParse(input.slug).success) return err("invalid_object", `Invalid slug: ${input.slug}`);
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
  const dir = agentDir(ctx.home, agent.slug);
  await ensureDir(path.join(dir, "scripts"));
  await ensureDir(path.join(dir, "files"));
  await ensureDir(path.join(dir, "workspace", ".agents", "skills"));
  await ensureDir(path.join(dir, "workspace", ".claude", "skills"));
  await writeFile(path.join(dir, "AGENTS.md"), agent.instructions ?? "", "utf8");
  await writeFile(path.join(dir, "SOUL.md"), agent.personality ?? "", "utf8");
  const house = path.join(ctx.home, "workspace");
  try {
    const houseAgents = await readFile(path.join(house, "AGENTS.md"), "utf8").catch(() => "");
    const combined = [houseAgents.trim(), agent.instructions?.trim()].filter(Boolean).join("\n\n");
    await writeFile(path.join(dir, "workspace", "AGENTS.md"), `${combined}\n`, "utf8");
    await writeFile(path.join(dir, "workspace", "CLAUDE.md"), `${combined}\n`, "utf8");
  } catch {
    /* house files optional on first agent */
  }
  const { writeNativeAgentDefs } = await import("../runtime/agent-defs.js");
  await writeNativeAgentDefs(path.join(dir, "workspace"), agent);
  const saved = await persistAgent(ctx, agent);
  if (!saved.ok) return saved;
  const { copyRuntime, listSkills } = await import("./skills.js");
  const skills = await listSkills(ctx);
  if (skills.ok) {
    for (const skill of skills.data.filter((s) => s.enabled && (!s.agentSlug || s.agentSlug === agent.slug))) {
      await copyRuntime(ctx, skill);
    }
  }
  return saved;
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
  if (patch.instructions !== undefined) {
    await writeFile(path.join(agentDir(ctx.home, next.slug), "AGENTS.md"), next.instructions ?? "", "utf8");
    const { writeNativeAgentDefs } = await import("../runtime/agent-defs.js");
    await writeNativeAgentDefs(path.join(agentDir(ctx.home, next.slug), "workspace"), next);
  }
  if (patch.personality !== undefined) {
    await writeFile(path.join(agentDir(ctx.home, next.slug), "SOUL.md"), next.personality ?? "", "utf8");
  }
  return persistAgent(ctx, next);
}

export async function retireAgent(ctx: Ctx, slugOrId: string): Promise<Result<Agent>> {
  const current = await getAgent(ctx, slugOrId);
  if (!current.ok) return current;
  return persistAgent(ctx, { ...current.data, status: "retired", updatedAt: nowIso() });
}

export async function removeAgent(ctx: Ctx, slugOrId: string, force = false): Promise<Result<{ id: string }>> {
  const current = await getAgent(ctx, slugOrId);
  if (!current.ok) return current;
  if (current.data.status !== "retired" && !force) {
    return err("conflict", "Retire the agent before deleting, or pass force");
  }
  await rm(agentDir(ctx.home, current.data.slug), { recursive: true, force: true });
  await ctx.index.remove(current.data.id);
  return ok({ id: current.data.id });
}
