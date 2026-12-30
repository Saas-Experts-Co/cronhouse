import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Ctx } from "../context.js";
import { adapterFor, runAdapterTurn } from "../adapters/index.js";
import { skillDir } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import { nowIso } from "../time.js";
import { listAgents } from "../objects/agents.js";
import { chatHistory, getChat } from "./sessions.js";

const subtaskDraft = z
  .object({
    title: z.string().trim().min(1),
    description: z.string().nullable().optional(),
    assigned_agent_id: z.string().nullable().optional(),
    assignee_email_or_name_hint: z.string().nullable().optional(),
    outcome_kind: z.enum(["report", "proposal"]).optional(),
    outcome_destination: z.enum(["next_step", "external_report"]).optional(),
    skill_slug: z.string().nullable().optional(),
  })
  .passthrough();

export const chatTaskDraftSchema = z
  .object({
    schema_version: z.union([z.literal(1), z.literal("1")]).transform(() => 1 as const),
    title: z.preprocess(
      (v) => (v == null || v === "" ? "New task" : String(v)),
      z.string().trim().min(1),
    ),
    description: z.string().nullable().optional(),
    status: z.enum(["todo", "in_progress", "needs_review", "done"]).nullable().optional(),
    due_date_iso: z.string().nullable().optional(),
    assignee_email_or_name_hint: z.string().nullable().optional(),
    use_automation_assignee: z.boolean().optional(),
    assigned_agent_id: z.string().nullable().optional(),
    subtasks: z.array(subtaskDraft).max(100).optional(),
    wants_recurring: z.boolean().optional(),
    cron_expression: z.string().nullable().optional(),
    timezone: z.string().nullable().optional(),
    context_paths: z.array(z.string()).optional(),
    live_context_keys: z.array(z.string()).optional(),
    suggested_skill_slugs: z.array(z.string()).optional(),
    notes_for_human: z.string().nullable().optional(),
  })
  .passthrough();

export type ChatTaskDraft = z.infer<typeof chatTaskDraftSchema>;

export function parseTaskDraft(text: string): ChatTaskDraft | null {
  const fence = text.match(/```json\s*([\s\S]*?)```/i);
  const raw = (fence?.[1] ?? text).trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = chatTaskDraftSchema.safeParse(JSON.parse(raw.slice(start, end + 1)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function suggestTaskFromTranscript(
  ctx: Ctx,
  chatId: string,
): Promise<Result<ChatTaskDraft>> {
  const session = await getChat(ctx, chatId);
  if (!session.ok) return session;
  const history = await chatHistory(ctx, chatId);
  if (!history.ok) return history;
  const transcript = history.data.map((m) => `${m.role}: ${m.body}`).join("\n\n");
  let skill = "";
  try {
    skill = await readFile(path.join(skillDir(ctx.home, "chat-session-to-task"), "SKILL.md"), "utf8");
  } catch {
    skill = "Output only one json code block with schema_version 1 and a task draft. Do not persist the task.";
  }
  const agents = await listAgents(ctx);
  const roster = agents.ok
    ? agents.data
        .filter((a) => a.status === "active")
        .map((a) => ({ slug: a.slug, name: a.name, id: a.id }))
    : [];
  const spec = adapterFor(session.data.runtime ?? "codex");
  const dir = path.join(ctx.home, "chats", chatId);
  const turn = await runAdapterTurn(
    spec,
    {
      cwd: path.join(dir, "work"),
      model: session.data.model,
      lastMessagePath: path.join(dir, "logs", "suggest-task-last.txt"),
      prompt: [
        skill,
        "Available agents (use slug as assigned_agent_id only when the transcript assigns automation):",
        JSON.stringify(roster),
        `Reference time (UTC): ${nowIso()}`,
        "Transcript:",
        transcript || "(empty)",
      ].join("\n\n"),
    },
    path.join(dir, "logs"),
  );
  const draft = parseTaskDraft(turn.lastMessage) ?? parseTaskDraft(turn.stdout);
  if (!draft) return err("invalid_object", "The runtime did not return a task draft.");
  return ok(draft);
}
