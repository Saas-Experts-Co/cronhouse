import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { newId } from "../ids.js";
import { appendJsonl, ensureDir, readJsonFile, writeJsonFile } from "../json-file.js";
import { chatDir, homePaths } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import { chatSessionSchema, type ChatSession } from "../schemas/chat.js";
import { nowIso } from "../time.js";
import { adapterFor, extractAdapterError, isRetryableAdapterError, runAdapterTurn } from "../adapters/index.js";
import { writeMcpWorkspace } from "../adapters/mcp-launch.js";
import { effectiveProjectRole } from "../objects/access.js";
import { getAgent } from "../objects/agents.js";
import { getTask } from "../objects/tasks.js";
import { loadRun } from "../runtime/store.js";
import { loadNativeDefinition } from "../runtime/agent-defs.js";
import { prepareRuntimeWorkspace } from "../runtime/workspace.js";
import { loadWorkspaceMcp } from "../runtime/workspace-mcp.js";
import { nativeAgentLaunchSchema } from "../schemas/agent.js";

export type ChatMessage = {
  role: "user" | "assistant";
  body: string;
  createdAt: string;
};

export async function startChat(
  ctx: Ctx,
  input: {
    title?: string;
    agent?: string;
    runtime?: "codex" | "claude";
    model?: string;
    task?: string;
    run?: string;
    proposal?: string;
    skill?: string;
    agentSlug?: string;
    plan?: boolean;
  } = {},
): Promise<Result<ChatSession>> {
  const now = nowIso();
  const slug = input.agent ?? input.agentSlug;
  const resolved = slug ? await getAgent(ctx, slug) : null;
  if (resolved && !resolved.ok) return resolved;
  const agent = resolved?.data;
  const runtime = input.runtime ?? (agent?.runtime === "claude" ? "claude" : "codex");
  const selected = agent ? await loadNativeDefinition(homePaths(ctx.home).workspace, agent, runtime) : null;
  if (selected && !selected.ok) return selected;
  let taskId = input.task;
  if (!taskId && input.run) {
    const run = await loadRun(ctx, input.run);
    if (run.ok) taskId = run.data.run.taskId;
  }
  const task = taskId ? await getTask(ctx, taskId) : null;
  const project = task?.ok ? task.data.projectSlug : agent?.projectSlugs[0];
  if (agent && !agent.isGlobal && (!project || !agent.projectSlugs.includes(project))) {
    return err("forbidden", `Agent ${agent.slug} is not available in this project`);
  }
  const session: ChatSession = {
    id: newId(),
    title: input.title ?? null,
    mode: input.plan ? "plan" : "agent",
    userSlug: ctx.actor?.slug ?? null,
    agentSlug: input.agent ?? input.agentSlug ?? null,
    runtime,
    model: input.model ?? selected?.data.model ?? (runtime === "codex" ? "gpt-5.6-luna" : null),
    nativeSessionId: null,
    nativeAgent: selected ? { name: selected.data.launch.name } : undefined,
    preparedWorkspace: true,
    scope: {
      taskId: input.task ?? null,
      runId: input.run ?? null,
      proposalId: input.proposal ?? null,
      agentSlug: input.agentSlug ?? null,
      skillSlug: input.skill ?? null,
    },
    pendingAgentProposal: null,
    createdAt: now,
    updatedAt: now,
  };
  const parsed = chatSessionSchema.safeParse(session);
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const dir = chatDir(ctx.home, parsed.data.id);
  await ensureDir(dir);
  const prepared = await prepareRuntimeWorkspace(ctx, path.join(dir, "work"), {
    runtime, agent, project, selected: selected?.data, channel: task?.ok ? task.data.channelSlug : null,
  });
  if (!prepared.ok) return prepared;
  if (selected) {
    const snapshot = await writeJsonFile(path.join(dir, "native-agent.json"), selected.data.launch);
    if (!snapshot.ok) return snapshot;
  }
  await ensureDir(path.join(dir, "logs"));
  const file = path.join(dir, "session.json");
  await writeJsonFile(file, parsed.data);
  await ctx.index.upsert({
    id: parsed.data.id,
    type: "chat",
    slug: null,
    title: parsed.data.title ?? "chat",
    status: parsed.data.mode,
    projectSlug: null,
    channelSlug: null,
    assigneeKind: parsed.data.agentSlug ? "agent" : "none",
    assigneeSlug: parsed.data.agentSlug,
    path: file,
    updatedAt: now,
    isDeleted: false,
  });
  return ok(parsed.data);
}

export async function getChat(ctx: Ctx, id: string): Promise<Result<ChatSession>> {
  const row = await ctx.index.get(id);
  if (!row || row.type !== "chat") return err("not_found", `Chat not found: ${id}`);
  return readJsonFile(row.path, chatSessionSchema);
}

export async function listChats(ctx: Ctx): Promise<Result<ChatSession[]>> {
  const rows = await ctx.index.list({ type: "chat" });
  const out: ChatSession[] = [];
  for (const row of rows) {
    const rec = await readJsonFile(row.path, chatSessionSchema);
    if (rec.ok) out.push(rec.data);
  }
  return ok(out);
}

