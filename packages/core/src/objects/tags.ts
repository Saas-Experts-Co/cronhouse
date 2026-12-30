import path from "node:path";
import type { Ctx } from "../context.js";
import { listJsonFiles } from "../fs-list.js";
import { newId } from "../ids.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { tagPath } from "../paths.js";
import { defined, err, ok, type Result } from "../result.js";
import { tagSchema, type Tag } from "../schemas/tag.js";
import { nowIso } from "../time.js";

export async function listTags(ctx: Ctx): Promise<Result<Tag[]>> {
  const files = await listJsonFiles(path.join(ctx.home, "tags"));
  const out: Tag[] = [];
  for (const f of files) {
    const rec = await readJsonFile(f, tagSchema);
    if (rec.ok) out.push(rec.data);
  }
  out.sort((a, b) => a.sortOrder - b.sortOrder);
  return ok(out);
}

export async function getTag(ctx: Ctx, slugOrId: string): Promise<Result<Tag>> {
  const all = await listTags(ctx);
  if (!all.ok) return all;
  const found = all.data.find((t) => t.slug === slugOrId || t.id === slugOrId);
  if (!found) return err("not_found", `Tag not found: ${slugOrId}`);
  return ok(found);
}

export async function createTag(
  ctx: Ctx,
  input: { slug: string; label: string; sortOrder?: number },
): Promise<Result<Tag>> {
  const exists = await getTag(ctx, input.slug);
  if (exists.ok) return err("conflict", `Tag exists: ${input.slug}`);
  const now = nowIso();
  const tag: Tag = {
    id: newId(),
    slug: input.slug,
    label: input.label,
    sortOrder: input.sortOrder ?? 0,
    createdAt: now,
    updatedAt: now,
  };
  return persistTag(ctx, tag);
}

async function persistTag(ctx: Ctx, tag: Tag): Promise<Result<Tag>> {
  const parsed = tagSchema.safeParse(tag);
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const written = await writeJsonFile(tagPath(ctx.home, parsed.data.slug), parsed.data);
  if (!written.ok) return written;
  await ctx.index.upsert({
    id: parsed.data.id,
    type: "tag",
    slug: parsed.data.slug,
    title: parsed.data.label,
    status: null,
    projectSlug: null,
    channelSlug: null,
    assigneeKind: "none",
    assigneeSlug: null,
    path: tagPath(ctx.home, parsed.data.slug),
    updatedAt: parsed.data.updatedAt,
    isDeleted: false,
  });
  return ok(parsed.data);
}

export async function updateTag(
  ctx: Ctx,
  slugOrId: string,
  patch: Partial<Pick<Tag, "label" | "sortOrder">>,
): Promise<Result<Tag>> {
  const current = await getTag(ctx, slugOrId);
  if (!current.ok) return current;
  return persistTag(ctx, { ...current.data, ...defined(patch), updatedAt: nowIso() });
}

export async function reorderTags(ctx: Ctx, slugs: string[]): Promise<Result<Tag[]>> {
  const all = await listTags(ctx);
  if (!all.ok) return all;
  const bySlug = new Map(all.data.map((t) => [t.slug, t]));
  let order = 0;
  for (const slug of slugs) {
    const tag = bySlug.get(slug);
    if (!tag) return err("not_found", `Tag not found: ${slug}`);
    await persistTag(ctx, { ...tag, sortOrder: order, updatedAt: nowIso() });
    order += 1;
  }
  return listTags(ctx);
}

export async function removeTag(ctx: Ctx, slugOrId: string): Promise<Result<{ id: string }>> {
  const current = await getTag(ctx, slugOrId);
  if (!current.ok) return current;
  const { rm } = await import("node:fs/promises");
  const tasks = await ctx.index.list({ type: "task", tagSlug: current.data.slug, includeDeleted: true });
  for (const row of tasks) {
    const rec = await readJsonFile(row.path, (await import("../schemas/task.js")).taskSchema);
    if (rec.ok) {
      rec.data.tagSlugs = rec.data.tagSlugs.filter((s) => s !== current.data.slug);
      rec.data.updatedAt = nowIso();
      await writeJsonFile(row.path, rec.data);
      await ctx.index.replaceTags(rec.data.id, rec.data.tagSlugs);
    }
  }
  await rm(tagPath(ctx.home, current.data.slug), { force: true });
  await ctx.index.remove(current.data.id);
  return ok({ id: current.data.id });
}
