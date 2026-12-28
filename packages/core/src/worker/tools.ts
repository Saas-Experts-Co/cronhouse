import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import type { CronhouseApi } from "../api.js";

type ToolDef = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export function workerTools(): ToolDef[] {
  const chat = Boolean(process.env.CRONHOUSE_CHAT_ID);
  const plan = process.env.CRONHOUSE_CHAT_MODE === "plan";
  if (plan) return [];
  const secrets: ToolDef = {
    name: "secrets_resolve",
    description: "Which vault holds a secret. Returns project or workspace. Never returns the value.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        name: { type: "string" },
        project: { type: "string" },
      },
      required: ["name"],
    },
  };
  const chatWrite: ToolDef[] = [
    {
      name: "tasks_create",
      description: "Create a task. New chat tasks are unassigned, unscheduled, and marked aiGenerated.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          project: { type: "string" },
        },
        required: ["title"],
      },
    },
    {
      name: "tasks_update",
      description: "Update an existing task. Cannot assign, set cron, or delete.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          description: { type: "string" },
        },
        required: ["id"],
      },
    },
    {
      name: "skills_create",
      description: "Create a skill from a package directory that contains SKILL.md.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          slug: { type: "string" },
          name: { type: "string" },
          dir: { type: "string" },
        },
        required: ["slug", "name", "dir"],
      },
    },
    {
      name: "skills_update",
      description: "Update skill metadata. Does not silently write agent files.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          name: { type: "string" },
        },
        required: ["id"],
      },
    },
    secrets,
  ];
  if (chat) return chatWrite;
  return [
    {
      name: "runs_setStep",
      description: "Progress update for the current run. Best-effort; ignore errors and continue.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          runId: { type: "string" },
          stepId: { type: "string" },
          activity: { type: "string" },
          percent: { type: "number" },
        },
        required: ["runId", "stepId"],
      },
    },
    {
      name: "tasks_spawnSubtask",
      description: "Append or insert a subtask on the running parent task.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          taskId: { type: "string" },
          runId: { type: "string" },
          title: { type: "string" },
          description: { type: "string" },
          insertBeforeId: { type: "string" },
          outcomeKind: { type: "string", enum: ["proposal", "report"] },
        },
        required: ["title"],
      },
    },
    {
      name: "proposals_create",
      description: "Save a human-in-the-loop proposal and pause the run for review.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          runId: { type: "string" },
          stepId: { type: "string" },
          kind: {
            type: "string",
            enum: ["markdown", "json", "subtask_list", "url_set", "other", "choice_set", "html_form"],
          },
          requestKey: { type: "string" },
          prompt: { type: "string" },
          html: { type: "string" },
          payload: { type: "object" },
        },
        required: ["prompt"],
      },
    },
    {
      name: "proposals_regenerate",
      description: "Replace the payload on an existing proposal after redo.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          id: { type: "string" },
          payload: { type: "object" },
        },
        required: ["id", "payload"],
      },
    },
    {
      name: "reports_write",
      description: "Write a deliverable under the run output/files directory.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          runId: { type: "string" },
          filename: { type: "string" },
          body: { type: "string" },
        },
        required: ["filename", "body"],
      },
    },
    {
      name: "runs_fail",
      description: "Confirm this run cannot proceed. Withdraws open proposals.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          runId: { type: "string" },
          reason: { type: "string" },
          kind: { type: "string" },
        },
        required: ["reason"],
      },
    },
    secrets,
  ];
}

async function defaultProject(api: CronhouseApi): Promise<string> {
  const listed = await api.projects.list();
  if (!listed.ok) return "default";
  const extra = listed.data.filter((p) => p.slug !== "default");
  if (extra.length === 1 && extra[0]) return extra[0].slug;
  return "default";
}

function runIdOf(given?: unknown): string | null {
  if (typeof given === "string" && given.trim()) return given;
  return process.env.CRONHOUSE_RUN_ID || null;
}

