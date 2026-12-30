import { randomUUID } from "node:crypto";
import { access, cp, lstat, readlink, readdir, readFile, rename, rm, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { listDirs } from "../fs-list.js";
import { newId } from "../ids.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../json-file.js";
import { homePaths, skillDir, skillPath } from "../paths.js";
import { defined, err, ok, type Result } from "../result.js";
import { skillSchema, type Skill } from "../schemas/skill.js";
import { slugSchema } from "../schemas/shared.js";
import { nowIso } from "../time.js";
import type { RuntimeKind } from "../adapters/types.js";

export async function listSkills(
  ctx: Ctx,
  query: { enabled?: boolean; agent?: string; runtime?: string } = {},
): Promise<Result<Skill[]>> {
  const dirs = await listDirs(path.join(ctx.home, "skills"));
  const out: Skill[] = [];
  for (const dir of dirs) {
    const rec = await readJsonFile(path.join(dir, "skill.json"), skillSchema);
    if (!rec.ok) continue;
    if (query.enabled !== undefined && rec.data.enabled !== query.enabled) continue;
    if (query.agent && rec.data.agentSlug && rec.data.agentSlug !== query.agent) continue;
    if (query.runtime && !rec.data.runtimes.includes(query.runtime as "codex" | "claude")) continue;
    out.push(rec.data);
  }
  return ok(out);
}

export async function getSkill(ctx: Ctx, slugOrId: string): Promise<Result<Skill>> {
  const all = await listSkills(ctx);
  if (!all.ok) return all;
  const found = all.data.find((s) => s.slug === slugOrId || s.id === slugOrId);
  if (!found) return err("not_found", `Skill not found: ${slugOrId}`);
  return ok(found);
}

export function nativeSkillPath(work: string, runtime: RuntimeKind, slug: string): string {
  return path.join(work, runtime === "codex" ? ".agents" : ".claude", "skills", slug);
}

export async function publishWorkspaceSkill(ctx: Ctx, skill: Skill, workspace?: string): Promise<void> {
  if (!workspace) {
    const root = homePaths(ctx.home).workspace;
    const projects = await listDirs(path.join(root, "projects"));
    await publishWorkspaceSkill(ctx, skill, root);
    for (const project of projects) await publishWorkspaceSkill(ctx, skill, project);
    return;
  }
  const src = path.resolve(skillDir(ctx.home, skill.slug));
  for (const runtime of ["codex", "claude"] as const) {
    const dest = nativeSkillPath(workspace, runtime, skill.slug);
    const link = await readlink(dest).catch(() => null);
    const owned = link !== null && path.resolve(path.dirname(dest), link.replace(/^\\\\\?\\/, "")) === src;
    if (!link && skill.category === "house" && workspace === homePaths(ctx.home).workspace) {
      const entries = (await lstat(dest).catch(() => null))?.isDirectory() ? await readdir(dest).catch(() => []) : [];
      if (entries.length === 1 && entries[0] === "SKILL.md") {
        const previous = await readFile(path.join(dest, "SKILL.md"), "utf8").catch(() => null);
        const canonical = await readFile(path.join(src, "SKILL.md"), "utf8").catch(() => null);
        if (previous !== null && previous === canonical) {
          const history = path.join(workspace, ".cronhouse-legacy-skills");
          await ensureDir(history);
          await rename(dest, path.join(history, `${runtime}-${skill.slug}-${randomUUID()}`)).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") throw error;
          });
        }
      }
    }
    if (!skill.enabled || skill.agentSlug || skill.channelSlug || !skill.runtimes.includes(runtime)) {
      if (owned) await unlink(dest).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
      continue;
    }
    if (owned) continue;
    await ensureDir(path.dirname(dest));
    await symlink(src, dest, "junction").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  }
}

