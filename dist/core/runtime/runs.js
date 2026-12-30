import { cp, readFile } from "node:fs/promises";
import path from "node:path";
import { newId } from "../ids.js";
import { ensureDir, readJsonFile, writeJsonFile } from "../json-file.js";
import { getAgent } from "../objects/agents.js";
import { getTask } from "../objects/tasks.js";
import { err, ok } from "../result.js";
import { runSchema } from "../schemas/run.js";
import { nowIso } from "../time.js";
import { resolveModel } from "./model.js";
import { fanOutNotice } from "./notices.js";
import { hasInflightRun, loadRun } from "./store.js";
import { resolveInside } from "../safe-path.js";
import { homePaths, projectAssetsDir, runDir, taskPath } from "../paths.js";
import { loadNativeDefinition } from "./agent-defs.js";
import { prepareRuntimeWorkspace } from "./workspace.js";
export async function startRun(ctx, taskId, opts = {}) {
    const taskRes = await getTask(ctx, taskId);
    if (!taskRes.ok)
        return taskRes;
    const task = taskRes.data;
    if (task.isDeleted)
        return err("conflict", "Cannot run a deleted task");
    if (!task.assignedAgentSlug)
        return err("conflict", "Task has no agent assigned");
    const agentRes = await getAgent(ctx, task.assignedAgentSlug);
    if (!agentRes.ok)
        return agentRes;
    const agent = agentRes.data;
    if (agent.status !== "active")
        return err("conflict", `Agent is ${agent.status}`);
    if (!agent.isGlobal && !agent.projectSlugs.includes(task.projectSlug)) {
        return err("forbidden", `Agent ${agent.slug} is not available in project ${task.projectSlug}`);
    }
    if (await hasInflightRun(ctx, task.id))
        return err("conflict", "Task already has an in-flight run");
    const runtime = agent.runtime === "both" ? "codex" : agent.runtime;
    const selected = await loadNativeDefinition(homePaths(ctx.home).workspace, agent, runtime);
    if (!selected.ok)
        return selected;
    const model = resolveModel({ invocationModel: opts.model, task, agent: { ...agent, model: selected.data.model } });
    const now = nowIso();
    const id = newId();
    const fromStep = opts.fromStep ?? null;
    const fromOrdinal = fromStep ? (task.subtasks.find((s) => s.id === fromStep)?.stepOrdinal ?? 0) : 0;
    const dir = runDir(ctx.home, task.projectSlug, task.id, id);
    await ensureDir(path.join(dir, "input", "attachments"));
    await ensureDir(path.join(dir, "input", "context"));
    await ensureDir(path.join(dir, "work"));
    await ensureDir(path.join(dir, "output", "files"));
    await ensureDir(path.join(dir, "logs"));
    await ensureDir(path.join(dir, "proposals"));
    const prepared = await prepareRuntimeWorkspace(ctx, path.join(dir, "work"), {
        runtime, agent, project: task.projectSlug, channel: task.channelSlug, selected: selected.data,
    });
    if (!prepared.ok)
        return prepared;
    const snapshot = await writeJsonFile(path.join(dir, "input", "native-agent.json"), selected.data.launch);
    if (!snapshot.ok)
        return snapshot;
    const run = {
        id,
        taskId: task.id,
        status: task.subtasks.length ? "running" : "planning",
        runtime,
        connectionId: runtime,
        model,
        nativeSessionId: null,
        nativeAgent: { name: selected.data.launch.name },
        currentStepId: fromStep ?? task.subtasks[0]?.id ?? null,
        startedAt: now,
        finishedAt: null,
        lastHeartbeatAt: now,
        cancelRequestedAt: null,
        pauseRequestedAt: null,
        cancelReason: null,
        failureKind: null,
        failureText: null,
        failureAnalysis: null,
        resumeRequestedAt: null,
        finalSummary: null,
        priorFailedRunId: opts.priorFailedRunId ?? null,
        resumeFromStepId: fromStep,
        analyzePrior: Boolean(opts.analyzePrior && fromStep),
        createdAt: now,
        updatedAt: now,
    };
    const file = path.join(dir, "run.json");
    await writeJsonFile(file, run);
    const contract = {
        task_id: task.id,
        run_id: id,
        title: task.title,
        description: task.description,
        project_slug: task.projectSlug,
        model,
        runtime,
        native_agent: selected.data.launch.name,
        outcome_kind: task.outcomeKind,
        outcome_destination: task.outcomeDestination,
        resume_from_step_id: opts.fromStep ?? null,
        analyze_prior_session_before_resume: Boolean(opts.analyzePrior && opts.fromStep),
        subtasks_at_start: task.subtasks.map((s) => ({
            id: s.id,
            title: s.title,
            description: s.description,
            ai_generated: s.aiGenerated,
            step_skill_slug: s.stepSkillSlug,
        })),
        paths: {
            run_root: dir,
            input: path.join(dir, "input"),
            work: path.join(dir, "work"),
            output: path.join(dir, "output"),
            logs: path.join(dir, "logs"),
        },
    };
    await writeJsonFile(path.join(dir, "input", "contract.json"), contract);
    for (const att of task.attachments) {
        if (att.kind === "file" || att.kind === "image") {
            const dest = path.join(dir, "input", "attachments", path.basename(att.urlOrPath));
            try {
                await cp(att.urlOrPath, dest);
            }
            catch {
                /* missing attachment is non-fatal; contract still lists it */
            }
        }
    }
    for (const rel of task.contextFiles) {
        const src = resolveInside(projectAssetsDir(ctx.home, task.projectSlug), rel);
        if (!src.ok)
            continue;
        const name = path.basename(rel);
        try {
            await cp(src.data, path.join(dir, "input", "context", name));
            await cp(src.data, path.join(dir, "work", name));
        }
        catch {
            /* missing context file */
        }
    }
    await ctx.index.upsert({
        id: run.id,
        type: "run",
        slug: null,
        title: task.title,
        status: run.status,
        projectSlug: task.projectSlug,
        channelSlug: task.channelSlug,
        assigneeKind: "agent",
        assigneeSlug: agent.slug,
        path: file,
        updatedAt: now,
        isDeleted: false,
    });
    const reset = {
        ...task,
        subtasks: task.subtasks.map((s) => {
            if (fromOrdinal && s.stepOrdinal < fromOrdinal) {
                return {
                    ...s,
                    stepStatus: "done",
                    status: "done",
                    stepFinishedAt: s.stepFinishedAt ?? now,
                    percentComplete: 100,
                };
            }
            return {
                ...s,
                stepStatus: "pending",
                stepStartedAt: null,
                stepFinishedAt: null,
                stepOutput: null,
                percentComplete: null,
            };
        }),
        updatedAt: now,
    };
    await writeJsonFile(taskPath(ctx.home, task.projectSlug, task.id), reset);
    return ok(run);
}
export async function getRun(ctx, runId) {
    const row = await ctx.index.get(runId);
    if (!row || row.type !== "run")
        return err("not_found", `Run not found: ${runId}`);
    return readJsonFile(row.path, runSchema);
}
export async function listRuns(ctx, query = {}) {
    const rows = await ctx.index.list({ type: "run", status: query.status });
    const out = [];
    for (const row of rows) {
        const rec = await readJsonFile(row.path, runSchema);
        if (rec.ok && (!query.task || rec.data.taskId === query.task))
            out.push(rec.data);
    }
    return ok(out);
}
export async function listRunEvents(ctx, runId, opts = {}) {
    const loaded = await loadRun(ctx, runId);
    if (!loaded.ok)
        return loaded;
    const { readFile } = await import("node:fs/promises");
    let raw = "";
    try {
        raw = await readFile(path.join(path.dirname(loaded.data.file), "events.jsonl"), "utf8");
    }
    catch {
        return ok([]);
    }
    const lines = raw
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => {
        try {
            return JSON.parse(l);
        }
        catch {
            return l;
        }
    });
    const since = opts.since ?? 0;
    return ok(lines.slice(since));
}
export async function retryRun(ctx, runId, opts = {}) {
    const loaded = await loadRun(ctx, runId);
    if (!loaded.ok)
        return loaded;
    return startRun(ctx, loaded.data.run.taskId, {
        fromStep: opts.fromStep,
        analyzePrior: Boolean(opts.fromStep),
        priorFailedRunId: loaded.data.run.id,
    });
}
export async function cancelRun(ctx, runId, reason) {
    const current = await getRun(ctx, runId);
    if (!current.ok)
        return current;
    const row = await ctx.index.get(runId);
    if (row) {
        const { killPidTree } = await import("../adapters/spawn.js");
        const pidFile = path.join(path.dirname(row.path), "logs", "adapter.pid");
        try {
            const pid = Number((await readFile(pidFile, "utf8")).trim());
            if (Number.isFinite(pid) && pid > 0)
                killPidTree(pid);
        }
        catch {
            /* no adapter process */
        }
    }
    const now = nowIso();
    const next = {
        ...current.data,
        status: "cancelled",
        cancelRequestedAt: now,
        cancelReason: reason ?? null,
        finishedAt: now,
        updatedAt: now,
    };
    if (!row)
        return err("not_found", "Run index row missing");
    await writeJsonFile(row.path, next);
    await ctx.index.upsert({ ...row, status: next.status, updatedAt: now });
    const task = await getTask(ctx, next.taskId);
    if (task.ok) {
        await fanOutNotice(ctx, {
            kind: "run_failed",
            title: `Run cancelled: ${task.data.title}`,
            channelSlug: task.data.channelSlug,
            taskId: task.data.id,
            runId: next.id,
        });
    }
    return ok(next);
}