export async function dispatchWorkerTool(
  api: CronhouseApi,
  name: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  const envRun = process.env.CRONHOUSE_RUN_ID;
  const envChat = process.env.CRONHOUSE_CHAT_ID;
  if (process.env.CRONHOUSE_CHAT_MODE === "plan") return { ok: false, error: "Plan mode cannot write." };

  if (name === "runs_setStep") {
    const runId = runIdOf(args.runId);
    if (!runId || typeof args.stepId !== "string") return { ok: false, error: "runId and stepId required" };
    const result = await api.runs.setStep({
      runId,
      stepId: args.stepId,
      activity: typeof args.activity === "string" ? args.activity : undefined,
      percent: typeof args.percent === "number" ? args.percent : undefined,
    });
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error };
  }

  if (name === "tasks_spawnSubtask") {
    const runId = runIdOf(args.runId);
    if (!runId) return { ok: false, error: "runId required" };
    const loaded = await api.runs.get(runId);
    if (!loaded.ok) return { ok: false, error: loaded.error };
    const taskId = typeof args.taskId === "string" ? args.taskId : loaded.data.taskId;
    const result = await api.tasks.spawnSubtask({
      taskId,
      runId,
      title: String(args.title ?? ""),
      description: typeof args.description === "string" ? args.description : undefined,
      insertBeforeId: typeof args.insertBeforeId === "string" ? args.insertBeforeId : undefined,
      outcomeKind: args.outcomeKind === "proposal" || args.outcomeKind === "report" ? args.outcomeKind : undefined,
    });
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error };
  }

  if (name === "proposals_create") {
    const runId = runIdOf(args.runId);
    if (!runId) return { ok: false, error: "runId required" };
    const payload: Record<string, unknown> =
      args.payload && typeof args.payload === "object" ? { ...(args.payload as Record<string, unknown>) } : {};
    if (typeof args.html === "string") payload.html = args.html;
    if (!payload.html) payload.html = `<p>${String(args.prompt ?? "")}</p>`;
    const result = await api.proposals.create({
      runId,
      stepId: typeof args.stepId === "string" ? args.stepId : undefined,
      kind: (typeof args.kind === "string" ? args.kind : "html_form") as
        | "markdown"
        | "json"
        | "subtask_list"
        | "url_set"
        | "other"
        | "choice_set"
        | "html_form",
      requestKey: typeof args.requestKey === "string" ? args.requestKey : "proposal",
      prompt: String(args.prompt ?? "Needs a decision"),
      payload,
    });
    return result.ok ? { ok: true, data: { id: result.data.id, status: result.data.status } } : { ok: false, error: result.error };
  }

  if (name === "proposals_regenerate") {
    if (typeof args.id !== "string") return { ok: false, error: "id required" };
    const result = await api.proposals.regenerate(args.id, (args.payload as Record<string, unknown>) ?? {});
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error };
  }

  if (name === "reports_write") {
    const root = process.env.CRONHOUSE_RUN_ROOT;
    if (!root) return { ok: false, error: "run root is not set" };
    const filename = path.basename(String(args.filename ?? ""));
    if (!filename) return { ok: false, error: "invalid filename" };
    const dest = path.join(root, "output", "files", filename);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, String(args.body ?? ""), "utf8");
    return { ok: true, data: { path: `output/files/${filename}`, filename } };
  }

  if (name === "runs_fail") {
    const runId = runIdOf(args.runId) ?? envRun;
    if (!runId) return { ok: false, error: "runId required" };
    const result = await api.runs.fail(runId, {
      reason: String(args.reason ?? "agent failed the run"),
      kind: typeof args.kind === "string" ? args.kind : undefined,
    });
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error };
  }

  if (name === "secrets_resolve") {
    const secretName = String(args.name ?? "");
    let project = typeof args.project === "string" ? args.project : process.env.CRONHOUSE_PROJECT;
    if (!project && envRun) {
      const run = await api.runs.get(envRun);
      if (run.ok) {
        const task = await api.tasks.get(run.data.taskId);
        if (task.ok) project = task.data.projectSlug;
      }
    }
    const result = await api.secrets.resolve(secretName, { project, show: false });
    return result.ok ? { ok: true, data: { found: result.data.found } } : { ok: false, error: result.error };
  }

  if (name === "tasks_create") {
    if (!envChat) return { ok: false, error: "tasks_create is only bound on chat" };
    const project = typeof args.project === "string" ? args.project : await defaultProject(api);
    const result = await api.tasks.create({
      title: String(args.title ?? ""),
      project,
      body: {
        description: typeof args.description === "string" ? args.description : null,
        aiGenerated: true,
      },
    });
    return result.ok
      ? { ok: true, data: { id: result.data.id, title: result.data.title, projectSlug: result.data.projectSlug } }
      : { ok: false, error: result.error };
  }

  if (name === "tasks_update") {
    if (!envChat) return { ok: false, error: "tasks_update is only bound on chat" };
    if (typeof args.id !== "string") return { ok: false, error: "id required" };
    const result = await api.tasks.update(args.id, {
      title: typeof args.title === "string" ? args.title : undefined,
      body: typeof args.description === "string" ? { description: args.description } : undefined,
    });
    return result.ok ? { ok: true, data: { id: result.data.id, title: result.data.title } } : { ok: false, error: result.error };
  }

  if (name === "skills_create") {
    if (!envChat) return { ok: false, error: "skills_create is only bound on chat" };
    const result = await api.skills.create({
      slug: String(args.slug ?? ""),
      name: String(args.name ?? ""),
      dir: String(args.dir ?? ""),
    });
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error };
  }

  if (name === "skills_update") {
    if (!envChat) return { ok: false, error: "skills_update is only bound on chat" };
    if (typeof args.id !== "string") return { ok: false, error: "id required" };
    const result = await api.skills.update(args.id, {
      name: typeof args.name === "string" ? args.name : undefined,
    });
    return result.ok ? { ok: true, data: result.data } : { ok: false, error: result.error };
  }

  return { ok: false, error: `Unknown tool: ${name}` };
}
