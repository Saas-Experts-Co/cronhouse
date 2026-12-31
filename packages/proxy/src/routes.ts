import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { err, slugSchema, type CronhouseApi, type Result } from "@cronhouse/core";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { unzipTo, zipDir } from "./zip.js";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type Call<Q, B> = {
  api: CronhouseApi;
  id: string;
  param: (name: string) => string;
  query: Q;
  body: B;
  c: Context;
  /** False once the caller signs out, is disabled, or loses access. Long responses check it. */
  stillSignedIn: () => Promise<boolean>;
};

export type Route = {
  method: Method;
  path: string;
  /** The CLI leaf this route serves. */
  cli: string;
  query?: z.ZodTypeAny;
  body?: z.ZodTypeAny;
  run: (call: Call<any, any>) => Promise<Result<unknown> | Response>;
};

function route<Q extends z.ZodTypeAny = z.ZodUndefined, B extends z.ZodTypeAny = z.ZodUndefined>(
  method: Method,
  routePath: string,
  cli: string,
  run: (call: Call<z.output<Q>, z.output<B>>) => Promise<Result<unknown> | Response>,
  input: { query?: Q; body?: B } = {},
): Route {
  return { method, path: routePath, cli, run, ...input };
}

const text = z.string();
const opt = z.string().optional();
const flag = z.enum(["true", "false"]).transform((v) => v === "true").optional();
const bool = z.boolean().optional();
const record = z.record(z.string(), z.unknown());
const q = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();
const role = z.enum(["owner", "operator", "viewer"]);
const runtime = z.enum(["codex", "claude"]);

const taskFields = {
  title: opt,
  project: opt,
  channel: opt,
  assignUser: opt,
  assignAgent: opt,
  due: opt,
  cron: opt,
  tz: opt,
  body: record.optional(),
};

const TERMINAL = ["completed", "failed", "cancelled"];
const EVENT_POLL_MS = 1_000;
const eventCursor = z.coerce.number().int().nonnegative();

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cronhouse-upload-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function download(body: Uint8Array, type = "application/octet-stream"): Response {
  return new Response(new Uint8Array(body), {
    headers: { "content-type": type, "content-disposition": "attachment", "x-content-type-options": "nosniff" },
  });
}

async function upload(c: Context): Promise<{ file: File; fields: Record<string, string> } | null> {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form || !(file instanceof File)) return null;
  const fields: Record<string, string> = {};
  for (const [key, value] of form.entries()) if (typeof value === "string") fields[key] = value;
  return { file, fields };
}

const scopeQuery = { project: opt, global: flag };
const skillFields = z
  .object({ slug: slugSchema, name: text.min(1), runtimes: opt, agent: opt, channel: opt })
  .strict();

