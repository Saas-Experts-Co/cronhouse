import { ok } from "./result.js";
import { scopeApi } from "./scope.js";
import { getConfig, setConfigKey, writeConfig } from "./home/config.js";
import { doctor } from "./home/doctor.js";
import { rebuildIndex } from "./index-db/rebuild.js";
import { createUser, getUser, listUsers, removeUser, setUserPassword, updateUser, } from "./objects/users.js";
import { createChannel, getChannel, listChannels, removeChannel, reorderChannels, setChannelNotices, setChannelStages, updateChannel, } from "./objects/channels.js";
import { createTag, getTag, listTags, removeTag, reorderTags, updateTag, } from "./objects/tags.js";
import { createProject, getProject, listProjects, removeProject, updateProject, } from "./objects/projects.js";
import { getProjectAccess, grantProjectAccess, revokeProjectAccess } from "./objects/access.js";
import { getAsset, listAssets, moveAsset, putAsset, removeAsset, setAssetSummary, } from "./objects/assets.js";
import { createAgent, getAgent, listAgents, removeAgent, retireAgent, updateAgent, } from "./objects/agents.js";
import { createSkill, getSkill, inspectSkill, installSkill, listSkills, removeSkill, setSkillEnabled, updateSkill, } from "./objects/skills.js";
import { createTask, duplicateTask, getTask, listTasks, moveNextOccurrence, removeTask, updateTask, } from "./objects/tasks.js";
import { addComment, listComments } from "./objects/comments.js";
import { cancelRun, getRun, listRunEvents, listRuns, retryRun, startRun } from "./runtime/runs.js";
import { failRun, pauseRun, resumeRun, setStep, spawnSubtask } from "./runtime/steps.js";
import { analyzeFailedRun } from "./runtime/failure-analysis.js";
import { approveProposal, createProposal, editProposal, getProposal, listProposals, redoProposal, regenerateProposal, rejectProposal, splitProposalToTask, } from "./runtime/proposals.js";
import { copyReportFiles, getReport, listReports, writeReport } from "./runtime/reports.js";
import { getNotification, listNotifications, markAllNotificationsSeen, markNotificationSeen, } from "./runtime/notifications.js";
import { applyChat, chatHistory, listChats, proposeAgentEdit, recoverOrphanChats, sendChat, startChat, } from "./chat/sessions.js";
import { suggestTaskFromTranscript } from "./chat/suggest-task.js";
import { listRunTranscript } from "./runtime/transcript.js";
import { listRuntimes, runtimeLogin, runtimeStatus } from "./runtime/runtimes.js";
import { scheduleTick } from "./schedule/tick.js";
import { daemonEnsure, daemonStart, daemonStatus, daemonStop } from "./daemon/loop.js";
import { daemonInstall, daemonUninstall } from "./daemon/install.js";
import { startRunWorker } from "./worker/run-worker.js";
import { secretList, secretRemove, secretResolve, secretSet } from "./vault/tinyvault.js";
/** An operator or viewer gets the scoped API. Everyone else gets the full one. */
export function bindApi(ctx) {
    const api = bindFullApi(ctx);
    return ctx.actor && ctx.actor.role !== "owner" ? scopeApi(api, ctx, ctx.actor) : api;
}
function bindFullApi(ctx) {
    return {
        ctx,
        getConfig: (key) => getConfig(ctx.home, key),
        setConfig: (config) => writeConfig(ctx.home, config),
        setConfigKey: (key, value) => setConfigKey(ctx.home, key, value),
        rebuildIndex: () => rebuildIndex(ctx),
        indexStatus: async () => ok(await ctx.index.counts()),
        doctor: () => doctor(ctx),
        users: {
            list: (q) => listUsers(ctx, q),
            get: (id) => getUser(ctx, id),
            create: (input) => createUser(ctx, input),
            update: (id, patch) => updateUser(ctx, id, patch),
            remove: (id, force) => removeUser(ctx, id, force),
            setPassword: (id, password) => setUserPassword(ctx, id, password),
        },
        secrets: {
            list: (opts) => secretList(ctx, opts),
            set: (name, value, opts) => secretSet(ctx, name, value, opts),
            remove: (name, opts) => secretRemove(ctx, name, opts),
            resolve: (name, opts) => secretResolve(ctx, name, opts),
        },
        channels: {
            list: () => listChannels(ctx),
            get: (id) => getChannel(ctx, id),
            create: (input) => createChannel(ctx, input),
            update: (id, patch) => updateChannel(ctx, id, patch),
            setStages: (id, stages) => setChannelStages(ctx, id, stages),
            setNotices: (id, notices) => setChannelNotices(ctx, id, notices),
            reorder: (slugs) => reorderChannels(ctx, slugs),
            remove: (id) => removeChannel(ctx, id),
        },
        tags: {
            list: () => listTags(ctx),
            get: (id) => getTag(ctx, id),
            create: (input) => createTag(ctx, input),
            update: (id, patch) => updateTag(ctx, id, patch),
            reorder: (slugs) => reorderTags(ctx, slugs),
            remove: (id) => removeTag(ctx, id),
        },
        projects: {
            list: () => listProjects(ctx),
            get: (id) => getProject(ctx, id),
            create: (input) => createProject(ctx, input),
            update: (id, patch) => updateProject(ctx, id, patch),
            remove: (id, force) => removeProject(ctx, id, force),
            access: (id) => getProjectAccess(ctx, id),
            grant: (id, input) => grantProjectAccess(ctx, id, input),
            revoke: (id, userSlug) => revokeProjectAccess(ctx, id, userSlug),
        },
        assets: {
            list: (project, prefix) => listAssets(ctx, project, prefix),
            put: (project, rel, file) => putAsset(ctx, project, rel, file),
            get: (project, rel, out) => getAsset(ctx, project, rel, out),
            move: (project, from, to) => moveAsset(ctx, project, from, to),
            remove: (project, rel) => removeAsset(ctx, project, rel),
            setSummary: (project, rel, text) => setAssetSummary(ctx, project, rel, text),
        },
        agents: {
            list: (q) => listAgents(ctx, q),
            get: (id) => getAgent(ctx, id),
            create: (input) => createAgent(ctx, input),
            update: (id, patch) => updateAgent(ctx, id, patch),
            retire: (id) => retireAgent(ctx, id),
            remove: (id, force) => removeAgent(ctx, id, force),
        },
        skills: {
            list: (q) => listSkills(ctx, q),
            get: (id) => getSkill(ctx, id),
            inspect: (id) => inspectSkill(ctx, id),
            create: (input) => createSkill(ctx, input),
            install: (input) => installSkill(ctx, input),
            update: (id, patch) => updateSkill(ctx, id, patch),
            enable: (id) => setSkillEnabled(ctx, id, true),
            disable: (id) => setSkillEnabled(ctx, id, false),
            remove: (id) => removeSkill(ctx, id),
        },
        tasks: {
            list: (q) => listTasks(ctx, q),
            get: (id) => getTask(ctx, id),
            create: (input) => createTask(ctx, input),
            update: (id, input) => updateTask(ctx, id, input),
            duplicate: (id) => duplicateTask(ctx, id),
            moveNext: (id, runAt) => moveNextOccurrence(ctx, id, runAt),
            remove: (id, hard) => removeTask(ctx, id, hard),
            addComment: (id, input) => addComment(ctx, id, input),
            listComments: (id) => listComments(ctx, id),
            spawnSubtask: (input) => spawnSubtask(ctx, input),
        },
        runs: {
            start: (taskId, opts) => startRun(ctx, taskId, opts),
            list: (q) => listRuns(ctx, q),
            get: (id) => getRun(ctx, id),
            events: (id, opts) => listRunEvents(ctx, id, opts),
            logs: (id) => listRunTranscript(ctx, id),
            pause: (id) => pauseRun(ctx, id),
            resume: (id) => resumeRun(ctx, id),
            cancel: (id, reason) => cancelRun(ctx, id, reason),
            retry: (id, opts) => retryRun(ctx, id, opts),
            setStep: (input) => setStep(ctx, input),
            fail: (id, input) => failRun(ctx, id, input),
            analyzeFailure: (id) => analyzeFailedRun(ctx, id),
        },
        reports: {
            list: (q) => listReports(ctx, q),
            get: (id) => getReport(ctx, id),
            write: (input) => writeReport(ctx, input),
            copyFiles: (id, outDir) => copyReportFiles(ctx, id, outDir),
        },
        proposals: {
            list: (q) => listProposals(ctx, q),
            get: (id) => getProposal(ctx, id),
            create: (input) => createProposal(ctx, input),
            regenerate: (id, payload) => regenerateProposal(ctx, id, payload),
            approve: (id, input) => approveProposal(ctx, id, input),
            edit: (id, payload) => editProposal(ctx, id, payload),
            reject: (id, reason) => rejectProposal(ctx, id, reason),
            redo: (id, instructions) => redoProposal(ctx, id, instructions),
            split: (id, input) => splitProposalToTask(ctx, id, input),
        },
        notifications: {
            list: (q) => listNotifications(ctx, q),
            get: (id) => getNotification(ctx, id),
            markSeen: (id) => markNotificationSeen(ctx, id),
            markAllSeen: (user) => markAllNotificationsSeen(ctx, user),
        },
        chat: {
            start: (input) => startChat(ctx, input),
            send: (id, message) => sendChat(ctx, id, message),
            history: (id) => chatHistory(ctx, id),
            list: () => listChats(ctx),
            proposeAgent: (id, patch) => proposeAgentEdit(ctx, id, patch),
            apply: (id) => applyChat(ctx, id),
            suggestTask: (id) => suggestTaskFromTranscript(ctx, id),
            recoverOrphans: () => recoverOrphanChats(ctx),
        },
        runtime: {
            list: () => listRuntimes(ctx),
            login: (runtime) => runtimeLogin(ctx, runtime),
            status: () => runtimeStatus(ctx),
        },
        schedule: {
            tick: () => scheduleTick(ctx),
        },
        daemon: {
            start: (opts) => daemonStart(ctx, opts),
            stop: () => daemonStop(ctx),
            status: () => daemonStatus(ctx),
            ensure: () => daemonEnsure(ctx),
            install: (opts) => daemonInstall(ctx, opts),
            uninstall: () => daemonUninstall(ctx),
        },
        runWorker: {
            start: (runId) => startRunWorker(ctx, runId),
        },
        close: () => ctx.index.close(),
    };
}
