import path from "node:path";
import { listDirs, listJsonFiles } from "../fs-list.js";
import { readJsonFile } from "../json-file.js";
import { ok } from "../result.js";
import { agentSchema } from "../schemas/agent.js";
import { channelSchema } from "../schemas/channel.js";
import { projectSchema } from "../schemas/project.js";
import { skillSchema } from "../schemas/skill.js";
import { tagSchema } from "../schemas/tag.js";
import { taskSchema } from "../schemas/task.js";
import { userSchema } from "../schemas/user.js";
import { runSchema } from "../schemas/run.js";
export async function rebuildIndex(ctx) {
    let upserted = 0;
    const upsert = async (row) => {
        await ctx.index.upsert(row);
        upserted += 1;
    };
    for (const f of await listJsonFiles(path.join(ctx.home, "users"))) {
        const rec = await readJsonFile(f, userSchema);
        if (rec.ok) {
            await upsert({
                id: rec.data.id,
                type: "user",
                slug: rec.data.slug,
                title: rec.data.name ?? rec.data.slug,
                status: rec.data.disabled ? "disabled" : "active",
                projectSlug: null,
                channelSlug: null,
                assigneeKind: "none",
                assigneeSlug: null,
                path: f,
                updatedAt: rec.data.updatedAt,
                isDeleted: false,
            });
        }
    }
    for (const f of await listJsonFiles(path.join(ctx.home, "channels"))) {
        const rec = await readJsonFile(f, channelSchema);
        if (rec.ok) {
            await upsert({
                id: rec.data.id,
                type: "channel",
                slug: rec.data.slug,
                title: rec.data.label,
                status: null,
                projectSlug: null,
                channelSlug: rec.data.slug,
                assigneeKind: "none",
                assigneeSlug: null,
                path: f,
                updatedAt: rec.data.updatedAt,
                isDeleted: false,
            });
        }
    }
    for (const f of await listJsonFiles(path.join(ctx.home, "tags"))) {
        const rec = await readJsonFile(f, tagSchema);
        if (rec.ok) {
            await upsert({
                id: rec.data.id,
                type: "tag",
                slug: rec.data.slug,
                title: rec.data.label,
                status: null,
                projectSlug: null,
                channelSlug: null,
                assigneeKind: "none",
                assigneeSlug: null,
                path: f,
                updatedAt: rec.data.updatedAt,
                isDeleted: false,
            });
        }
    }
    for (const dir of await listDirs(path.join(ctx.home, "projects"))) {
        const rec = await readJsonFile(path.join(dir, "project.json"), projectSchema);
        if (!rec.ok)
            continue;
        await upsert({
            id: rec.data.id,
            type: "project",
            slug: rec.data.slug,
            title: rec.data.name,
            status: null,
            projectSlug: rec.data.slug,
            channelSlug: null,
            assigneeKind: "none",
            assigneeSlug: null,
            path: path.join(dir, "project.json"),
            updatedAt: rec.data.updatedAt,
            isDeleted: false,
        });
        for (const tdir of await listDirs(path.join(dir, "tasks"))) {
            const tfile = path.join(tdir, "task.json");
            const task = await readJsonFile(tfile, taskSchema);
            if (!task.ok)
                continue;
            const assigneeKind = task.data.assignedAgentSlug
                ? "agent"
                : task.data.assignedToUserSlug
                    ? "user"
                    : "none";
            await upsert({
                id: task.data.id,
                type: "task",
                slug: null,
                title: task.data.title,
                status: task.data.status,
                projectSlug: task.data.projectSlug,
                channelSlug: task.data.channelSlug,
                assigneeKind,
                assigneeSlug: task.data.assignedAgentSlug || task.data.assignedToUserSlug,
                path: tfile,
                updatedAt: task.data.updatedAt,
                isDeleted: task.data.isDeleted,
            });
            await ctx.index.replaceTags(task.data.id, task.data.tagSlugs);
            for (const rdir of await listDirs(path.join(tdir, "runs"))) {
                const rfile = path.join(rdir, "run.json");
                const run = await readJsonFile(rfile, runSchema);
                if (!run.ok)
                    continue;
                await upsert({
                    id: run.data.id,
                    type: "run",
                    slug: null,
                    title: task.data.title,
                    status: run.data.status,
                    projectSlug: task.data.projectSlug,
                    channelSlug: task.data.channelSlug,
                    assigneeKind: "agent",
                    assigneeSlug: task.data.assignedAgentSlug,
                    path: rfile,
                    updatedAt: run.data.updatedAt,
                    isDeleted: false,
                });
            }
        }
    }
    for (const dir of await listDirs(path.join(ctx.home, "agents"))) {
        const rec = await readJsonFile(path.join(dir, "agent.json"), agentSchema);
        if (rec.ok) {
            await upsert({
                id: rec.data.id,
                type: "agent",
                slug: rec.data.slug,
                title: rec.data.name,
                status: rec.data.status,
                projectSlug: null,
                channelSlug: null,
                assigneeKind: "none",
                assigneeSlug: null,
                path: path.join(dir, "agent.json"),
                updatedAt: rec.data.updatedAt,
                isDeleted: rec.data.status === "retired",
            });
        }
    }
    for (const dir of await listDirs(path.join(ctx.home, "skills"))) {
        const rec = await readJsonFile(path.join(dir, "skill.json"), skillSchema);
        if (rec.ok) {
            await upsert({
                id: rec.data.id,
                type: "skill",
                slug: rec.data.slug,
                title: rec.data.name,
                status: rec.data.enabled ? "enabled" : "disabled",
                projectSlug: null,
                channelSlug: rec.data.channelSlug,
                assigneeKind: "none",
                assigneeSlug: rec.data.agentSlug,
                path: path.join(dir, "skill.json"),
                updatedAt: rec.data.updatedAt,
                isDeleted: false,
            });
        }
    }
    return ok({ upserted });
}
