import path from "node:path";
import { readFile } from "node:fs/promises";
import { newId } from "../ids.js";
import { appendJsonl } from "../json-file.js";
import { taskDir } from "../paths.js";
import { err, ok } from "../result.js";
import { commentSchema } from "../schemas/comment.js";
import { nowIso } from "../time.js";
import { getTask } from "./tasks.js";
function commentsFile(home, projectSlug, taskId) {
    return path.join(taskDir(home, projectSlug, taskId), "comments.jsonl");
}
export async function addComment(ctx, taskId, input) {
    const task = await getTask(ctx, taskId);
    if (!task.ok)
        return task;
    const body = input.body.trim();
    if (!body)
        return err("invalid_object", "Comment body is required");
    const comment = {
        id: newId(),
        authorSlug: ctx.actor?.slug ?? input.authorSlug ?? null,
        body,
        createdAt: nowIso(),
    };
    const parsed = commentSchema.safeParse(comment);
    if (!parsed.success)
        return err("invalid_object", parsed.error.message);
    const written = await appendJsonl(commentsFile(ctx.home, task.data.projectSlug, task.data.id), parsed.data);
    if (!written.ok)
        return written;
    return ok(parsed.data);
}
export async function listComments(ctx, taskId) {
    const task = await getTask(ctx, taskId);
    if (!task.ok)
        return task;
    let raw = "";
    try {
        raw = await readFile(commentsFile(ctx.home, task.data.projectSlug, task.data.id), "utf8");
    }
    catch {
        return ok([]);
    }
    const out = [];
    for (const line of raw.split(/\r?\n/)) {
        if (!line.trim())
            continue;
        try {
            const parsed = commentSchema.safeParse(JSON.parse(line));
            if (parsed.success)
                out.push(parsed.data);
        }
        catch {
            /* skip bad line */
        }
    }
    return ok(out);
}
