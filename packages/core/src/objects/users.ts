import { readdir } from "node:fs/promises";
import path from "node:path";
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
  input: { email: string; slug: string; name?: string; role?: Role; avatarUrl?: string },
): Promise<Result<User>> {
  const existing = await listUsers(ctx);
  if (!existing.ok) return existing;
  if (existing.data.some((u) => u.slug === input.slug)) return err("conflict", `Slug in use: ${input.slug}`);
  if (existing.data.some((u) => u.email === input.email)) return err("conflict", `Email in use: ${input.email}`);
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
  return ok(parsed.data);
}

export async function updateUser(
  ctx: Ctx,
  slugOrId: string,
  patch: Partial<Pick<User, "email" | "name" | "role" | "avatarUrl" | "disabled">>,
): Promise<Result<User>> {
  const current = await getUser(ctx, slugOrId);
  if (!current.ok) return current;
  const next: User = { ...current.data, ...patch, updatedAt: nowIso() };
  const parsed = userSchema.safeParse(next);
  if (!parsed.success) return err("invalid_object", parsed.error.message);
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
  const { rm } = await import("node:fs/promises");
  await rm(userPath(ctx.home, current.data.slug), { force: true });
  await ctx.index.remove(current.data.id);
  return ok({ id: current.data.id });
}
