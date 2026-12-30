import { readdir } from "node:fs/promises";
import path from "node:path";
import { hashPassword } from "@better-auth/utils/password";
import type { Ctx } from "../context.js";
import { newId } from "../ids.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { userPath } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import { userSchema, type User, type userRoleSchema } from "../schemas/user.js";
import { nowIso } from "../time.js";
import type { z } from "zod";

type Role = z.infer<typeof userRoleSchema>;

export async function listUsers(
  ctx: Ctx,
  query: { role?: Role; disabled?: boolean } = {},
): Promise<Result<User[]>> {
  const dir = path.join(ctx.home, "users");
  let names: string[] = [];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json"));
  } catch {
    return ok([]);
  }
  const out: User[] = [];
  for (const name of names) {
    const rec = await readJsonFile(path.join(dir, name), userSchema);
    if (rec.ok) {
      if (query.role && rec.data.role !== query.role) continue;
      if (query.disabled !== undefined && rec.data.disabled !== query.disabled) continue;
      out.push(rec.data);
    }
  }
  return ok(out);
}

export async function getUser(ctx: Ctx, slugOrId: string): Promise<Result<User>> {
  const listed = await listUsers(ctx);
  if (!listed.ok) return listed;
  const found = listed.data.find((u) => u.slug === slugOrId || u.id === slugOrId);
  if (!found) return err("not_found", `User not found: ${slugOrId}`);
  return ok(found);
}

export async function createUser(
  ctx: Ctx,
  input: { email: string; slug: string; name?: string; role?: Role; avatarUrl?: string; password?: string },
): Promise<Result<User>> {
  const existing = await listUsers(ctx);
  if (!existing.ok) return existing;
  if (existing.data.some((u) => u.slug === input.slug)) return err("conflict", `Slug in use: ${input.slug}`);
  if (await emailInUse(ctx, existing.data, input.email)) return err("conflict", `Email in use: ${input.email}`);
  const badPassword = input.password === undefined ? null : passwordProblem(input.password);
  if (badPassword) return err("invalid_object", badPassword);
  const now = nowIso();
  const user: User = {
    id: newId(),
    slug: input.slug,
    email: input.email,
    name: input.name ?? null,
    avatarUrl: input.avatarUrl ?? null,
    role: input.role ?? "viewer",
    disabled: false,
    createdAt: now,
    updatedAt: now,
  };
  const parsed = userSchema.safeParse(user);
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const written = await writeJsonFile(userPath(ctx.home, user.slug), parsed.data);
  if (!written.ok) return written;
  await ctx.index.upsert({
    id: user.id,
    type: "user",
    slug: user.slug,
    title: user.name ?? user.slug,
    status: user.disabled ? "disabled" : "active",
    projectSlug: null,
    channelSlug: null,
    assigneeKind: "none",
    assigneeSlug: null,
    path: userPath(ctx.home, user.slug),
    updatedAt: now,
    isDeleted: false,
  });
  await ctx.index.auth.save(parsed.data);
  if (input.password !== undefined) {
    await ctx.index.auth.setPassword(parsed.data.id, await hashPassword(input.password));
  }
  return ok(parsed.data);
}

function passwordProblem(password: string): string | null {
  if (password.length < 8) return "Password must be at least 8 characters";
  if (password.length > 128) return "Password must be at most 128 characters";
  return null;
}

async function emailInUse(ctx: Ctx, users: User[], email: string, exceptId?: string): Promise<boolean> {
  const wanted = email.trim().toLowerCase();
  if (users.some((u) => u.id !== exceptId && u.email.toLowerCase() === wanted)) return true;
  const row = await ctx.index.auth.findByEmail(wanted);
  return Boolean(row && row.id !== exceptId);
}

