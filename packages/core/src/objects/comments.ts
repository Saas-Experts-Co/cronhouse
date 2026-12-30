import path from "node:path";
import { readFile } from "node:fs/promises";
import type { Ctx } from "../context.js";
import { newId } from "../ids.js";
import { appendJsonl } from "../json-file.js";
import { taskDir } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import { commentSchema, type Comment } from "../schemas/comment.js";
import { nowIso } from "../time.js";
import { getTask } from "./tasks.js";

function commentsFile(home: string, projectSlug: string, taskId: string): string {
  return path.join(taskDir(home, projectSlug, taskId), "comments.jsonl");
}

export async function addComment(
  ctx: Ctx,
  taskId: string,
  input: { body: string; authorSlug?: string },
): Promise<Result<Comment>> {
  const task = await getTask(ctx, taskId);
  if (!task.ok) return task;
  const body = input.body.trim();
  if (!body) return err("invalid_object", "Comment body is required");
  const comment: Comment = {
    id: newId(),
    authorSlug: ctx.actor?.slug ?? input.authorSlug ?? null,
    body,
    createdAt: nowIso(),
  };
  const parsed = commentSchema.safeParse(comment);
  if (!parsed.success) return err("invalid_object", parsed.error.message);
  const written = await appendJsonl(commentsFile(ctx.home, task.data.projectSlug, task.data.id), parsed.data);
  if (!written.ok) return written;
  return ok(parsed.data);
}

export async function listComments(ctx: Ctx, taskId: string): Promise<Result<Comment[]>> {
  const task = await getTask(ctx, taskId);
  if (!task.ok) return task;
  let raw = "";
  try {
    raw = await readFile(commentsFile(ctx.home, task.data.projectSlug, task.data.id), "utf8");
  } catch {
    return ok([]);
  }
  const out: Comment[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const parsed = commentSchema.safeParse(JSON.parse(line));
      if (parsed.success) out.push(parsed.data);
    } catch {
      /* skip bad line */
    }
  }
  return ok(out);
}