export async function createSkill(
  ctx: Ctx,
  input: {
    slug: string;
    name: string;
    dir: string;
    runtimes?: Array<"codex" | "claude">;
    agent?: string;
    channel?: string;
  },
): Promise<Result<Skill>> {
  if (!slugSchema.safeParse(input.slug).success) return err("invalid_object", `Invalid slug: ${input.slug}`);
  const exists = await getSkill(ctx, input.slug);
  if (exists.ok) return err("conflict", `Skill exists: ${input.slug}`);
  const dest = skillDir(ctx.home, input.slug);
  const rootFiles = await readdir(input.dir).catch(() => null);
  if (!rootFiles) return err("invalid_object", `Not a folder: ${input.dir}`);
  if (!rootFiles.includes("SKILL.md")) return err("invalid_object", "Skill package must include SKILL.md");
  const blocked = rootFiles.filter((n) => /\.(js|mjs|cjs|ts|sh|ps1)$/i.test(n));
  if (blocked.length) {
    return err("invalid_object", `Skill code must live under scripts/: ${blocked.join(", ")}`);
  }
  await cp(input.dir, dest, { recursive: true });
  const now = nowIso();
  const skill: Skill = {
    id: newId(),
    slug: input.slug,
    name: input.name,
    description: null,
    version: "1.0.0",
    runtimes: input.runtimes?.length ? input.runtimes : ["codex"],
    channelSlug: input.channel ?? null,
    category: null,
    enabled: true,
    agentSlug: input.agent ?? null,
    config: {},
    schedule: {},
    install: { source: "local", url: null, installedAt: now },
    createdAt: now,
    updatedAt: now,
  };
  const written = await writeJsonFile(skillPath(ctx.home, skill.slug), skill);
  if (!written.ok) return written;
  await publishWorkspaceSkill(ctx, skill);
  await ctx.index.upsert({
    id: skill.id,
    type: "skill",
    slug: skill.slug,
    title: skill.name,
    status: skill.enabled ? "enabled" : "disabled",
    projectSlug: null,
    channelSlug: skill.channelSlug,
    assigneeKind: "none",
    assigneeSlug: skill.agentSlug,
    path: skillPath(ctx.home, skill.slug),
    updatedAt: now,
    isDeleted: false,
  });
  return ok(skill);
}

export async function inspectSkill(
  ctx: Ctx,
  slugOrId: string,
): Promise<Result<{ skill: Skill; skillMd: string; files: string[] }>> {
  const current = await getSkill(ctx, slugOrId);
  if (!current.ok) return current;
  const dir = skillDir(ctx.home, current.data.slug);
  let skillMd = "";
  try {
    skillMd = await readFile(path.join(dir, "SKILL.md"), "utf8");
  } catch {
    skillMd = "";
  }
  const files: string[] = [];
  async function walk(rel: string): Promise<void> {
    const entries = await readdir(path.join(dir, rel), { withFileTypes: true });
    for (const e of entries) {
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(next);
      else files.push(next);
    }
  }
  await walk("");
  return ok({ skill: current.data, skillMd, files });
}

export async function updateSkill(
  ctx: Ctx,
  slugOrId: string,
  patch: Partial<Pick<Skill, "name" | "description" | "enabled" | "agentSlug" | "config">>,
): Promise<Result<Skill>> {
  const current = await getSkill(ctx, slugOrId);
  if (!current.ok) return current;
  const parsed = skillSchema.safeParse({ ...current.data, ...defined(patch), updatedAt: nowIso() });
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const next = parsed.data;
  const written = await writeJsonFile(skillPath(ctx.home, next.slug), next);
  if (!written.ok) return written;
  await publishWorkspaceSkill(ctx, next);
  return ok(next);
}

export async function installSkill(
  ctx: Ctx,
  input: { url: string; runtimes?: Array<"codex" | "claude"> },
): Promise<Result<Skill>> {
  try {
    await access(input.url);
  } catch {
    return err("unavailable", "Skill install from a remote URL is not implemented; pass a local directory");
  }
  const slug = path.basename(input.url).replace(/[^a-z0-9_]+/g, "_").replace(/^[^a-z]+/, "s_") || "skill";
  return createSkill(ctx, { slug, name: slug, dir: input.url, runtimes: input.runtimes });
}

export async function setSkillEnabled(ctx: Ctx, slugOrId: string, enabled: boolean): Promise<Result<Skill>> {
  const current = await getSkill(ctx, slugOrId);
  if (!current.ok) return current;
  const next = { ...current.data, enabled, updatedAt: nowIso() };
  const written = await writeJsonFile(skillPath(ctx.home, next.slug), next);
  if (!written.ok) return written;
  await publishWorkspaceSkill(ctx, next);
  return ok(next);
}

export async function removeSkill(ctx: Ctx, slugOrId: string): Promise<Result<{ id: string }>> {
  const current = await getSkill(ctx, slugOrId);
  if (!current.ok) return current;
  const disabled = { ...current.data, enabled: false };
  await publishWorkspaceSkill(ctx, disabled);
  await rm(skillDir(ctx.home, current.data.slug), { recursive: true, force: true });
  await ctx.index.remove(current.data.id);
  return ok({ id: current.data.id });
}