/** Sets or replaces a password and signs the person out everywhere. The hash is stored only in the database. */
export async function setUserPassword(
  ctx: Ctx,
  slugOrId: string,
  password: string,
): Promise<Result<{ id: string; slug: string }>> {
  const current = await getUser(ctx, slugOrId);
  if (!current.ok) return current;
  const problem = passwordProblem(password);
  if (problem) return err("invalid_object", problem);
  // People created before sign-in existed have no row yet.
  await ctx.index.auth.save(current.data);
  await ctx.index.auth.setPassword(current.data.id, await hashPassword(password));
  await ctx.index.auth.endSessions(current.data.id);
  return ok({ id: current.data.id, slug: current.data.slug });
}

export async function updateUser(
  ctx: Ctx,
  slugOrId: string,
  patch: Partial<Pick<User, "email" | "name" | "role" | "avatarUrl" | "disabled">>,
): Promise<Result<User>> {
  const current = await getUser(ctx, slugOrId);
  if (!current.ok) return current;
  const next: User = {
    ...current.data,
    email: patch.email ?? current.data.email,
    name: patch.name !== undefined ? patch.name : current.data.name,
    role: patch.role ?? current.data.role,
    avatarUrl: patch.avatarUrl !== undefined ? patch.avatarUrl : current.data.avatarUrl,
    disabled: patch.disabled ?? current.data.disabled,
    updatedAt: nowIso(),
  };
  const parsed = userSchema.safeParse(next);
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  if (parsed.data.email !== current.data.email) {
    const everyone = await listUsers(ctx);
    if (!everyone.ok) return everyone;
    if (await emailInUse(ctx, everyone.data, parsed.data.email, current.data.id)) {
      return err("conflict", `Email in use: ${parsed.data.email}`);
    }
  }
  const owners = (await listUsers(ctx, { role: "owner" })).ok
    ? ((await listUsers(ctx, { role: "owner" })) as { ok: true; data: User[] }).data
    : [];
  if (
    current.data.role === "owner" &&
    (patch.role && patch.role !== "owner" || patch.disabled === true) &&
    owners.filter((u) => !u.disabled).length <= 1
  ) {
    return err("forbidden", "Cannot demote or disable the only owner");
  }
  const written = await writeJsonFile(userPath(ctx.home, parsed.data.slug), parsed.data);
  if (!written.ok) return written;
  await ctx.index.upsert({
    id: parsed.data.id,
    type: "user",
    slug: parsed.data.slug,
    title: parsed.data.name ?? parsed.data.slug,
    status: parsed.data.disabled ? "disabled" : "active",
    projectSlug: null,
    channelSlug: null,
    assigneeKind: "none",
    assigneeSlug: null,
    path: userPath(ctx.home, parsed.data.slug),
    updatedAt: parsed.data.updatedAt,
    isDeleted: false,
  });
  await ctx.index.auth.save(parsed.data);
  if (parsed.data.disabled) await ctx.index.auth.endSessions(parsed.data.id);
  return ok(parsed.data);
}

export async function removeUser(ctx: Ctx, slugOrId: string, force = false): Promise<Result<{ id: string }>> {
  const current = await getUser(ctx, slugOrId);
  if (!current.ok) return current;
  const owners = await listUsers(ctx, { role: "owner" });
  if (
    owners.ok &&
    current.data.role === "owner" &&
    owners.data.filter((u) => !u.disabled && u.id !== current.data.id).length === 0
  ) {
    return err("forbidden", "Cannot delete the only owner");
  }
  const assigned = await ctx.index.list({ type: "task", assignee: `user:${current.data.slug}` });
  const open = assigned.filter((t) => t.status !== "done" && !t.isDeleted);
  if (open.length && !force) {
    return err("conflict", "User is assigned to open tasks. Pass force to clear assignees.");
  }
  const { dropUserGrants } = await import("./access.js");
  const dropped = await dropUserGrants(ctx, current.data.slug);
  if (!dropped.ok) return dropped;
  await ctx.index.auth.remove(current.data.id);
  const { rm } = await import("node:fs/promises");
  await rm(userPath(ctx.home, current.data.slug), { force: true });
  await ctx.index.remove(current.data.id);
  return ok({ id: current.data.id });
}