export const ROUTES: Route[] = [
  // home
  route("GET", "/v1/config", "config get", ({ api, query }) => api.getConfig(query.key), { query: q({ key: opt }) }),
  route("PUT", "/v1/config", "config set", ({ api, body }) => api.setConfigKey(body.key, body.value), {
    body: q({ key: text, value: text }),
  }),
  route("GET", "/v1/doctor", "doctor", ({ api }) => api.doctor()),
  route("POST", "/v1/index/rebuild", "index rebuild", ({ api }) => api.rebuildIndex()),
  route("GET", "/v1/index/status", "index status", ({ api }) => api.indexStatus()),

  // user
  route("GET", "/v1/users", "user list", ({ api, query }) => api.users.list(query), {
    query: q({ role: role.optional(), disabled: flag }),
  }),
  route("GET", "/v1/users/:id", "user get", ({ api, id }) => api.users.get(id)),
  route("POST", "/v1/users", "user create", ({ api, body }) => api.users.create(body), {
    body: q({ email: text, slug: slugSchema, name: opt, role: role.optional(), avatarUrl: opt, password: opt }),
  }),
  route("PATCH", "/v1/users/:id", "user update", ({ api, id, body }) => api.users.update(id, body), {
    body: q({ email: opt, name: opt, role: role.optional(), avatarUrl: opt, disabled: bool }),
  }),
  route("DELETE", "/v1/users/:id", "user delete", ({ api, id, query }) => api.users.remove(id, query.force), {
    query: q({ force: flag }),
  }),
  route("POST", "/v1/users/:id/password", "user passwd", ({ api, id, body }) => api.users.setPassword(id, body.password), {
    body: q({ password: text }),
  }),

  // secret
  route("GET", "/v1/secrets", "secret list", ({ api, query }) => api.secrets.list(query), {
    query: q({ ...scopeQuery, prefix: opt }),
  }),
  route(
    "PUT",
    "/v1/secrets/:id",
    "secret set",
    ({ api, id, body }) => api.secrets.set(id, body.value, { project: body.project, global: body.global }),
    { body: q({ value: text, project: opt, global: bool }) },
  ),
  route("DELETE", "/v1/secrets/:id", "secret delete", ({ api, id, query }) => api.secrets.remove(id, query), {
    query: q(scopeQuery),
  }),
  route("GET", "/v1/secrets/:id", "secret resolve", ({ api, id, query }) => api.secrets.resolve(id, query), {
    query: q({ project: opt, show: flag }),
  }),

  // channel
  route("GET", "/v1/channels", "channel list", ({ api }) => api.channels.list()),
  route("POST", "/v1/channels/reorder", "channel reorder", ({ api, body }) => api.channels.reorder(body.slugs), {
    body: q({ slugs: z.array(text) }),
  }),
  route("GET", "/v1/channels/:id", "channel get", ({ api, id }) => api.channels.get(id)),
  route("POST", "/v1/channels", "channel create", ({ api, body }) => api.channels.create(body), {
    body: q({ slug: slugSchema, label: text, colorHex: opt, sortOrder: z.number().optional() }),
  }),
  route("PATCH", "/v1/channels/:id", "channel update", ({ api, id, body }) => api.channels.update(id, body), {
    body: q({ label: opt, colorHex: opt, avatarUrl: opt, sortOrder: z.number().optional() }),
  }),
  route(
    "PUT",
    "/v1/channels/:id/stages",
    "channel stages set",
    ({ api, id, body }) => api.channels.setStages(id, body.stages as never),
    { body: q({ stages: z.array(record) }) },
  ),
  route(
    "PUT",
    "/v1/channels/:id/notices",
    "channel notices set",
    ({ api, id, body }) => api.channels.setNotices(id, body.notices as never),
    { body: q({ notices: record }) },
  ),
  route("DELETE", "/v1/channels/:id", "channel delete", ({ api, id }) => api.channels.remove(id)),

  // tag
  route("GET", "/v1/tags", "tag list", ({ api }) => api.tags.list()),
  route("POST", "/v1/tags/reorder", "tag reorder", ({ api, body }) => api.tags.reorder(body.slugs), {
    body: q({ slugs: z.array(text) }),
  }),
  route("GET", "/v1/tags/:id", "tag get", ({ api, id }) => api.tags.get(id)),
  route("POST", "/v1/tags", "tag create", ({ api, body }) => api.tags.create(body), {
    body: q({ slug: slugSchema, label: text, sortOrder: z.number().optional() }),
  }),
  route("PATCH", "/v1/tags/:id", "tag update", ({ api, id, body }) => api.tags.update(id, body), {
    body: q({ label: opt, sortOrder: z.number().optional() }),
  }),
  route("DELETE", "/v1/tags/:id", "tag delete", ({ api, id }) => api.tags.remove(id)),

  // project
  route("GET", "/v1/projects", "project list", ({ api }) => api.projects.list()),
  route("GET", "/v1/projects/:id", "project get", ({ api, id }) => api.projects.get(id)),
  route("POST", "/v1/projects", "project create", ({ api, body }) => api.projects.create(body), {
    body: q({ name: text, slug: slugSchema, website: opt, description: opt }),
  }),
  route("PATCH", "/v1/projects/:id", "project update", ({ api, id, body }) => api.projects.update(id, body), {
    body: q({
      name: opt,
      website: opt,
      websiteRepositoryUrl: opt,
      description: opt,
      instructionsMarkdown: opt,
      sitemapUrl: opt,
      sortOrder: z.number().optional(),
    }),
  }),
  route("DELETE", "/v1/projects/:id", "project delete", ({ api, id, query }) => api.projects.remove(id, query.force), {
    query: q({ force: flag }),
  }),
  route("GET", "/v1/projects/:id/access", "project access", ({ api, id }) => api.projects.access(id)),
  route("POST", "/v1/projects/:id/grants", "project grant", ({ api, id, body }) => api.projects.grant(id, body), {
    body: q({ slug: text, role: z.enum(["member", "admin"]).optional() }),
  }),
  route("DELETE", "/v1/projects/:id/grants/:slug", "project revoke", ({ api, id, param }) =>
    api.projects.revoke(id, param("slug")),
  ),

  // asset
  route("GET", "/v1/projects/:id/assets", "asset list", ({ api, id, query }) => api.assets.list(id, query.prefix), {
    query: q({ prefix: opt }),
  }),
  route(
    "PUT",
    "/v1/projects/:id/assets/file",
    "asset put",
    async ({ api, id, query, c }) => {
      const sent = await upload(c);
      if (!sent) return err("invalid_object", "Send the file as multipart form data in a field named file");
      return withTempDir(async (dir) => {
        const temp = path.join(dir, "upload");
        await writeFile(temp, new Uint8Array(await sent.file.arrayBuffer()));
        return api.assets.put(id, query.path, temp);
      });
    },
    { query: q({ path: text }) },
  ),
  route(
    "GET",
    "/v1/projects/:id/assets/file",
    "asset get",
    async ({ api, id, query }) => {
      const found = await api.assets.get(id, query.path);
      if (!found.ok || query.locate) return found;
      return download(await readFile(found.data.path));
    },
    { query: q({ path: text, locate: flag }) },
  ),
  route("POST", "/v1/projects/:id/assets/move", "asset mv", ({ api, id, body }) => api.assets.move(id, body.from, body.to), {
    body: q({ from: text, to: text }),
  }),
  route("DELETE", "/v1/projects/:id/assets/file", "asset rm", ({ api, id, query }) => api.assets.remove(id, query.path), {
    query: q({ path: text }),
  }),
  route(
    "PUT",
    "/v1/projects/:id/assets/summary",
    "asset summary set",
    ({ api, id, body }) => api.assets.setSummary(id, body.path, body.text),
    { body: q({ path: text, text }) },
  ),

  // agent
  route("GET", "/v1/agents", "agent list", ({ api, query }) => api.agents.list(query), {
    query: q({ runtime: opt, status: opt, project: opt }),
  }),
  route("GET", "/v1/agents/:id", "agent get", ({ api, id }) => api.agents.get(id)),
  route("POST", "/v1/agents", "agent create", ({ api, body }) => api.agents.create(body), {
    body: q({
      name: text,
      slug: slugSchema,
      runtime: z.enum(["codex", "claude", "both"]),
      model: opt,
      description: opt,
      instructions: opt,
      codexDefinition: opt,
      claudeDefinition: opt,
      global: bool,
      project: opt,
    }),
  }),
  route("PATCH", "/v1/agents/:id", "agent update", ({ api, id, body }) => api.agents.update(id, body), {
    body: q({ name: opt, model: opt, description: opt }),
  }),
  route("POST", "/v1/agents/:id/retire", "agent retire", ({ api, id }) => api.agents.retire(id)),
  route("DELETE", "/v1/agents/:id", "agent delete", ({ api, id, query }) => api.agents.remove(id, query.force), {
    query: q({ force: flag }),
  }),

  // skill
  route("GET", "/v1/skills", "skill list", ({ api, query }) => api.skills.list(query), {
    query: q({ enabled: flag, agent: opt, runtime: opt }),
  }),
  route("GET", "/v1/skills/:id", "skill get", ({ api, id }) => api.skills.get(id)),
  route("GET", "/v1/skills/:id/inspect", "skill inspect", ({ api, id }) => api.skills.inspect(id)),
  route("POST", "/v1/skills", "skill create", async ({ api, c }) => {
    const sent = await upload(c);
    if (!sent) return err("invalid_object", "Send the skill folder as a zip in a field named file");
    const fields = skillFields.safeParse(sent.fields);
    if (!fields.success) return err("invalid_object", fields.error.message);
    const runtimes = z.array(runtime).optional().safeParse(fields.data.runtimes?.split(","));
    if (!runtimes.success) return err("invalid_object", runtimes.error.message);
    return withTempDir(async (dir) => {
      const unpacked = await unzipTo(new Uint8Array(await sent.file.arrayBuffer()), dir);
      if (!unpacked.ok) return unpacked;
      return api.skills.create({ ...fields.data, runtimes: runtimes.data, dir });
    });
  }),
  route("POST", "/v1/skills/:id/enable", "skill enable", ({ api, id }) => api.skills.enable(id)),
  route("POST", "/v1/skills/:id/disable", "skill disable", ({ api, id }) => api.skills.disable(id)),
  route("DELETE", "/v1/skills/:id", "skill delete", ({ api, id }) => api.skills.remove(id)),

  // task
  route("GET", "/v1/tasks", "task list", ({ api, query }) => api.tasks.list(query), {
    query: q({
      status: opt,
      project: opt,
      channel: opt,
      tag: opt,
      assignee: opt,
      search: opt,
      recurring: flag,
      includeDeleted: flag,
    }),
  }),
  route("GET", "/v1/tasks/:id", "task get", ({ api, id }) => api.tasks.get(id)),
  route("POST", "/v1/tasks", "task create", ({ api, body }) => api.tasks.create(body as never), { body: q(taskFields) }),
  route("PATCH", "/v1/tasks/:id", "task update", ({ api, id, body }) => api.tasks.update(id, body as never), {
    body: q({
      ...taskFields,
      status: z.enum(["todo", "in_progress", "needs_review", "done"]).optional(),
      stage: opt,
      pauseRepeat: bool,
      resumeRepeat: bool,
      skipNext: bool,
      replaceSubtasks: bool,
    }),
  }),
  route("POST", "/v1/tasks/:id/duplicate", "task duplicate", ({ api, id }) => api.tasks.duplicate(id)),
  route("POST", "/v1/tasks/:id/move-next", "task move-next", ({ api, id, body }) => api.tasks.moveNext(id, body.at), {
    body: q({ at: text }),
  }),
  route("DELETE", "/v1/tasks/:id", "task delete", ({ api, id, query }) => api.tasks.remove(id, query.hard), {
    query: q({ hard: flag }),
  }),
  route("POST", "/v1/tasks/:id/comments", "task comment add", ({ api, id, body }) => api.tasks.addComment(id, body), {
    body: q({ body: text }),
  }),
  route("GET", "/v1/tasks/:id/comments", "task comment list", ({ api, id }) => api.tasks.listComments(id)),
  route(
    "POST",
    "/v1/tasks/:id/runs",
    "task run",
    // The daemon's loop drives the run. This only starts it, like `task run --detach`.
    ({ api, id, body }) => api.runs.start(id, { ...body, detach: true }),
    { body: q({ model: opt, fromStep: opt, analyzePrior: bool }) },
  ),

  // run
  route("GET", "/v1/runs", "run list", ({ api, query }) => api.runs.list(query), {
    query: q({ task: opt, status: opt }),
  }),
  route("POST", "/v1/runs/prune", "run prune", ({ api }) => api.runs.pruneExpired()),
  route("GET", "/v1/runs/:id", "run get", ({ api, id }) => api.runs.get(id)),
  route(
    "GET",
    "/v1/runs/:id/events",
    "run events",
    async ({ api, id, query, c, stillSignedIn }) => {
      const first = await api.runs.events(id, { since: query.since });
      if (!first.ok || !c.req.header("accept")?.includes("text/event-stream")) return first;
      const lastEventId = eventCursor.optional().safeParse(c.req.header("Last-Event-ID"));
      const since = query.since ?? (lastEventId.success ? lastEventId.data : undefined) ?? 0;
      return streamSSE(c, async (stream) => {
        let at = since;
        let previousProgress: string | undefined;
        while (!stream.aborted) {
          if (!(await stillSignedIn())) return;
          // Read the status first, so events written just before the run ends are still sent.
          const run = await api.runs.get(id);
          if (!run.ok) return;
          const task = await api.tasks.get(run.data.taskId);
          const next = await api.runs.events(id, { since: at });
          if (!next.ok) return;
          const progress = JSON.stringify({
            runId: id,
            taskId: run.data.taskId,
            runStatus: run.data.status,
            taskStatus: task.ok ? task.data.status : null,
            currentStepId: run.data.currentStepId,
            steps: task.ok ? task.data.subtasks.map(({ id, title, stepOrdinal, stepStatus, percentComplete }) => ({
              id, title, stepOrdinal, stepStatus, percentComplete,
            })) : [],
          });
          if (progress !== previousProgress) {
            await stream.writeSSE({ event: "progress", data: progress });
            previousProgress = progress;
          }
          for (const event of next.data) {
            at += 1;
            await stream.writeSSE({ id: String(at), event: "run", data: JSON.stringify(event) });
          }
          if (TERMINAL.includes(run.data.status)) {
            await stream.writeSSE({ event: "end", data: JSON.stringify({ status: run.data.status }) });
            return;
          }
          await stream.sleep(EVENT_POLL_MS);
        }
      });
    },
    { query: q({ since: eventCursor.optional() }) },
  ),
  route("GET", "/v1/runs/:id/logs", "run logs", ({ api, id }) => api.runs.logs(id)),
  route("POST", "/v1/runs/:id/pause", "run pause", ({ api, id }) => api.runs.pause(id)),
  route("POST", "/v1/runs/:id/resume", "run resume", ({ api, id }) => api.runs.resume(id)),
  route("POST", "/v1/runs/:id/cancel", "run cancel", ({ api, id, body }) => api.runs.cancel(id, body.reason), {
    body: q({ reason: opt }),
  }),
  route("POST", "/v1/runs/:id/retry", "run retry", ({ api, id, body }) => api.runs.retry(id, body), {
    body: q({ fromStep: opt }),
  }),
  route("POST", "/v1/runs/:id/analyze-failure", "run analyze-failure", ({ api, id }) => api.runs.analyzeFailure(id)),

  // proposal
  route("GET", "/v1/proposals", "proposal list", ({ api, query }) => api.proposals.list(query), {
    query: q({ status: opt, task: opt, run: opt }),
  }),
  route("GET", "/v1/proposals/:id", "proposal get", ({ api, id }) => api.proposals.get(id)),
  route("POST", "/v1/proposals/:id/approve", "proposal approve", ({ api, id, body }) => api.proposals.approve(id, body), {
    body: q({
      choice: z.array(text).optional(),
      selectedChoiceIds: z.record(z.string(), z.union([text, z.array(text)])).optional(),
      form: record.optional(),
      edited: bool,
      editedPayload: record.optional(),
    }),
  }),
  route("PUT", "/v1/proposals/:id", "proposal edit", ({ api, id, body }) => api.proposals.edit(id, body.payload), {
    body: q({ payload: record }),
  }),
  route("POST", "/v1/proposals/:id/reject", "proposal reject", ({ api, id, body }) => api.proposals.reject(id, body.reason), {
    body: q({ reason: opt }),
  }),
  route("POST", "/v1/proposals/:id/redo", "proposal redo", ({ api, id, body }) => api.proposals.redo(id, body.instructions), {
    body: q({ instructions: text }),
  }),
  route("POST", "/v1/proposals/:id/split", "proposal split", ({ api, id, body }) => api.proposals.split(id, body), {
    body: q({ title: opt, project: opt }),
  }),

  // report
  route("GET", "/v1/reports", "report list", ({ api, query }) => api.reports.list(query), {
    query: q({ task: opt, run: opt, type: z.enum(["task_outcome", "run_failure"]).optional() }),
  }),
  route("GET", "/v1/reports/:id", "report get", ({ api, id }) => api.reports.get(id)),
  route("GET", "/v1/reports/:id/files", "report get", ({ api, id }) =>
    withTempDir(async (dir) => {
      const copied = await api.reports.copyFiles(id, dir);
      return copied.ok ? download(await zipDir(dir)) : copied;
    }),
  ),

  // notification
  route("GET", "/v1/notifications", "notification list", ({ api, query }) => api.notifications.list(query), {
    query: q({
      unread: flag,
      kind: z
        .enum(["run_succeeded", "run_failed", "needs_intervention", "proposal_approval", "outcome_report"])
        .optional(),
      user: opt,
    }),
  }),
  route("POST", "/v1/notifications/seen-all", "notification seen-all", ({ api, body }) => api.notifications.markAllSeen(body.user), {
    body: q({ user: opt }),
  }),
  route("GET", "/v1/notifications/:id", "notification get", ({ api, id }) => api.notifications.get(id)),
  route("POST", "/v1/notifications/:id/seen", "notification seen", ({ api, id }) => api.notifications.markSeen(id)),

  // chat
  route("GET", "/v1/chats", "chat list", ({ api }) => api.chat.list()),
  route("POST", "/v1/chats", "chat start", ({ api, body }) => api.chat.start(body), {
    body: q({
      title: opt,
      agent: opt,
      runtime: runtime.optional(),
      model: opt,
      task: opt,
      run: opt,
      proposal: opt,
      skill: opt,
      plan: bool,
    }),
  }),
  route("POST", "/v1/chats/:id/messages", "chat send", ({ api, id, body }) => api.chat.send(id, body.message), {
    body: q({ message: text }),
  }),
  route("GET", "/v1/chats/:id/messages", "chat history", ({ api, id }) => api.chat.history(id)),
  route("POST", "/v1/chats/:id/propose-agent", "chat propose-agent", ({ api, id, body }) => api.chat.proposeAgent(id, body), {
    body: q({ personality: opt, instructions: opt }),
  }),
  route("POST", "/v1/chats/:id/apply", "chat apply", ({ api, id }) => api.chat.apply(id)),
  route("POST", "/v1/chats/:id/suggest-task", "chat suggest-task", ({ api, id }) => api.chat.suggestTask(id)),

  // system
  route("GET", "/v1/runtimes", "runtime list", ({ api }) => api.runtime.list()),
  route("GET", "/v1/runtimes/status", "runtime status", ({ api }) => api.runtime.status()),
  route("POST", "/v1/schedule/tick", "schedule tick", ({ api }) => api.schedule.tick()),
  route("GET", "/v1/daemon/status", "daemon status", ({ api }) => api.daemon.status()),
];

/** Routes with no matching `api` command. The inventory test allows only these. */
export const AUTH_ROUTES: Array<{ method: Method; path: string; cli: string | null }> = [
  { method: "POST", path: "/v1/auth/login", cli: "auth login" },
  { method: "POST", path: "/v1/auth/forgot-password", cli: "auth forgot-password" },
  { method: "POST", path: "/v1/auth/reset-password", cli: "auth reset-password" },
  { method: "GET", path: "/v1/auth/google", cli: "auth login" },
  { method: "GET", path: "/api/auth/callback/google", cli: null },
  { method: "GET", path: "/v1/auth/google/complete", cli: "auth login" },
  { method: "GET", path: "/v1/auth/me", cli: "auth whoami" },
  { method: "POST", path: "/v1/auth/logout", cli: "auth logout" },
  { method: "POST", path: "/v1/auth/change-password", cli: null },
  { method: "GET", path: "/v1/auth/jwks", cli: null },
];

/** These need a terminal or control processes on the host, so they have no route. */
export const LOCAL_ONLY = [
  "init",
  "runtime login",
  "daemon start",
  "daemon stop",
  "daemon ensure",
  "daemon install",
  "daemon uninstall",
  "run-worker",
];
