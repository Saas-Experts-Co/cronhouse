import { rm } from "node:fs/promises";
import path from "node:path";
import { newId } from "../ids.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../json-file.js";
import { taskDir, taskPath } from "../paths.js";
import { err, ok } from "../result.js";
import { taskSchema } from "../schemas/task.js";
import { nextFireAt } from "../schedule/next-fire.js";
import { nowIso } from "../time.js";
import { getProject } from "./projects.js";
function overlay(base, flags) {
    const out = { ...base };
    if (flags.title)
        out.title = flags.title;
    if (flags.project)
        out.projectSlug = flags.project;
    if (flags.channel)
        out.channelSlug = flags.channel;
    if (flags.assignUser) {
        out.assignedToUserSlug = flags.assignUser;
        out.assignedAgentSlug = null;
    }
    if (flags.assignAgent) {
        out.assignedAgentSlug = flags.assignAgent;
        out.assignedToUserSlug = null;
    }
    if (flags.due)
        out.dueDate = flags.due;
    if (flags.cron)
        out.cronExpression = flags.cron;
    if (flags.tz)
        out.timezone = flags.tz;
    return out;
}
function normalizeSubtasks(items) {
    if (!items?.length)
        return [];
    return items.map((s, i) => {
        const last = i === items.length - 1;
        return {
            ...s,
            id: s.id || newId(),
            status: s.status ?? "todo",
            description: s.description ?? null,
            stepSkillSlug: s.stepSkillSlug ?? null,
            stepContext: s.stepContext ?? { mode: "inherit" },
            outcomeKind: s.outcomeKind ?? (last ? "report" : "proposal"),
            outcomeDestination: s.outcomeDestination ?? (last ? "external_report" : "next_step"),
            aiGenerated: s.aiGenerated ?? false,
            createdByRunId: s.createdByRunId ?? null,
            materializedFromProposalId: s.materializedFromProposalId ?? null,
            stepOrdinal: i + 1,
            stepStatus: s.stepStatus ?? "pending",
            stepStartedAt: s.stepStartedAt ?? null,
            stepFinishedAt: s.stepFinishedAt ?? null,
            stepOutput: s.stepOutput ?? null,
            percentComplete: s.percentComplete ?? null,
        };
    });
}
export async function createTask(ctx, input) {
    const merged = overlay(input.body ?? {}, input);
    const title = merged.title?.trim();
    if (!title)
        return err("invalid_object", "title is required");
    const project = await getProject(ctx, merged.projectSlug || "default");
    if (!project.ok)
        return project;
    const projectSlug = project.data.slug;
    if (merged.assignedToUserSlug && merged.assignedAgentSlug) {
        return err("invalid_object", "Assign a user or an agent, not both");
    }
    const now = nowIso();
    const id = newId();
    const task = {
        id,
        title,
        description: merged.description ?? null,
        status: merged.status ?? "todo",
        channelSlug: merged.channelSlug ?? null,
        channelStageId: merged.channelStageId ?? null,
        tagSlugs: merged.tagSlugs ?? [],
        projectSlug,
        createdByUserSlug: ctx.actor?.slug ?? merged.createdByUserSlug ?? null,
        assignedToUserSlug: merged.assignedToUserSlug ?? null,
        assignedAgentSlug: merged.assignedAgentSlug ?? null,
        cronExpression: merged.cronExpression ?? null,
        timezone: merged.timezone ?? "UTC",
        recurringSchedulePaused: merged.recurringSchedulePaused ?? false,
        dueDate: merged.dueDate ?? null,
        priority: merged.priority ?? 0,
        model: merged.model ?? null,
        stepSkillSlug: merged.stepSkillSlug ?? null,
        longRunning: merged.longRunning ?? false,
        outcomeKind: merged.outcomeKind ?? "report",
        outcomeDestination: merged.outcomeDestination ?? "external_report",
        contextFiles: merged.contextFiles ?? [],
        liveContext: merged.liveContext ?? [],
        attachments: merged.attachments ?? [],
        subtasks: normalizeSubtasks(merged.subtasks),
        aiGenerated: merged.aiGenerated ?? false,
        isDeleted: false,
        createdAt: now,
        updatedAt: now,
    };
    return persistTask(ctx, task);
}
async function persistTask(ctx, task) {
    const parsed = taskSchema.safeParse(task);
    if (!parsed.success)
        return err("invalid_object", parsed.error.message);
    const file = taskPath(ctx.home, parsed.data.projectSlug, parsed.data.id);
    await ensureDir(taskDir(ctx.home, parsed.data.projectSlug, parsed.data.id));
    const written = await writeJsonFile(file, parsed.data);
    if (!written.ok)
        return written;
    const assigneeKind = parsed.data.assignedAgentSlug
        ? "agent"
        : parsed.data.assignedToUserSlug
            ? "user"
            : "none";
    const assigneeSlug = parsed.data.assignedAgentSlug || parsed.data.assignedToUserSlug;
    await ctx.index.upsert({
        id: parsed.data.id,
        type: "task",
        slug: null,
        title: parsed.data.title,
        status: parsed.data.status,
        projectSlug: parsed.data.projectSlug,
        channelSlug: parsed.data.channelSlug,
        assigneeKind,
        assigneeSlug,
        path: file,
        updatedAt: parsed.data.updatedAt,
        isDeleted: parsed.data.isDeleted,
    });
    await ctx.index.replaceTags(parsed.data.id, parsed.data.tagSlugs);
    if (parsed.data.cronExpression && !parsed.data.isDeleted) {
        const moved = parsed.data.movedNextRunAt;
        const next = moved && moved > nowIso()
            ? moved
            : nextFireAt(parsed.data.cronExpression, parsed.data.timezone);
        if (next) {
            await ctx.index.upsertSchedule({
                taskId: parsed.data.id,
                cronExpression: parsed.data.cronExpression,
                timezone: parsed.data.timezone,
                paused: parsed.data.recurringSchedulePaused,
                nextFireAt: next,
            });
        }
    }
    else {
        await ctx.index.removeSchedule(parsed.data.id);
    }
    return ok(parsed.data);
}
export async function getTask(ctx, id) {
    const row = await ctx.index.get(id);
    if (!row || row.type !== "task")
        return err("not_found", `Task not found: ${id}`);
    return readJsonFile(row.path, taskSchema);
}
export async function listTasks(ctx, query = {}) {
    const rows = await ctx.index.list({
        type: "task",
        status: query.status,
        channelSlug: query.channel,
        tagSlug: query.tag,
        projectSlug: query.project,
        assignee: query.assignee,
        search: query.search,
        includeDeleted: query.includeDeleted,
        recurring: query.recurring,
    });
    const out = [];
    for (const row of rows) {
        if (!query.status && row.status === "done" && !query.includeDeleted)
            continue;
        const rec = await readJsonFile(row.path, taskSchema);
        if (rec.ok)
            out.push(rec.data);
    }
    return ok(out);
}
export async function updateTask(ctx, id, input) {
    const current = await getTask(ctx, id);
    if (!current.ok)
        return current;
    const project = input.project ?? input.body?.projectSlug;
    // Identity fields come from the stored task. A body that names a project is a move, handled below.
    let next = {
        ...current.data,
        ...overlay(input.body ?? {}, input),
        id: current.data.id,
        projectSlug: current.data.projectSlug,
        createdAt: current.data.createdAt,
        createdByUserSlug: current.data.createdByUserSlug,
        updatedAt: nowIso(),
    };
    if (input.status)
        next.status = input.status;
    if (input.stage)
        next.channelStageId = input.stage;
    if (input.priority !== undefined)
        next.priority = input.priority;
    if (input.pauseRepeat)
        next.recurringSchedulePaused = true;
    if (input.resumeRepeat)
        next.recurringSchedulePaused = false;
    if (input.body?.subtasks) {
        if (input.replaceSubtasks) {
            next.subtasks = normalizeSubtasks(input.body.subtasks);
        }
        else {
            // Merge into the stored list. next.subtasks is already the body's own array here.
            const byId = new Map(current.data.subtasks.map((s) => [s.id, s]));
            for (const item of input.body.subtasks) {
                const subtaskId = item.id || newId();
                byId.set(subtaskId, { ...byId.get(subtaskId), ...item, id: subtaskId });
            }
            for (const removed of input.removeSubtaskIds ?? [])
                byId.delete(removed);
            next.subtasks = normalizeSubtasks([...byId.values()]);
        }
    }
    const dest = project ? await getProject(ctx, project) : null;
    if (dest && !dest.ok)
        return dest;
    if (dest && dest.data.slug !== current.data.projectSlug) {
        const from = taskDir(ctx.home, current.data.projectSlug, current.data.id);
        const to = taskDir(ctx.home, dest.data.slug, current.data.id);
        const { rename } = await import("node:fs/promises");
        await ensureDir(path.dirname(to));
        await rename(from, to);
        next.projectSlug = dest.data.slug;
    }
    const saved = await persistTask(ctx, next);
    if (!saved.ok)
        return saved;
    if (input.skipNext && saved.data.cronExpression) {
        const nxt = nextFireAt(saved.data.cronExpression, saved.data.timezone);
        if (nxt) {
            const after = nextFireAt(saved.data.cronExpression, saved.data.timezone, new Date(nxt));
            if (after) {
                await ctx.index.upsertSchedule({
                    taskId: saved.data.id,
                    cronExpression: saved.data.cronExpression,
                    timezone: saved.data.timezone,
                    paused: saved.data.recurringSchedulePaused,
                    nextFireAt: after,
                });
            }
        }
    }
    return saved;
}
export async function persistTaskMovedClear(ctx, id) {
    const current = await getTask(ctx, id);
    if (!current.ok)
        return current;
    return persistTask(ctx, {
        ...current.data,
        movedNextRunAt: null,
        movedOriginalAt: null,
        updatedAt: nowIso(),
    });
}
export async function duplicateTask(ctx, id) {
    const current = await getTask(ctx, id);
    if (!current.ok)
        return current;
    const src = current.data;
    return createTask(ctx, {
        title: src.title.startsWith("Copy of ") ? src.title : `Copy of ${src.title}`,
        project: src.projectSlug,
        channel: src.channelSlug ?? undefined,
        assignAgent: src.assignedAgentSlug ?? undefined,
        assignUser: src.assignedToUserSlug ?? undefined,
        due: src.dueDate ?? undefined,
        cron: src.cronExpression ?? undefined,
        tz: src.timezone,
        body: {
            description: src.description,
            tagSlugs: src.tagSlugs,
            model: src.model,
            stepSkillSlug: src.stepSkillSlug,
            longRunning: src.longRunning,
            outcomeKind: src.outcomeKind,
            outcomeDestination: src.outcomeDestination,
            contextFiles: src.contextFiles,
            liveContext: src.liveContext,
            attachments: src.attachments.map((a) => ({ ...a, id: newId() })),
            subtasks: src.subtasks.map((s) => ({
                ...s,
                id: newId(),
                status: "todo",
                stepStatus: "pending",
                stepStartedAt: null,
                stepFinishedAt: null,
                stepOutput: null,
                percentComplete: null,
                createdByRunId: null,
                materializedFromProposalId: null,
            })),
        },
    });
}
export async function moveNextOccurrence(ctx, id, runAt) {
    const current = await getTask(ctx, id);
    if (!current.ok)
        return current;
    const task = current.data;
    if (!task.cronExpression || task.recurringSchedulePaused) {
        return err("invalid_object", "Only tasks with an active repeat can move their next run");
    }
    const at = new Date(runAt);
    if (!Number.isFinite(at.getTime()) || at.getTime() <= Date.now()) {
        return err("invalid_object", "Pick a time in the future");
    }
    const original = task.movedOriginalAt
        ? new Date(task.movedOriginalAt)
        : (() => {
            const n = nextFireAt(task.cronExpression, task.timezone);
            return n ? new Date(n) : null;
        })();
    if (!original)
        return err("invalid_object", "This task's repeat could not be read");
    const following = nextFireAt(task.cronExpression, task.timezone, original);
    if (following && at.getTime() >= Date.parse(following)) {
        return err("invalid_object", "The next run must stay before the run after it");
    }
    if (at.getTime() === original.getTime()) {
        return persistTask(ctx, { ...task, movedNextRunAt: null, movedOriginalAt: null, updatedAt: nowIso() });
    }
    return persistTask(ctx, {
        ...task,
        movedNextRunAt: at.toISOString(),
        movedOriginalAt: original.toISOString(),
        updatedAt: nowIso(),
    });
}
export async function removeTask(ctx, id, hard = false) {
    const current = await getTask(ctx, id);
    if (!current.ok)
        return current;
    if (hard) {
        await rm(taskDir(ctx.home, current.data.projectSlug, current.data.id), { recursive: true, force: true });
        await ctx.index.remove(current.data.id);
        await ctx.index.removeSchedule(current.data.id);
        return ok({ id: current.data.id });
    }
    return persistTask(ctx, { ...current.data, isDeleted: true, updatedAt: nowIso() }).then((r) => r.ok ? ok({ id: r.data.id }) : r);
}
