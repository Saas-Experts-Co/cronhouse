import path from "node:path";
import { listJsonFiles } from "../fs-list.js";
import { newId } from "../ids.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { channelPath } from "../paths.js";
import { defined, err, ok } from "../result.js";
import { channelSchema, } from "../schemas/channel.js";
import { nowIso } from "../time.js";
import { taskStatusSchema } from "../schemas/shared.js";
const DEFAULT_NOTICES = {
    proposalApproval: { mode: "everyone", userIds: [] },
    outcomeReport: { mode: "everyone", userIds: [] },
    runSucceeded: { mode: "everyone", userIds: [] },
    runFailed: { mode: "everyone", userIds: [] },
    needsIntervention: { mode: "everyone", userIds: [] },
};
export function validateStages(stages) {
    if (stages.length === 0)
        return ok(undefined);
    const ids = new Set();
    for (const s of stages) {
        if (ids.has(s.id))
            return err("invalid_object", `Duplicate stage id ${s.id}`);
        ids.add(s.id);
    }
    const mapped = new Set(stages.map((s) => s.mappedStatus ?? "todo"));
    for (const status of taskStatusSchema.options) {
        if (!mapped.has(status))
            return err("invalid_object", `No stage maps to ${status}`);
    }
    const doneCount = stages.filter((s) => s.mappedStatus === "done").length;
    if (doneCount !== 1)
        return err("invalid_object", "Exactly one stage must map to done");
    return ok(undefined);
}
export function mappedStatus(stage) {
    return stage.mappedStatus ?? "todo";
}
export async function listChannels(ctx) {
    const files = await listJsonFiles(path.join(ctx.home, "channels"));
    const out = [];
    for (const f of files) {
        const rec = await readJsonFile(f, channelSchema);
        if (rec.ok)
            out.push(rec.data);
    }
    out.sort((a, b) => a.sortOrder - b.sortOrder);
    return ok(out);
}
export async function getChannel(ctx, slugOrId) {
    const all = await listChannels(ctx);
    if (!all.ok)
        return all;
    const found = all.data.find((c) => c.slug === slugOrId || c.id === slugOrId);
    if (!found)
        return err("not_found", `Channel not found: ${slugOrId}`);
    return ok(found);
}
export async function createChannel(ctx, input) {
    const exists = await getChannel(ctx, input.slug);
    if (exists.ok)
        return err("conflict", `Channel exists: ${input.slug}`);
    const now = nowIso();
    const channel = {
        id: newId(),
        slug: input.slug,
        label: input.label,
        sortOrder: input.sortOrder ?? 0,
        colorHex: input.colorHex ?? "#3B82F6",
        avatarUrl: null,
        taskStages: [],
        notices: DEFAULT_NOTICES,
        createdAt: now,
        updatedAt: now,
    };
    return persistChannel(ctx, channel);
}
async function persistChannel(ctx, channel) {
    const parsed = channelSchema.safeParse(channel);
    if (!parsed.success)
        return err("invalid_object", parsed.error.message);
    const written = await writeJsonFile(channelPath(ctx.home, parsed.data.slug), parsed.data);
    if (!written.ok)
        return written;
    await ctx.index.upsert({
        id: parsed.data.id,
        type: "channel",
        slug: parsed.data.slug,
        title: parsed.data.label,
        status: null,
        projectSlug: null,
        channelSlug: parsed.data.slug,
        assigneeKind: "none",
        assigneeSlug: null,
        path: channelPath(ctx.home, parsed.data.slug),
        updatedAt: parsed.data.updatedAt,
        isDeleted: false,
    });
    return ok(parsed.data);
}
export async function updateChannel(ctx, slugOrId, patch) {
    const current = await getChannel(ctx, slugOrId);
    if (!current.ok)
        return current;
    return persistChannel(ctx, { ...current.data, ...defined(patch), updatedAt: nowIso() });
}
export async function setChannelStages(ctx, slugOrId, stages) {
    const valid = validateStages(stages);
    if (!valid.ok)
        return valid;
    const current = await getChannel(ctx, slugOrId);
    if (!current.ok)
        return current;
    return persistChannel(ctx, { ...current.data, taskStages: stages, updatedAt: nowIso() });
}
export async function setChannelNotices(ctx, slugOrId, notices) {
    const current = await getChannel(ctx, slugOrId);
    if (!current.ok)
        return current;
    return persistChannel(ctx, { ...current.data, notices, updatedAt: nowIso() });
}
export async function reorderChannels(ctx, slugs) {
    const all = await listChannels(ctx);
    if (!all.ok)
        return all;
    const bySlug = new Map(all.data.map((c) => [c.slug, c]));
    let order = 0;
    for (const slug of slugs) {
        const ch = bySlug.get(slug);
        if (!ch)
            return err("not_found", `Channel not found: ${slug}`);
        await persistChannel(ctx, { ...ch, sortOrder: order, updatedAt: nowIso() });
        order += 1;
    }
    return listChannels(ctx);
}
export async function removeChannel(ctx, slugOrId) {
    const current = await getChannel(ctx, slugOrId);
    if (!current.ok)
        return current;
    const { rm } = await import("node:fs/promises");
    const tasks = await ctx.index.list({ type: "task", channelSlug: current.data.slug, includeDeleted: true });
    for (const row of tasks) {
        const rec = await readJsonFile(row.path, (await import("../schemas/task.js")).taskSchema);
        if (rec.ok) {
            rec.data.channelSlug = null;
            rec.data.updatedAt = nowIso();
            await writeJsonFile(row.path, rec.data);
            await ctx.index.upsert({ ...row, channelSlug: null, updatedAt: rec.data.updatedAt });
        }
    }
    await rm(channelPath(ctx.home, current.data.slug), { force: true });
    await ctx.index.remove(current.data.id);
    return ok({ id: current.data.id });
}
