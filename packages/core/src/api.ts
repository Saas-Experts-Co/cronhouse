import type { Ctx } from "./context.js";
import { ok, type Result } from "./result.js";
import { scopeApi } from "./scope.js";
import { getConfig, setConfigKey, writeConfig } from "./home/config.js";
import { doctor } from "./home/doctor.js";
import { rebuildIndex } from "./index-db/rebuild.js";
import {
  createUser,
  getUser,
  listUsers,
  removeUser,
  setUserPassword,
  updateUser,
} from "./objects/users.js";
import {
  createChannel,
  getChannel,
  listChannels,
  removeChannel,
  reorderChannels,
  setChannelNotices,
  setChannelStages,
  updateChannel,
} from "./objects/channels.js";
import {
  createTag,
  getTag,
  listTags,
  removeTag,
  reorderTags,
  updateTag,
} from "./objects/tags.js";
import {
  createProject,
  getProject,
  listProjects,
  removeProject,
  updateProject,
} from "./objects/projects.js";
import { getProjectAccess, grantProjectAccess, revokeProjectAccess } from "./objects/access.js";
import {
  getAsset,
  listAssets,
  moveAsset,
  putAsset,
  removeAsset,
  setAssetSummary,
} from "./objects/assets.js";
import {
  createAgent,
  getAgent,
  listAgents,
  removeAgent,
  retireAgent,
  updateAgent,
} from "./objects/agents.js";
import {
  createSkill,
  getSkill,
  inspectSkill,
  installSkill,
  listSkills,
  removeSkill,
  setSkillEnabled,
  updateSkill,
} from "./objects/skills.js";
import {
  createTask,
  duplicateTask,
  getTask,
  listTasks,
  moveNextOccurrence,
  removeTask,
  updateTask,
} from "./objects/tasks.js";
import { addComment, listComments } from "./objects/comments.js";
import { cancelRun, getRun, listRunEvents, listRuns, retryRun, startRun } from "./runtime/runs.js";
import { pruneExpiredRuns } from "./runtime/run-retention.js";
import { failRun, pauseRun, resumeRun, setStep, spawnSubtask } from "./runtime/steps.js";
import { analyzeFailedRun } from "./runtime/failure-analysis.js";
import {
  approveProposal,
  createProposal,
  editProposal,
  getProposal,
  listProposals,
  redoProposal,
  regenerateProposal,
  rejectProposal,
  splitProposalToTask,
} from "./runtime/proposals.js";
import { copyReportFiles, getReport, listReports, writeReport } from "./runtime/reports.js";
import {
  getNotification,
  listNotifications,
  markAllNotificationsSeen,
  markNotificationSeen,
} from "./runtime/notifications.js";
import {
  applyChat,
  chatHistory,
  listChats,
  proposeAgentEdit,
  recoverOrphanChats,
  sendChat,
  startChat,
} from "./chat/sessions.js";
import { suggestTaskFromTranscript } from "./chat/suggest-task.js";
import { listRunTranscript } from "./runtime/transcript.js";
import { listRuntimes, runtimeLogin, runtimeStatus } from "./runtime/runtimes.js";
import { scheduleTick } from "./schedule/tick.js";
import { daemonEnsure, daemonStart, daemonStatus, daemonStop } from "./daemon/loop.js";
import { daemonInstall, daemonUninstall } from "./daemon/install.js";
import { startRunWorker } from "./worker/run-worker.js";
import { secretList, secretRemove, secretResolve, secretSet } from "./vault/tinyvault.js";

/** An operator or viewer gets the scoped API. Everyone else gets the full one. */
export function bindApi(ctx: Ctx): CronhouseApi {
  const api = bindFullApi(ctx);
  return ctx.actor && ctx.actor.role !== "owner" ? scopeApi(api, ctx, ctx.actor) : api;
}