function chatPrompt(session: ChatSession, message: string, extras: string[] = []): string {
  const lines = [
    session.mode === "plan"
      ? "Plan mode. Help gather requirements. Do not create, update, or delete tasks, skills, or agents. If asked to add a task, reply with draft JSON only."
      : "Agent mode. Cronhouse tools are bound. When the person asks to add a task, call tasks_create with that exact title. Do not assign an agent. Do not set a repeating schedule. New tasks are unassigned, unscheduled, and aiGenerated. If there is a single non-default project, create the task there.",
    session.scope.runId ? `This session is scoped to run ${session.scope.runId}. Discuss it. Do not mark the task done.` : "",
    session.scope.taskId ? `Scoped task: ${session.scope.taskId}.` : "",
    session.agentSlug ? `Bound agent: ${session.agentSlug}. Agent file writes wait for chat apply.` : "",
    ...extras,
    "",
    "Person:",
    message,
  ];
  return lines.filter((l) => l !== "").join("\n");
}

export async function sendChat(
  ctx: Ctx,
  id: string,
  message: string,
): Promise<Result<{ reply: string }>> {
  const session = await getChat(ctx, id);
  if (!session.ok) return session;
  const dir = chatDir(ctx.home, session.data.id);
  const native = session.data.nativeAgent ? await readJsonFile(path.join(dir, "native-agent.json"), nativeAgentLaunchSchema) : null;
  if (native && !native.ok) return native;
  await ensureDir(path.join(dir, "work"));
  await ensureDir(path.join(dir, "logs"));
  await appendJsonl(path.join(dir, "messages.jsonl"), {
    role: "user",
    body: message,
    createdAt: nowIso(),
  } satisfies ChatMessage);

  const spec = adapterFor(session.data.runtime ?? "codex");
  const lastMessagePath = path.join(dir, "logs", `last-message-${Date.now()}.txt`);
  const env: Record<string, string> = {
    CRONHOUSE_HOME: ctx.home,
    CRONHOUSE_CHAT_ID: session.data.id,
    CRONHOUSE_CHAT_MODE: session.data.mode,
  };
  // The chat's tools act as the person who sent the message, not with full access.
  if (ctx.actor) env.CRONHOUSE_ACTOR = JSON.stringify(ctx.actor);
  if (process.env.CRONHOUSE_TVAULT_BIN || ctx.config.vault.bin) {
    env.CRONHOUSE_TVAULT_BIN = process.env.CRONHOUSE_TVAULT_BIN || ctx.config.vault.bin;
  }
  const extras: string[] = [];
  if (session.data.scope.runId) {
    env.CRONHOUSE_RUN_ID = session.data.scope.runId;
    const row = await ctx.index.get(session.data.scope.runId);
    if (row) env.CRONHOUSE_RUN_ROOT = path.dirname(row.path);
    const { listRunTranscript } = await import("../runtime/transcript.js");
    const transcript = await listRunTranscript(ctx, session.data.scope.runId);
    if (transcript.ok) {
      extras.push(
        "Live run transcript (latest):",
        transcript.data
          .slice(-3)
          .map((e) => `## ${e.source}\n${e.body.slice(-6_000)}`)
          .join("\n\n"),
      );
    }
  }
  if (session.data.scope.taskId && !session.data.scope.runId) {
    const { taskWriterOverlay } = await import("./task-writer.js");
    extras.push(await taskWriterOverlay(ctx, session.data.scope.taskId));
  }
  const { taskId, runId, proposalId } = session.data.scope;
  const references = [taskId, runId, proposalId].filter((id): id is string => id !== null);
  const projects = await Promise.all(references.map(async (id) => (await ctx.index.get(id))?.projectSlug));
  const project = projects.every((slug) => slug === projects[0]) ? projects[0] ?? undefined : undefined;
  if (project) env.CRONHOUSE_PROJECT = project;
  const role = ctx.actor && project ? await effectiveProjectRole(ctx, project) : null;
  const canUseConnectors = session.data.mode === "agent" && (!references.length || Boolean(project))
    && (!ctx.actor || !project || role === "admin" || (Boolean(role) && ctx.actor.role === "operator"));
  const agentSlug = session.data.agentSlug ?? session.data.scope.agentSlug;
  const agent = canUseConnectors && agentSlug ? await getAgent(ctx, agentSlug) : null;
  const scopedAgent = agent?.ok && agent.data.status === "active"
    && (!project || agent.data.isGlobal || agent.data.projectSlugs.includes(project)) ? agent.data.slug : undefined;
  const servers = canUseConnectors ? await loadWorkspaceMcp(ctx, {
    project,
    agent: scopedAgent,
    runtime: spec.runtime,
  }) : ok([]);
  if (!servers.ok) return servers;
  const mcp = await writeMcpWorkspace(path.join(dir, "work"), env, servers.data);
  let turn = await runAdapterTurn(
    spec,
    {
      cwd: path.join(dir, "work"),
      model: session.data.model,
      prompt: chatPrompt(session.data, message, extras),
      resumeSessionId: session.data.nativeSessionId,
      lastMessagePath,
      mcpConfigPath: mcp.mcpConfigPath,
      mcp: { command: mcp.command, args: mcp.args, env: {} },
      workspaceMcp: mcp.workspaceMcp,
      nativeAgent: native?.data,
      preparedWorkspace: session.data.preparedWorkspace,
    },
    path.join(dir, "logs"),
  );
  const adapterErr = extractAdapterError(turn.stdout) ?? extractAdapterError(turn.stderr);
  if (adapterErr && isRetryableAdapterError(adapterErr)) {
    await new Promise((r) => setTimeout(r, 20_000));
    turn = await runAdapterTurn(
      spec,
      {
        cwd: path.join(dir, "work"),
        model: session.data.model,
        prompt: chatPrompt(session.data, message, extras),
        resumeSessionId: session.data.nativeSessionId ?? turn.sessionId,
        lastMessagePath,
        mcpConfigPath: mcp.mcpConfigPath,
        mcp: { command: mcp.command, args: mcp.args, env: {} },
        workspaceMcp: mcp.workspaceMcp,
        nativeAgent: native?.data,
        preparedWorkspace: session.data.preparedWorkspace,
      },
      path.join(dir, "logs"),
    );
  }
  const reply =
    turn.lastMessage.trim() ||
    (turn.result?.message ?? "").trim() ||
    (session.data.mode === "plan"
      ? "Plan mode: I can help gather requirements. I will not write tasks, skills, or agents until you leave plan mode."
      : turn.stdout.trim().slice(0, 4000) || "No reply from the runtime.");

  if (turn.sessionId) {
    const next = { ...session.data, nativeSessionId: turn.sessionId, updatedAt: nowIso() };
    const row = await ctx.index.get(id);
    if (row) await writeJsonFile(row.path, next);
  }

  await appendJsonl(path.join(dir, "messages.jsonl"), {
    role: "assistant",
    body: reply,
    createdAt: nowIso(),
  } satisfies ChatMessage);

  return ok({ reply });
}

