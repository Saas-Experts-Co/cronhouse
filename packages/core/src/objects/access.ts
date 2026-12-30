import type { Ctx } from "../context.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { projectAccessPath } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import { projectAccessSchema, type ProjectAccess, type ProjectRole } from "../schemas/access.js";
import { getProject, listProjects } from "./projects.js";
import { getUser } from "./users.js";

export type ProjectAccessView = { project: string; users: ProjectAccess["users"] };

/** A missing file means no grants. An unreadable file is an error, so callers deny instead of guessing. */
async function readAccess(ctx: Ctx, projectSlug: string): Promise<Result<ProjectAccess>> {
  const rec = await readJsonFile(projectAccessPath(ctx.home, projectSlug), projectAccessSchema);
  if (!rec.ok && rec.code === "not_found") return ok({ users: [] });
  return rec;
}

export async function getProjectAccess(ctx: Ctx, slugOrId: string): Promise<Result<ProjectAccessView>> {
  const project = await getProject(ctx, slugOrId);
  if (!project.ok) return project;
  const access = await readAccess(ctx, project.data.slug);
  if (!access.ok) return access;
  return ok({ project: project.data.slug, users: access.data.users });
}

export async function grantProjectAccess(
  ctx: Ctx,
  slugOrId: string,
  input: { slug: string; role?: ProjectRole },
): Promise<Result<ProjectAccessView>> {
  const project = await getProject(ctx, slugOrId);
  if (!project.ok) return project;
  const user = await getUser(ctx, input.slug);
  if (!user.ok) return user;
  const access = await readAccess(ctx, project.data.slug);
  if (!access.ok) return access;
  const users = access.data.users.filter((u) => u.slug !== user.data.slug);
  users.push({ slug: user.data.slug, role: input.role ?? "member" });
  users.sort((a, b) => a.slug.localeCompare(b.slug));
  const parsed = projectAccessSchema.safeParse({ users });
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const written = await writeJsonFile(projectAccessPath(ctx.home, project.data.slug), parsed.data);
  if (!written.ok) return written;
  return ok({ project: project.data.slug, users: parsed.data.users });
}

export async function revokeProjectAccess(
  ctx: Ctx,
  slugOrId: string,
  userSlug: string,
): Promise<Result<ProjectAccessView>> {
  const project = await getProject(ctx, slugOrId);
  if (!project.ok) return project;
  const access = await readAccess(ctx, project.data.slug);
  if (!access.ok) return access;
  const users = access.data.users.filter((u) => u.slug !== userSlug);
  if (users.length === access.data.users.length) {
    return err("not_found", `No grant for ${userSlug} on ${project.data.slug}`);
  }
  const written = await writeJsonFile(projectAccessPath(ctx.home, project.data.slug), { users });
  if (!written.ok) return written;
  return ok({ project: project.data.slug, users });
}

/** Deleting a user drops their grants, so a later user with the same slug starts with none. */
export async function dropUserGrants(ctx: Ctx, userSlug: string): Promise<Result<void>> {
  const projects = await listProjects(ctx);
  if (!projects.ok) return projects;
  for (const project of projects.data) {
    const access = await readAccess(ctx, project.slug);
    if (!access.ok) return access;
    const users = access.data.users.filter((u) => u.slug !== userSlug);
    if (users.length === access.data.users.length) continue;
    const written = await writeJsonFile(projectAccessPath(ctx.home, project.slug), { users });
    if (!written.ok) return written;
  }
  return ok(undefined);
}

/** Project admins can always change their project. Members can when their installation role is operator. */
export async function canWriteProject(ctx: Ctx, projectSlug: string): Promise<boolean> {
  const role = await effectiveProjectRole(ctx, projectSlug);
  return role === "admin" || (role === "member" && ctx.actor?.role === "operator");
}

/** No actor means the local CLI or the scheduler, which have full access to the home. */
export async function effectiveProjectRole(ctx: Ctx, projectSlug: string): Promise<ProjectRole | null> {
  if (!ctx.actor || ctx.actor.role === "owner") return "admin";
  const access = await readAccess(ctx, projectSlug);
  if (!access.ok) return null;
  return access.data.users.find((u) => u.slug === ctx.actor?.slug)?.role ?? null;
}