function bindFullApi(ctx: Ctx) {
  return {
    ctx,
    getConfig: (key?: string) => getConfig(ctx.home, key),
    setConfig: (config: typeof ctx.config) => writeConfig(ctx.home, config),
    setConfigKey: (key: string, value: string) => setConfigKey(ctx.home, key, value),
    rebuildIndex: () => rebuildIndex(ctx),
    indexStatus: async (): Promise<Result<Record<string, number>>> => ok(await ctx.index.counts()),
    doctor: () => doctor(ctx),
    users: {
      list: (q?: Parameters<typeof listUsers>[1]) => listUsers(ctx, q),
      get: (id: string) => getUser(ctx, id),
      create: (input: Parameters<typeof createUser>[1]) => createUser(ctx, input),
      update: (id: string, patch: Parameters<typeof updateUser>[2]) => updateUser(ctx, id, patch),
      remove: (id: string, force?: boolean) => removeUser(ctx, id, force),
      setPassword: (id: string, password: string) => setUserPassword(ctx, id, password),
    },
    secrets: {
      list: (opts?: Parameters<typeof secretList>[1]) => secretList(ctx, opts),
      set: (name: string, value: string, opts?: Parameters<typeof secretSet>[3]) =>
        secretSet(ctx, name, value, opts),
      remove: (name: string, opts?: Parameters<typeof secretRemove>[2]) => secretRemove(ctx, name, opts),
      resolve: (name: string, opts?: Parameters<typeof secretResolve>[2]) => secretResolve(ctx, name, opts),
    },
    channels: {
      list: () => listChannels(ctx),
      get: (id: string) => getChannel(ctx, id),
      create: (input: Parameters<typeof createChannel>[1]) => createChannel(ctx, input),
      update: (id: string, patch: Parameters<typeof updateChannel>[2]) => updateChannel(ctx, id, patch),
      setStages: (id: string, stages: Parameters<typeof setChannelStages>[2]) =>
        setChannelStages(ctx, id, stages),
      setNotices: (id: string, notices: Parameters<typeof setChannelNotices>[2]) =>
        setChannelNotices(ctx, id, notices),
      reorder: (slugs: string[]) => reorderChannels(ctx, slugs),
      remove: (id: string) => removeChannel(ctx, id),
    },
    tags: {
      list: () => listTags(ctx),
      get: (id: string) => getTag(ctx, id),
      create: (input: Parameters<typeof createTag>[1]) => createTag(ctx, input),
      update: (id: string, patch: Parameters<typeof updateTag>[2]) => updateTag(ctx, id, patch),
      reorder: (slugs: string[]) => reorderTags(ctx, slugs),
      remove: (id: string) => removeTag(ctx, id),
    },
    projects: {
      list: () => listProjects(ctx),
      get: (id: string) => getProject(ctx, id),
      create: (input: Parameters<typeof createProject>[1]) => createProject(ctx, input),
      update: (id: string, patch: Parameters<typeof updateProject>[2]) => updateProject(ctx, id, patch),
      remove: (id: string, force?: boolean) => removeProject(ctx, id, force),
      access: (id: string) => getProjectAccess(ctx, id),
      grant: (id: string, input: Parameters<typeof grantProjectAccess>[2]) => grantProjectAccess(ctx, id, input),
      revoke: (id: string, userSlug: string) => revokeProjectAccess(ctx, id, userSlug),
    },
    assets: {
      list: (project: string, prefix?: string) => listAssets(ctx, project, prefix),
      put: (project: string, rel: string, file: string) => putAsset(ctx, project, rel, file),
      get: (project: string, rel: string, out?: string) => getAsset(ctx, project, rel, out),
      move: (project: string, from: string, to: string) => moveAsset(ctx, project, from, to),
      remove: (project: string, rel: string) => removeAsset(ctx, project, rel),
      setSummary: (project: string, rel: string, text: string) => setAssetSummary(ctx, project, rel, text),
    },
    agents: {
      list: (q?: Parameters<typeof listAgents>[1]) => listAgents(ctx, q),
      get: (id: string) => getAgent(ctx, id),
      create: (input: Parameters<typeof createAgent>[1]) => createAgent(ctx, input),
      update: (id: string, patch: Parameters<typeof updateAgent>[2]) => updateAgent(ctx, id, patch),
      retire: (id: string) => retireAgent(ctx, id),
      remove: (id: string, force?: boolean) => removeAgent(ctx, id, force),
    },
    skills: {
      list: (q?: Parameters<typeof listSkills>[1]) => listSkills(ctx, q),
      get: (id: string) => getSkill(ctx, id),
      inspect: (id: string) => inspectSkill(ctx, id),
      create: (input: Parameters<typeof createSkill>[1]) => createSkill(ctx, input),
      install: (input: Parameters<typeof installSkill>[1]) => installSkill(ctx, input),
      update: (id: string, patch: Parameters<typeof updateSkill>[2]) => updateSkill(ctx, id, patch),
      enable: (id: string) => setSkillEnabled(ctx, id, true),
      disable: (id: string) => setSkillEnabled(ctx, id, false),
      remove: (id: string) => removeSkill(ctx, id),
    },
    tasks: {
      list: (q?: Parameters<typeof listTasks>[1]) => listTasks(ctx, q),
      get: (id: string) => getTask(ctx, id),
      create: (input: Parameters<typeof createTask>[1]) => createTask(ctx, input),
      update: (id: string, input: Parameters<typeof updateTask>[2]) => updateTask(ctx, id, input),
      duplicate: (id: string) => duplicateTask(ctx, id),
      moveNext: (id: string, runAt: string) => moveNextOccurrence(ctx, id, runAt),
      remove: (id: string, hard?: boolean) => removeTask(ctx, id, hard),
      addComment: (id: string, input: Parameters<typeof addComment>[2]) => addComment(ctx, id, input),
      listComments: (id: string) => listComments(ctx, id),
      spawnSubtask: (input: Parameters<typeof spawnSubtask>[1]) => spawnSubtask(ctx, input),
    },
    runs: {
      start: (taskId: string, opts?: Parameters<typeof startRun>[2]) => startRun(ctx, taskId, opts),
      list: (q?: Parameters<typeof listRuns>[1]) => listRuns(ctx, q),
      get: (id: string) => getRun(ctx, id),
      events: (id: string, opts?: Parameters<typeof listRunEvents>[2]) => listRunEvents(ctx, id, opts),
      logs: (id: string) => listRunTranscript(ctx, id),
      pause: (id: string) => pauseRun(ctx, id),
      resume: (id: string) => resumeRun(ctx, id),
      cancel: (id: string, reason?: string) => cancelRun(ctx, id, reason),
      retry: (id: string, opts?: Parameters<typeof retryRun>[2]) => retryRun(ctx, id, opts),
      pruneExpired: () => pruneExpiredRuns(ctx),
      setStep: (input: Parameters<typeof setStep>[1]) => setStep(ctx, input),
      fail: (id: string, input?: Parameters<typeof failRun>[2]) => failRun(ctx, id, input),
      analyzeFailure: (id: string) => analyzeFailedRun(ctx, id),
    },
    reports: {
      list: (q?: Parameters<typeof listReports>[1]) => listReports(ctx, q),
      get: (id: string) => getReport(ctx, id),
      write: (input: Parameters<typeof writeReport>[1]) => writeReport(ctx, input),
      copyFiles: (id: string, outDir: string) => copyReportFiles(ctx, id, outDir),
    },
    proposals: {
      list: (q?: Parameters<typeof listProposals>[1]) => listProposals(ctx, q),
      get: (id: string) => getProposal(ctx, id),
      create: (input: Parameters<typeof createProposal>[1]) => createProposal(ctx, input),
      regenerate: (id: string, payload: Record<string, unknown>) => regenerateProposal(ctx, id, payload),
      approve: (id: string, input?: Parameters<typeof approveProposal>[2]) => approveProposal(ctx, id, input),
      edit: (id: string, payload: Record<string, unknown>) => editProposal(ctx, id, payload),
      reject: (id: string, reason?: string) => rejectProposal(ctx, id, reason),
      redo: (id: string, instructions: string) => redoProposal(ctx, id, instructions),
      split: (id: string, input?: Parameters<typeof splitProposalToTask>[2]) => splitProposalToTask(ctx, id, input),
    },
    notifications: {
      list: (q?: Parameters<typeof listNotifications>[1]) => listNotifications(ctx, q),
      get: (id: string) => getNotification(ctx, id),
      markSeen: (id: string) => markNotificationSeen(ctx, id),
      markAllSeen: (user?: string) => markAllNotificationsSeen(ctx, user),
    },
    chat: {
      start: (input?: Parameters<typeof startChat>[1]) => startChat(ctx, input),
      send: (id: string, message: string) => sendChat(ctx, id, message),
      history: (id: string) => chatHistory(ctx, id),
      list: () => listChats(ctx),
      proposeAgent: (id: string, patch: Parameters<typeof proposeAgentEdit>[2]) => proposeAgentEdit(ctx, id, patch),
      apply: (id: string) => applyChat(ctx, id),
      suggestTask: (id: string) => suggestTaskFromTranscript(ctx, id),
      recoverOrphans: () => recoverOrphanChats(ctx),
    },
    runtime: {
      list: () => listRuntimes(ctx),
      login: (runtime: "codex" | "claude") => runtimeLogin(ctx, runtime),
      status: () => runtimeStatus(ctx),
    },
    schedule: {
      tick: () => scheduleTick(ctx),
    },
    daemon: {
      start: (opts?: Parameters<typeof daemonStart>[1]) => daemonStart(ctx, opts),
      stop: () => daemonStop(ctx),
      status: () => daemonStatus(ctx),
      ensure: () => daemonEnsure(ctx),
      install: (opts?: Parameters<typeof daemonInstall>[1]) => daemonInstall(ctx, opts),
      uninstall: () => daemonUninstall(ctx),
    },
    runWorker: {
      start: (runId: string) => startRunWorker(ctx, runId),
    },
    close: () => ctx.index.close(),
  };
}

export type CronhouseApi = ReturnType<typeof bindFullApi>;
