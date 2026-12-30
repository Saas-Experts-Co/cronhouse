import { rm } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { listDirs } from "../fs-list.js";
import { newId } from "../ids.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../json-file.js";
import { projectDir, projectPath } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import { projectSchema, type Project } from "../schemas/project.js";
import { slugSchema } from "../schemas/shared.js";
import { nowIso } from "../time.js";

export async function listProjects(ctx: Ctx): Promise<Result<Project[]>> {
  const dirs = await listDirs(path.join(ctx.home, "projects"));
  const out: Project[] = [];
  for (const dir of dirs) {
    const rec = await readJsonFile(path.join(dir, "project.json"), projectSchema);
    if (rec.ok) out.push(rec.data);
  }
  out.sort((a, b) => a.sortOrder - b.sortOrder);
  return ok(out);
}

export async function getProject(ctx: Ctx, slugOrId: string): Promise<Result<Project>> {
  const all = await listProjects(ctx);
  if (!all.ok) return all;
  const found = all.data.find((p) => p.slug === slugOrId || p.id === slugOrId);
  if (!found) return err("not_found", `Project not found: ${slugOrId}`);
  return ok(found);
}

export async function createProject(
  ctx: Ctx,
  input: { name: string; slug: string; website?: string; description?: string },
): Promise<Result<Project>> {
  if (!slugSchema.safeParse(input.slug).success) return err("invalid_object", `Invalid slug: ${input.slug}`);
  const exists = await getProject(ctx, input.slug);
  if (exists.ok) return err("conflict", `Project exists: ${input.slug}`);
  const now = nowIso();
  const project: Project = {
    id: newId(),
    name: input.name,
    slug: input.slug,
    website: input.website ?? null,
    websiteRepositoryUrl: null,
    description: input.description ?? null,
    instructionsMarkdown: null,
    sitemapUrl: null,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
  };
  const dir = projectDir(ctx.home, project.slug);
  await ensureDir(path.join(dir, "assets"));
  await ensureDir(path.join(dir, "vault"));
  await ensureDir(path.join(dir, "tasks"));
  return persistProject(ctx, project);
}

async function persistProject(ctx: Ctx, project: Project): Promise<Result<Project>> {
  const parsed = projectSchema.safeParse(project);
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const file = projectPath(ctx.home, parsed.data.slug);
  const written = await writeJsonFile(file, parsed.data);
  if (!written.ok) return written;
  await ctx.index.upsert({
    id: parsed.data.id,
    type: "project",
    slug: parsed.data.slug,
    title: parsed.data.name,
    status: null,
    projectSlug: parsed.data.slug,
    channelSlug: null,
    assigneeKind: "none",
    assigneeSlug: null,
    path: file,
    updatedAt: parsed.data.updatedAt,
    isDeleted: false,
  });
  return ok(parsed.data);
}

export async function updateProject(
  ctx: Ctx,
  slugOrId: string,
  patch: Partial<
    Pick<
      Project,
      "name" | "website" | "websiteRepositoryUrl" | "description" | "instructionsMarkdown" | "sitemapUrl" | "sortOrder"
    >
  >,
): Promise<Result<Project>> {
  const current = await getProject(ctx, slugOrId);
  if (!current.ok) return current;
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  return persistProject(ctx, { ...current.data, ...clean, updatedAt: nowIso() });
}

export async function removeProject(ctx: Ctx, slugOrId: string, force = false): Promise<Result<{ id: string }>> {
  const current = await getProject(ctx, slugOrId);
  if (!current.ok) return current;
  if (current.data.slug === "default" && !force) {
    return err("forbidden", "Deleting the default project requires force");
  }
  const tasks = await ctx.index.list({ type: "task", projectSlug: current.data.slug, includeDeleted: false });
  if (tasks.length && !force) {
    return err("conflict", "Project still has tasks. Pass force to remove the folder.");
  }
  await rm(projectDir(ctx.home, current.data.slug), { recursive: true, force: true });
  await ctx.index.remove(current.data.id);
  return ok({ id: current.data.id });
}