export async function chatHistory(ctx: Ctx, id: string): Promise<Result<ChatMessage[]>> {
  const session = await getChat(ctx, id);
  if (!session.ok) return session;
  let raw = "";
  try {
    raw = await readFile(path.join(chatDir(ctx.home, session.data.id), "messages.jsonl"), "utf8");
  } catch {
    return ok([]);
  }
  const out: ChatMessage[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line) as ChatMessage);
    } catch {
      /* skip */
    }
  }
  return ok(out);
}

export async function proposeAgentEdit(
  ctx: Ctx,
  id: string,
  patch: { personality?: string; instructions?: string },
): Promise<Result<ChatSession>> {
  const session = await getChat(ctx, id);
  if (!session.ok) return session;
  const next = {
    ...session.data,
    pendingAgentProposal: patch,
    updatedAt: nowIso(),
  };
  const row = await ctx.index.get(id);
  if (!row) return err("not_found", `Chat not found: ${id}`);
  await writeJsonFile(row.path, next);
  return ok(next);
}

export async function applyChat(ctx: Ctx, id: string): Promise<Result<{ applied: boolean }>> {
  const session = await getChat(ctx, id);
  if (!session.ok) return session;
  if (!session.data.pendingAgentProposal) return ok({ applied: false });
  const patch = session.data.pendingAgentProposal as { personality?: string; instructions?: string };
  const slug = session.data.agentSlug ?? session.data.scope.agentSlug;
  if (slug) {
    const { updateAgent } = await import("../objects/agents.js");
    const updated = await updateAgent(ctx, slug, patch);
    if (!updated.ok) return updated;
  }
  const next = { ...session.data, pendingAgentProposal: null, updatedAt: nowIso() };
  const row = await ctx.index.get(id);
  if (row) await writeJsonFile(row.path, next);
  return ok({ applied: true });
}

export async function recoverOrphanChats(ctx: Ctx): Promise<number> {
  let names: string[] = [];
  try {
    names = await readdir(path.join(ctx.home, "chats"));
  } catch {
    return 0;
  }
  let recovered = 0;
  for (const name of names) {
    const file = path.join(ctx.home, "chats", name, "session.json");
    const rec = await readJsonFile(file, chatSessionSchema);
    if (!rec.ok) continue;
    const existing = await ctx.index.get(rec.data.id);
    if (existing) continue;
    await ctx.index.upsert({
      id: rec.data.id,
      type: "chat",
      slug: null,
      title: rec.data.title ?? "chat",
      status: rec.data.mode,
      projectSlug: null,
      channelSlug: null,
      assigneeKind: rec.data.agentSlug ? "agent" : "none",
      assigneeSlug: rec.data.agentSlug,
      path: file,
      updatedAt: rec.data.updatedAt,
      isDeleted: false,
    });
    recovered += 1;
  }
  return recovered;
}
