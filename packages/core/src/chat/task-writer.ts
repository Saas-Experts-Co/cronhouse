import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { skillDir } from "../paths.js";
import { getTask } from "../objects/tasks.js";

export async function taskWriterOverlay(ctx: Ctx, taskId: string): Promise<string> {
  let skill = "";
  try {
    skill = await readFile(path.join(skillDir(ctx.home, "task-writer"), "SKILL.md"), "utf8");
  } catch {
    skill =
      "Help write or revise the task shown with this chat. Do not execute it or start a run. Do not claim unsaved edits are live.";
  }
  const task = await getTask(ctx, taskId);
  const snapshot = task.ok ? JSON.stringify(task.data, null, 2) : `Task ${taskId} could not be loaded.`;
  return [
    "## Task writing chat (pinned skill: task-writer)",
    "Help the user write or revise the task shown with this chat. Follow the task-writer skill. Do not execute the task or start a run. Do not claim suggested edits have been saved.",
    skill,
    "## Current task",
    snapshot,
  ].join("\n\n");
}
