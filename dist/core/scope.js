import path from "node:path";
import { effectiveProjectRole } from "./objects/access.js";
import { projectAssetsDir } from "./paths.js";
import { err, ok } from "./result.js";
/**
 * The API an operator or viewer gets. It is typed as a full CronhouseApi, so a new method
 * does not compile until someone decides who may call it.
 */
export function scopeApi(raw, ctx, actor) {
    const ownerOnly = async () => err("forbidden", "Only an owner can do this");
    const localOnly = async () => err("forbidden", "Run this on the machine that hosts Cronhouse");
    const readOnly = () => err("forbidden", "Your role can only read this project");
    /** Resolves ids and slugs to the stored slug before any path or grant lookup uses it. */
    async function roleOn(slugOrId) {
        const project = await raw.projects.get(slugOrId);
        if (!project.ok)
            return null;
        const role = await effectiveProjectRole(ctx, project.data.slug);
        return role ? { slug: project.data.slug, role } : null;
    }
    async function readProject(slugOrId) {
        const hit = await roleOn(slugOrId);
        return hit ? ok(hit.slug) : err("not_found", `Project not found: ${slugOrId}`);
    }
    async function writeProject(slugOrId) {
        const hit = await roleOn(slugOrId);
        if (!hit)
            return err("not_found", `Project not found: ${slugOrId}`);
        return hit.role === "admin" || actor.role === "operator" ? ok(hit.slug) : readOnly();
    }
    async function adminProject(slugOrId) {
        const hit = await roleOn(slugOrId);
        if (!hit)
            return err("not_found", `Project not found: ${slugOrId}`);
        return hit.role === "admin" ? ok(hit.slug) : err("forbidden", "Only a project admin can do this");
    }
    async function grantedProjects() {
        const projects = await raw.projects.list();
        if (!projects.ok)
            return [];
        const out = [];
        for (const p of projects.data) {
            const role = await effectiveProjectRole(ctx, p.slug);
            if (role)
                out.push({ slug: p.slug, role });
        }
        return out;
    }
    /** Shared settings are visible once a person has at least one project. */
    async function anyProject() {
        return (await grantedProjects()).length ? ok(undefined) : err("forbidden", "You do not have access to a project yet");
    }
    async function anyWrite() {
        const rows = await grantedProjects();
        return rows.some((r) => r.role === "admin" || actor.role === "operator")
            ? ok(undefined)
            : err("forbidden", "Your role cannot change anything");
    }
    const LABEL = {
        task: "Task",
        run: "Run",
        proposal: "Proposal",
        report: "Report",
    };
    async function onRow(type, id, check) {
        const missing = err("not_found", `${LABEL[type]} not found: ${id}`);
        const row = await ctx.index.get(id);
        if (!row || row.type !== type || !row.projectSlug)
            return missing;
        const allowed = await check(row.projectSlug);
        return !allowed.ok && allowed.code === "not_found" ? missing : allowed;
    }
    async function filterRows(listed, type, idOf) {
        if (!listed.ok)
            return listed;
        const visible = new Set((await grantedProjects()).map((p) => p.slug));
        const out = [];
        for (const item of listed.data) {
            const row = await ctx.index.get(idOf(item));
            if (row?.type === type && row.projectSlug && visible.has(row.projectSlug))
                out.push(item);
        }
        return ok(out);
    }
    async function canSeeAgent(agent) {
        if (agent.isGlobal)
            return (await grantedProjects()).length > 0;
        for (const slug of agent.projectSlugs)
            if (await roleOn(slug))
                return true;
        return false;
    }
    async function readAgent(slugOrId) {
        const agent = await raw.agents.get(slugOrId);
        if (!agent.ok)
            return agent;
        return (await canSeeAgent(agent.data)) ? agent : err("not_found", `Agent not found: ${slugOrId}`);
    }
    /** A shared agent belongs to everyone, so only an owner may change it. */
    async function writeAgent(slugOrId) {
        const agent = await readAgent(slugOrId);
        if (!agent.ok)
            return agent;
        if (agent.data.isGlobal || !agent.data.projectSlugs.length)
            return ownerOnly();
        for (const slug of agent.data.projectSlugs) {
            const allowed = await writeProject(slug);
            if (!allowed.ok)
                return err("forbidden", "This agent also belongs to a project you cannot change");
        }
        return agent;
    }
    async function readSkill(slugOrId) {
        const skill = await raw.skills.get(slugOrId);
        if (!skill.ok)
            return skill;
        const visible = skill.data.agentSlug ? (await readAgent(skill.data.agentSlug)).ok : (await anyProject()).ok;
        return visible ? skill : err("not_found", `Skill not found: ${slugOrId}`);
    }
    async function writeSkill(slugOrId) {
        const skill = await readSkill(slugOrId);
        if (!skill.ok)
            return skill;
        if (!skill.data.agentSlug)
            return ownerOnly();
        const agent = await writeAgent(skill.data.agentSlug);
        return agent.ok ? skill : agent;
    }
    /**
     * Runs copy file attachments from disk, so a remote person may only name files in the project.
     * Paths become absolute because a run resolves relative ones against the daemon's working directory.
     */
    async function checkTaskInput(input, projectSlug) {
        const agent = input.assignAgent ?? input.body?.assignedAgentSlug;
        if (agent) {
            const seen = await readAgent(agent);
            if (!seen.ok)
                return seen;
        }
        const attachments = input.body?.attachments;
        if (attachments === undefined)
            return ok(input);
        if (!Array.isArray(attachments))
            return err("invalid_object", "attachments must be a list");
        const root = path.resolve(projectAssetsDir(ctx.home, projectSlug));
        const checked = [];
        for (const item of attachments) {
            if (item?.kind !== "file" && item?.kind !== "image") {
                checked.push(item);
                continue;
            }
            const target = path.resolve(root, String(item.urlOrPath ?? ""));
            if (!target.startsWith(root + path.sep)) {
                return err("forbidden", "File attachments must be assets of the task's project");
            }
            checked.push({ ...item, urlOrPath: target });
        }
        return ok({ ...input, body: { ...input.body, attachments: checked } });
    }
    async function canSeeNotice(n) {
        if (n.assignedToUserSlug === actor.slug)
            return true;
        return n.taskId ? (await onRow("task", n.taskId, readProject)).ok : false;
    }
    async function readNotice(id) {
        const notice = await raw.notifications.get(id);
        if (!notice.ok)
            return notice;
        return (await canSeeNotice(notice.data)) ? notice : err("not_found", `Notification not found: ${id}`);
    }
    async function chatScopeProject(session) {
        const { taskId, runId, proposalId } = session.scope;
        if (taskId)
            return onRow("task", taskId, readProject);
        if (runId)
            return onRow("run", runId, readProject);
        if (proposalId)
            return onRow("proposal", proposalId, readProject);
        return err("not_found", "No project");
    }
    async function readChat(id) {
        const chats = await raw.chat.list();
        if (!chats.ok)
            return chats;
        const session = chats.data.find((c) => c.id === id);
        if (session && (session.userSlug === actor.slug || (await chatScopeProject(session)).ok))
            return ok(session);
        return err("not_found", `Chat not found: ${id}`);
    }
    async function ownChat(id) {
        const session = await readChat(id);
        if (!session.ok)
            return session;
        if (session.data.userSlug !== actor.slug)
            return err("forbidden", "Only the person who started this chat can use it");
        const allowed = await anyWrite();
        return allowed.ok ? session : allowed;
    }
    /** Runs `next` only when the check passed. */
    async function when(check, next) {
        const allowed = await check;
        return allowed.ok ? next(allowed.data) : allowed;
    }
    /** Membership answers are the same for a hidden project and a missing one. */
    async function membership(id, needAdmin, next) {
        const hit = await roleOn(id);
        if (!hit)
            return err("forbidden", "You do not have access to this project");
        if (needAdmin && hit.role !== "admin")
            return err("forbidden", "Only a project admin can change access");
        return next(hit.slug);
    }
    return {
        ctx,
        getConfig: ownerOnly,
        setConfig: ownerOnly,
        setConfigKey: ownerOnly,
        rebuildIndex: ownerOnly,
        indexStatus: () => when(anyProject(), () => raw.indexStatus()),
        doctor: () => when(anyProject(), () => raw.doctor()),
        users: {
            list: async (q) => {
                const listed = await raw.users.list(q);
                return listed.ok ? ok(listed.data.filter((u) => u.slug === actor.slug)) : listed;
            },
            get: async (id) => {
                const user = await raw.users.get(id);
                return user.ok && user.data.slug !== actor.slug ? err("not_found", `User not found: ${id}`) : user;
            },
            create: ownerOnly,
            update: ownerOnly,
            remove: ownerOnly,
            setPassword: ownerOnly,
        },
        secrets: {
            list: async (opts) => opts?.project && !opts.global
                ? when(readProject(opts.project), (project) => raw.secrets.list({ prefix: opts.prefix, project }))
                : ownerOnly(),
            set: async (name, value, opts) => opts?.project && !opts.global
                ? when(adminProject(opts.project), (project) => raw.secrets.set(name, value, { project }))
                : ownerOnly(),
            remove: async (name, opts) => opts?.project && !opts.global
                ? when(adminProject(opts.project), (project) => raw.secrets.remove(name, { project }))
                : ownerOnly(),
            resolve: async (name, opts) => opts?.project && !opts.show
                ? when(readProject(opts.project), (project) => raw.secrets.resolve(name, { project }))
                : ownerOnly(),
        },
        channels: {
            list: () => when(anyProject(), () => raw.channels.list()),
            get: (id) => when(anyProject(), () => raw.channels.get(id)),
            create: ownerOnly,
            update: ownerOnly,
            setStages: ownerOnly,
            setNotices: ownerOnly,
            reorder: ownerOnly,
            remove: ownerOnly,
        },
        tags: {
            list: () => when(anyProject(), () => raw.tags.list()),
            get: (id) => when(anyProject(), () => raw.tags.get(id)),
            create: ownerOnly,
            update: ownerOnly,
            reorder: ownerOnly,
            remove: ownerOnly,
        },
        projects: {
            list: async () => {
                const listed = await raw.projects.list();
                if (!listed.ok)
                    return listed;
                const visible = new Set((await grantedProjects()).map((p) => p.slug));
                return ok(listed.data.filter((p) => visible.has(p.slug)));
            },
            get: (id) => when(readProject(id), (slug) => raw.projects.get(slug)),
            create: ownerOnly,
            update: (id, patch) => when(adminProject(id), (slug) => raw.projects.update(slug, patch)),
            remove: (id) => when(readProject(id), ownerOnly),
            access: (id) => membership(id, false, (slug) => raw.projects.access(slug)),
            grant: (id, input) => membership(id, true, (slug) => raw.projects.grant(slug, input)),
            revoke: (id, user) => membership(id, true, (slug) => raw.projects.revoke(slug, user)),
        },
        assets: {
            list: (project, prefix) => when(readProject(project), (slug) => raw.assets.list(slug, prefix)),
            put: (project, rel, file) => when(adminProject(project), (slug) => raw.assets.put(slug, rel, file)),
            get: (project, rel, out) => when(readProject(project), (slug) => raw.assets.get(slug, rel, out)),
            move: (project, from, to) => when(adminProject(project), (slug) => raw.assets.move(slug, from, to)),
            remove: (project, rel) => when(adminProject(project), (slug) => raw.assets.remove(slug, rel)),
            setSummary: (project, rel, text) => when(adminProject(project), (slug) => raw.assets.setSummary(slug, rel, text)),
        },
        agents: {
            list: async (q) => {
                const listed = await raw.agents.list(q);
                if (!listed.ok)
                    return listed;
                const out = [];
                for (const agent of listed.data)
                    if (await canSeeAgent(agent))
                        out.push(agent);
                return ok(out);
            },
            get: readAgent,
            create: async (input) => {
                if (!input.project || input.global)
                    return err("forbidden", "Only an owner can create a shared agent. Pass a project.");
                return when(writeProject(input.project), (project) => raw.agents.create({ ...input, project, global: false }));
            },
            update: (id, patch) => when(writeAgent(id), (agent) => raw.agents.update(agent.slug, patch)),
            retire: (id) => when(writeAgent(id), (agent) => raw.agents.retire(agent.slug)),
            remove: (id, force) => when(writeAgent(id), (agent) => raw.agents.remove(agent.slug, force)),
        },
        skills: {
            list: async (q) => {
                const listed = await raw.skills.list(q);
                if (!listed.ok)
                    return listed;
                const out = [];
                for (const skill of listed.data)
                    if ((await readSkill(skill.slug)).ok)
                        out.push(skill);
                return ok(out);
            },
            get: readSkill,
            inspect: (id) => when(readSkill(id), (skill) => raw.skills.inspect(skill.slug)),
            create: async (input) => {
                if (!input.agent)
                    return err("forbidden", "Only an owner can create a shared skill. Pass an agent.");
                return when(writeAgent(input.agent), (agent) => raw.skills.create({ ...input, agent: agent.slug }));
            },
            install: ownerOnly,
            update: (id, patch) => when(writeSkill(id), async (skill) => {
                if (patch.agentSlug === null)
                    return ownerOnly();
                if (patch.agentSlug) {
                    const target = await writeAgent(patch.agentSlug);
                    if (!target.ok)
                        return target;
                }
                return raw.skills.update(skill.slug, patch);
            }),
            enable: (id) => when(writeSkill(id), (skill) => raw.skills.enable(skill.slug)),
            disable: (id) => when(writeSkill(id), (skill) => raw.skills.disable(skill.slug)),
            remove: (id) => when(writeSkill(id), (skill) => raw.skills.remove(skill.slug)),
        },
        tasks: {
            list: async (q) => filterRows(await raw.tasks.list(q), "task", (t) => t.id),
            get: (id) => when(onRow("task", id, readProject), () => raw.tasks.get(id)),
            create: (input) => when(writeProject(input.project ?? input.body?.projectSlug ?? "default"), (project) => when(checkTaskInput(input, project), (checked) => raw.tasks.create({ ...checked, project }))),
            update: (id, input) => when(onRow("task", id, writeProject), async (current) => {
                const requested = input.project ?? input.body?.projectSlug;
                const target = requested ? await writeProject(requested) : ok(current);
                if (!target.ok)
                    return target;
                return when(checkTaskInput(input, target.data), (checked) => raw.tasks.update(id, { ...checked, project: requested ? target.data : undefined }));
            }),
            duplicate: (id) => when(onRow("task", id, writeProject), () => raw.tasks.duplicate(id)),
            moveNext: (id, at) => when(onRow("task", id, writeProject), () => raw.tasks.moveNext(id, at)),
            remove: (id, hard) => when(onRow("task", id, writeProject), () => raw.tasks.remove(id, hard)),
            addComment: (id, input) => when(onRow("task", id, writeProject), () => raw.tasks.addComment(id, input)),
            listComments: (id) => when(onRow("task", id, readProject), () => raw.tasks.listComments(id)),
            spawnSubtask: (input) => when(onRow("task", input.taskId, writeProject), () => when(onRow("run", input.runId, writeProject), () => raw.tasks.spawnSubtask(input))),
        },
        runs: {
            start: (taskId, opts) => when(onRow("task", taskId, writeProject), () => raw.runs.start(taskId, opts)),
            list: async (q) => filterRows(await raw.runs.list(q), "run", (r) => r.id),
            get: (id) => when(onRow("run", id, readProject), () => raw.runs.get(id)),
            events: (id, opts) => when(onRow("run", id, readProject), () => raw.runs.events(id, opts)),
            logs: (id) => when(onRow("run", id, readProject), () => raw.runs.logs(id)),
            pause: (id) => when(onRow("run", id, writeProject), () => raw.runs.pause(id)),
            resume: (id) => when(onRow("run", id, writeProject), () => raw.runs.resume(id)),
            cancel: (id, reason) => when(onRow("run", id, writeProject), () => raw.runs.cancel(id, reason)),
            retry: (id, opts) => when(onRow("run", id, writeProject), () => raw.runs.retry(id, opts)),
            setStep: (input) => when(onRow("run", input.runId, writeProject), () => raw.runs.setStep(input)),
            fail: (id, input) => when(onRow("run", id, writeProject), () => raw.runs.fail(id, input)),
            analyzeFailure: (id) => when(onRow("run", id, writeProject), () => raw.runs.analyzeFailure(id)),
        },
        reports: {
            list: async (q) => filterRows(await raw.reports.list(q), "report", (r) => r.id),
            get: (id) => when(onRow("report", id, readProject), () => raw.reports.get(id)),
            write: (input) => when(onRow("run", input.runId, writeProject), () => raw.reports.write(input)),
            copyFiles: (id, outDir) => when(onRow("report", id, readProject), () => raw.reports.copyFiles(id, outDir)),
        },
        proposals: {
            list: async (q) => filterRows(await raw.proposals.list(q), "proposal", (p) => p.id),
            get: (id) => when(onRow("proposal", id, readProject), () => raw.proposals.get(id)),
            create: (input) => when(onRow("run", input.runId, writeProject), () => raw.proposals.create(input)),
            regenerate: (id, payload) => when(onRow("proposal", id, writeProject), () => raw.proposals.regenerate(id, payload)),
            approve: (id, input) => when(onRow("proposal", id, writeProject), () => raw.proposals.approve(id, input)),
            edit: (id, payload) => when(onRow("proposal", id, writeProject), () => raw.proposals.edit(id, payload)),
            reject: (id, reason) => when(onRow("proposal", id, writeProject), () => raw.proposals.reject(id, reason)),
            redo: (id, instructions) => when(onRow("proposal", id, writeProject), () => raw.proposals.redo(id, instructions)),
            split: (id, input) => when(onRow("proposal", id, writeProject), (current) => when(writeProject(input?.project ?? current), (project) => raw.proposals.split(id, { ...input, project }))),
        },
        notifications: {
            list: async (q) => {
                const listed = await raw.notifications.list(q);
                if (!listed.ok)
                    return listed;
                const out = [];
                for (const n of listed.data)
                    if (await canSeeNotice(n))
                        out.push(n);
                return ok(out);
            },
            get: readNotice,
            markSeen: (id) => when(readNotice(id), async (n) => n.assignedToUserSlug && n.assignedToUserSlug !== actor.slug
                ? err("forbidden", "This notification belongs to someone else")
                : raw.notifications.markSeen(id)),
            markAllSeen: async (user) => {
                if (user && user !== actor.slug)
                    return err("forbidden", "You can only mark your own notifications");
                const listed = await raw.notifications.list({ unread: true, user });
                if (!listed.ok)
                    return listed;
                let count = 0;
                for (const n of listed.data) {
                    if (n.assignedToUserSlug && n.assignedToUserSlug !== actor.slug)
                        continue;
                    if (!(await canSeeNotice(n)))
                        continue;
                    await raw.notifications.markSeen(n.id);
                    count += 1;
                }
                return ok({ count });
            },
        },
        chat: {
            start: (input = {}) => when(anyWrite(), async () => {
                const checks = [];
                if (input.task)
                    checks.push(onRow("task", input.task, readProject));
                if (input.run)
                    checks.push(onRow("run", input.run, readProject));
                if (input.proposal)
                    checks.push(onRow("proposal", input.proposal, readProject));
                if (input.agent)
                    checks.push(readAgent(input.agent));
                if (input.agentSlug)
                    checks.push(readAgent(input.agentSlug));
                if (input.skill)
                    checks.push(readSkill(input.skill));
                for (const check of await Promise.all(checks))
                    if (!check.ok)
                        return check;
                return raw.chat.start(input);
            }),
            send: (id, message) => when(ownChat(id), async (session) => {
                const { taskId, runId, proposalId } = session.scope;
                for (const [type, reference] of [["task", taskId], ["run", runId], ["proposal", proposalId]]) {
                    if (!reference)
                        continue;
                    const project = await onRow(type, reference, readProject);
                    if (!project.ok)
                        return project;
                }
                const slug = session.agentSlug ?? session.scope.agentSlug;
                if (slug) {
                    const agent = await readAgent(slug);
                    if (!agent.ok)
                        return agent;
                }
                return raw.chat.send(id, message);
            }),
            history: (id) => when(readChat(id), () => raw.chat.history(id)),
            list: async () => {
                const listed = await raw.chat.list();
                if (!listed.ok)
                    return listed;
                const out = [];
                for (const c of listed.data) {
                    if (c.userSlug === actor.slug || (await chatScopeProject(c)).ok)
                        out.push(c);
                }
                return ok(out);
            },
            proposeAgent: (id, patch) => when(ownChat(id), () => raw.chat.proposeAgent(id, patch)),
            apply: (id) => when(ownChat(id), async (session) => {
                const slug = session.agentSlug ?? session.scope.agentSlug;
                if (slug && session.pendingAgentProposal) {
                    const agent = await writeAgent(slug);
                    if (!agent.ok)
                        return agent;
                }
                return raw.chat.apply(id);
            }),
            suggestTask: (id) => when(ownChat(id), () => raw.chat.suggestTask(id)),
            recoverOrphans: async () => 0,
        },
        runtime: {
            list: () => when(anyProject(), () => raw.runtime.list()),
            login: localOnly,
            status: () => when(anyProject(), () => raw.runtime.status()),
        },
        schedule: { tick: ownerOnly },
        daemon: {
            start: localOnly,
            stop: localOnly,
            status: () => when(anyProject(), () => raw.daemon.status()),
            ensure: localOnly,
            install: localOnly,
            uninstall: localOnly,
        },
        runWorker: { start: localOnly },
        close: () => raw.close(),
    };
}
