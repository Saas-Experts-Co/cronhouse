import path from "node:path";
import { rm } from "node:fs/promises";
import type { Ctx } from "../context.js";
import { listJsonFiles } from "../fs-list.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { err, ok, type Result } from "../result.js";
import { notificationSchema, type Notification } from "../schemas/notification.js";
import { nowIso } from "../time.js";

export async function listNotifications(
  ctx: Ctx,
  query: { unread?: boolean; kind?: Notification["kind"]; user?: string } = {},
): Promise<Result<Array<Notification & { seen: boolean }>>> {
  const files = await listJsonFiles(path.join(ctx.home, "notifications"));
  const out: Array<Notification & { seen: boolean }> = [];
  for (const f of files) {
    const rec = await readJsonFile(f, notificationSchema);
    if (!rec.ok) continue;
    const row = await ctx.index.get(rec.data.id);
    const seen = row?.status === "read";
    if (query.unread && seen) continue;
    if (query.kind && rec.data.kind !== query.kind) continue;
    if (query.user && rec.data.assignedToUserSlug !== query.user) continue;
    out.push({ ...rec.data, seen });
  }
  out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return ok(out);
}

export async function getNotification(
  ctx: Ctx,
  id: string,
): Promise<Result<Notification & { seen: boolean }>> {
  const row = await ctx.index.get(id);
  if (!row || row.type !== "notification") return err("not_found", `Notification not found: ${id}`);
  const rec = await readJsonFile(row.path, notificationSchema);
  if (!rec.ok) return rec;
  return ok({ ...rec.data, seen: row.status === "read" });
}

export async function markNotificationSeen(ctx: Ctx, id: string): Promise<Result<Notification & { seen: boolean }>> {
  const current = await getNotification(ctx, id);
  if (!current.ok) return current;
  const row = await ctx.index.get(id);
  if (row) await ctx.index.upsert({ ...row, status: "read", updatedAt: nowIso() });
  return ok({ ...current.data, seen: true });
}

export async function markAllNotificationsSeen(
  ctx: Ctx,
  user?: string,
): Promise<Result<{ count: number }>> {
  const listed = await listNotifications(ctx, { unread: true, user });
  if (!listed.ok) return listed;
  for (const n of listed.data) {
    await markNotificationSeen(ctx, n.id);
  }
  return ok({ count: listed.data.length });
}

export async function removeNotification(ctx: Ctx, id: string): Promise<Result<{ id: string }>> {
  const row = await ctx.index.get(id);
  if (!row || row.type !== "notification") return err("not_found", `Notification not found: ${id}`);
  await rm(row.path, { force: true });
  await ctx.index.remove(id);
  return ok({ id });
}
