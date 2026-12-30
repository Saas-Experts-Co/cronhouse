import path from "node:path";
import { readdir } from "node:fs/promises";
import { adapterFor, extractAdapterError, isRetryableAdapterError, runAdapterTurn } from "../adapters/index.js";
import { writeMcpWorkspace, writeResultSchema } from "../adapters/mcp-launch.js";
import { currentStepSkillSlug, stageStepSkill } from "../runtime/stage-skill.js";
import { reviewSuccessfulTurn } from "../runtime/completion-review.js";
import { readFile } from "node:fs/promises";
import { dumpFromTask, formatTaskRunDump } from "../runtime/briefing.js";
import { failRun } from "../runtime/steps.js";
import { completeSuccessfulRun } from "../runtime/complete.js";
import { createProposal, listProposals, withdrawProposal } from "../runtime/proposals.js";
import { loadRun, persistRun, runRootFromFile } from "../runtime/store.js";
import { appendJsonl, readJsonFile } from "../json-file.js";
import { acquireLock, releaseLock } from "../lockfile.js";
import { getTask } from "../objects/tasks.js";
import { secretList, secretResolve } from "../vault/tinyvault.js";
import { taskCompletionProblem } from "../schemas/result-block.js";
import { ok } from "../result.js";
import { resolveInside } from "../safe-path.js";
import { nowIso } from "../time.js";
import { nativeAgentLaunchSchema } from "../schemas/agent.js";
import { loadWorkspaceMcp } from "../runtime/workspace-mcp.js";
const TURN_LIMIT = 40;
const MAX_RATE_LIMIT_RETRIES = 3;
function mcpEnv(ctx, extra) {
    const env = {
        CRONHOUSE_HOME: ctx.home,
        ...extra,
    };
    const vault = process.env.CRONHOUSE_TVAULT_BIN || ctx.config.vault.bin;
    if (vault)
        env.CRONHOUSE_TVAULT_BIN = vault;
    return env;
}
function formatResolutions(proposals) {
    const resolved = proposals.filter((p) => p.status !== "open");
    if (!resolved.length)
        return "";
    const lines = [
        "",
        "Already resolved proposals. Do not recreate them. Continue the remaining report work using the person's decision. Do not include ids the person did not approve.",
    ];
    for (const p of resolved) {
        lines.push(`- ${p.id} ${p.status}. Resolution: ${JSON.stringify(p.resolutionPayload)}. Redo: ${p.redoInstructions ?? "none"}.`);
    }
    return lines.join("\n");
}
function escapeHtml(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function proposalHtml(message, lastMessage) {
    const text = [message, lastMessage].filter((s) => Boolean(s && s.trim())).join("\n\n").slice(0, 8000);
    return `<pre>${escapeHtml(text || "Needs a decision")}</pre>`;
}
async function listWorkFiles(work) {
    const names = [];
    async function walk(dir, rel, depth) {
        if (depth > 3)
            return;
        let entries;
        try {
            entries = await readdir(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (entry.name === ".codex" || entry.name === "node_modules" || entry.name === "mcp-env.json")
                continue;
            const next = rel ? `${rel}/${entry.name}` : entry.name;
            if (entry.isDirectory())
                await walk(path.join(dir, entry.name), next, depth + 1);
            else
                names.push(next);
        }
    }
    await walk(work, "", 0);
    if (!names.length)
        return "\n\nWorking directory files: (none)";
    return `\n\nWorking directory files:\n${names.sort().map((n) => `- ${n}`).join("\n")}`;
}
const CHECK_IN_PROMPT = "This is a check-in on a long-running task. Continue the same step. Produce the required outputs from the current input. Do not restart from scratch unless the brief says to. If you are waiting on a person, return status running. If the work is finished, return the result block.";
async function priorSessionBrief(ctx, run) {
    if (!run.analyzePrior || !run.priorFailedRunId)
        return "";
    const prior = await loadRun(ctx, run.priorFailedRunId);
    if (!prior.ok)
        return "";
    const logs = path.join(runRootFromFile(prior.data.file), "logs");
    let last = "";
    try {
        last = await readFile(path.join(logs, "stdout.log"), "utf8");
    }
    catch {
        last = "";
    }
    const clip = last.trim().slice(-12_000);
    if (!clip)
        return "\n\nPrior run ended without a saved transcript. Start this step using the current brief.";
    return `\n\nAnalyze the prior run transcript before continuing from the requested step. Do not repeat completed work.\n\n--- prior stdout ---\n${clip}\n--- end prior stdout ---`;
}
async function secretBrief(ctx, project) {
    const names = new Set();
    const projectList = await secretList(ctx, { project });
    const workspaceList = await secretList(ctx, { global: true });
    if (projectList.ok)
        for (const name of projectList.data.names)
            names.add(name);
    if (workspaceList.ok)
        for (const name of workspaceList.data.names)
            names.add(name);
    if (!names.size)
        return "";
    const lines = ["", "Named secrets (values are never shown):"];
    for (const name of [...names].sort()) {
        const resolved = await secretResolve(ctx, name, { project, show: false });
        if (resolved.ok)
            lines.push(`- ${name}: ${resolved.data.found} vault`);
    }
    lines.push("Call secrets_resolve to confirm. Do not print values.");
    return lines.join("\n");
}
export async function startRunWorker(ctx, runId) {
    const loaded = await loadRun(ctx, runId);
    if (!loaded.ok)
        return loaded;
    const task = await getTask(ctx, loaded.data.run.taskId);
    if (!task.ok)
        return task;
    const root = runRootFromFile(loaded.data.file);
    const lock = await acquireLock(path.join(root, "worker.lock"), "worker");
    if (!lock.ok)
        return ok({ id: runId, status: loaded.data.run.status });
    try {
        return await runWorkerLoop(ctx, runId, loaded, task, root);
    }
    finally {
        await releaseLock(path.join(root, "worker.lock"));
    }
}
async function runWorkerLoop(ctx, runId, loaded, task, root) {
    const startState = loaded.data.run;
    await persistRun(ctx, { ...startState, resumeRequestedAt: null, waitingCheckIn: false, stalled: false }, loaded.data.file);
    const work = path.join(root, "work");
    const logs = path.join(root, "logs");
    const spec = adapterFor(startState.runtime);
    const native = startState.nativeAgent ? await readJsonFile(path.join(root, "input", "native-agent.json"), nativeAgentLaunchSchema) : null;
    if (native && !native.ok) {
        await failRun(ctx, runId, { kind: "invalid_result", reason: native.error });
        return ok({ id: runId, status: "failed" });
    }
    const existing = await listProposals(ctx, { run: runId });
    const schemaPath = await writeResultSchema(work);
    const runScope = await ctx.index.get(runId);
    const project = runScope?.projectSlug ?? task.data.projectSlug;
    const servers = await loadWorkspaceMcp(ctx, {
        project,
        agent: runScope?.assigneeSlug ?? undefined,
        runtime: spec.runtime,
    });
    if (!servers.ok) {
        await failRun(ctx, runId, { kind: "invalid_config", reason: servers.error });
        return ok({ id: runId, status: "failed" });
    }
    const mcp = await writeMcpWorkspace(work, mcpEnv(ctx, {
        CRONHOUSE_RUN_ID: runId,
        CRONHOUSE_RUN_ROOT: root,
        CRONHOUSE_PROJECT: project,
    }), servers.data);
    const dump = formatTaskRunDump(dumpFromTask(task.data, runId)) +
        (await listWorkFiles(work)) +
        (await secretBrief(ctx, task.data.projectSlug)) +
        formatResolutions(existing.ok ? existing.data : []) +
        (await priorSessionBrief(ctx, startState));
    const planning = startState.status === "planning" && task.data.subtasks.length === 0;
    let prompt = startState.waitingCheckIn
        ? CHECK_IN_PROMPT
        : planning
            ? `${dump}\n\nThis run is planning. Call runs_setPlan with ordered steps (label, optional skill_slug, notes, optional absorbs_subtask_id). Then continue the first step.`
            : dump;
    let turns = 0;
    let rateLimitRetries = 0;
    let sessionId = startState.nativeSessionId;
    while (turns < TURN_LIMIT) {
        turns += 1;
        const current = await loadRun(ctx, runId);
        if (!current.ok)
            return current;
        if (current.data.run.cancelRequestedAt) {
            return ok({ id: runId, status: current.data.run.status });
        }
        if (current.data.run.status === "paused" || current.data.run.status === "needs_review") {
            return ok({ id: runId, status: current.data.run.status });
        }
        const latestTask = await getTask(ctx, task.data.id);
        if (latestTask.ok) {
            const skill = await stageStepSkill(ctx, work, currentStepSkillSlug(latestTask.data, current.data.run), spec.runtime, Boolean(startState.nativeAgent));
            if (!skill.ok) {
                await failRun(ctx, runId, { kind: "invalid_result", reason: skill.error });
                return ok({ id: runId, status: "failed" });
            }
        }
        const lastMessagePath = path.join(logs, `last-message-${turns}.txt`);
        const turn = await runAdapterTurn(spec, {
            cwd: work,
            model: current.data.run.model,
            prompt,
            resumeSessionId: sessionId,
            lastMessagePath,
            outputSchemaPath: schemaPath,
            mcpConfigPath: mcp.mcpConfigPath,
            mcp: { command: mcp.command, args: mcp.args, env: {} },
            workspaceMcp: mcp.workspaceMcp,
            nativeAgent: native?.data,
            preparedWorkspace: Boolean(startState.nativeAgent),
        }, logs, (event) => {
            void appendJsonl(path.join(root, "events.jsonl"), { at: nowIso(), event });
        });
        if (turn.sessionId)
            sessionId = turn.sessionId;
        // Read again: a person or the agent's own tools may have changed the run during the turn.
        const after = await loadRun(ctx, runId);
        if (!after.ok)
            return after;
        const { file } = after.data;
        const live = { ...after.data.run, nativeSessionId: sessionId, lastHeartbeatAt: nowIso(), resumeRequestedAt: null };
        await persistRun(ctx, live, file);
        if (["cancelled", "failed", "paused"].includes(live.status))
            return ok({ id: runId, status: live.status });
        const open = await listProposals(ctx, { run: runId, status: "open" });
        const already = await listProposals(ctx, { run: runId });
        const hasResolvedAlready = already.ok && already.data.some((p) => p.status === "approved" || p.status === "edited_then_approved");
        if (open.ok && open.data.length) {
            if (hasResolvedAlready) {
                for (const proposal of open.data) {
                    await withdrawProposal(ctx, proposal.id, "already resolved");
                }
            }
            else {
                await persistRun(ctx, { ...live, status: "needs_review", nativeSessionId: sessionId }, file);
                return ok({ id: runId, status: "needs_review" });
            }
        }
        if (!turn.result) {
            const adapterErr = extractAdapterError(turn.stdout) ?? extractAdapterError(turn.stderr);
            if (adapterErr && isRetryableAdapterError(adapterErr) && rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
                rateLimitRetries += 1;
                await new Promise((r) => setTimeout(r, 20_000));
                continue;
            }
            if (task.data.longRunning && turn.exitCode === 0) {
                await persistRun(ctx, { ...live, status: "running", waitingCheckIn: true, lastHeartbeatAt: nowIso() }, file);
                return ok({ id: runId, status: "running" });
            }
            await failRun(ctx, runId, { reason: adapterErr || "No result block", kind: "invalid_result" });
            return ok({ id: runId, status: "failed" });
        }
        const block = turn.result;
        if (block.status === "continue") {
            prompt = block.next_action || "Continue the remaining work.";
            continue;
        }
        if (block.status === "running") {
            await persistRun(ctx, {
                ...live,
                status: "running",
                waitingCheckIn: Boolean(task.data.longRunning),
                lastHeartbeatAt: nowIso(),
            }, file);
            return ok({ id: runId, status: "running" });
        }
        if (block.status === "failure") {
            await failRun(ctx, runId, { reason: block.error || block.message || "failure", kind: "agent_fail" });
            return ok({ id: runId, status: "failed" });
        }
        if (block.outcome?.kind === "proposal") {
            if (block.outcome.proposal_id) {
                await persistRun(ctx, { ...live, status: "needs_review" }, file);
                return ok({ id: runId, status: "needs_review" });
            }
            const created = await createProposal(ctx, {
                runId,
                kind: "html_form",
                requestKey: "proposal",
                prompt: block.message || "Needs a decision",
                payload: { html: proposalHtml(block.message, turn.lastMessage) },
            });
            if (!created.ok)
                return created;
            return ok({ id: runId, status: "needs_review" });
        }
        const listed = await listProposals(ctx, { run: runId });
        const hasResolved = listed.ok && listed.data.some((p) => p.status === "approved" || p.status === "edited_then_approved");
        const afterTask = await getTask(ctx, task.data.id);
        const pendingProposalStep = afterTask.ok &&
            afterTask.data.subtasks.some((s) => s.outcomeKind === "proposal" && s.stepStatus !== "done");
        if (live.status === "planning" && afterTask.ok && afterTask.data.subtasks.length === 0) {
            prompt = "Call runs_setPlan with ordered steps before finishing. Each step needs a label.";
            continue;
        }
        if (pendingProposalStep && !hasResolved) {
            const created = await createProposal(ctx, {
                runId,
                kind: "html_form",
                requestKey: "proposal",
                prompt: block.message || "Needs a decision",
                payload: { html: proposalHtml(block.message, turn.lastMessage) },
            });
            if (!created.ok)
                return created;
            return ok({ id: runId, status: "needs_review" });
        }
        const completionProblem = taskCompletionProblem(block.completion);
        if (completionProblem) {
            prompt = completionProblem;
            continue;
        }
        const reports = block.outcome?.reports ?? [];
        const reportBodies = [];
        const saved = [];
        for (const file of reports) {
            // Paths are relative to output/files, but reports_write returns them relative to the run.
            const relative = file.path.replaceAll("\\", "/").replace(/^output\/files\//, "");
            const inside = resolveInside(path.join(root, "output", "files"), relative);
            try {
                const body = inside.ok ? await readFile(inside.data, "utf8") : "";
                reportBodies.push({ path: file.path, filename: file.filename, body });
                if (inside.ok)
                    saved.push({ path: relative, filename: file.filename });
            }
            catch {
                reportBodies.push({ path: file.path, filename: file.filename, body: "" });
            }
        }
        const review = await reviewSuccessfulTurn(ctx, runId, block, reportBodies);
        if (review.verdict === "continue") {
            prompt = review.nextAction || "Continue the remaining work.";
            continue;
        }
        if (review.verdict === "blocked") {
            await failRun(ctx, runId, { reason: review.reason || "Completion review blocked this run", kind: "agent_fail" });
            return ok({ id: runId, status: "failed" });
        }
        const finished = await completeSuccessfulRun(ctx, runId, {
            summary: block.message ?? undefined,
            files: saved,
        });
        if (!finished.ok)
            return finished;
        return ok({ id: runId, status: "completed" });
    }
    await failRun(ctx, runId, { reason: "Turn limit reached", kind: "turn_limit" });
    return ok({ id: runId, status: "failed" });
}
