import type { Task } from "../schemas/task.js";
import { taskCompletionInstructions } from "../schemas/result-block.js";

export type TaskRunDump = {
  taskId: string;
  runId: string;
  title: string;
  description: string | null;
  outcomeKind: "proposal" | "report";
  subtasks: Array<{
    id: string;
    title: string;
    description: string | null;
    outcomeKind: "proposal" | "report";
    stepSkillSlug: string | null;
    stepOrdinal: number | null;
    stepStatus?: string | null;
  }>;
};

/** Person-readable first-turn dump. */
export function formatTaskRunDump(dump: TaskRunDump): string {
  const lines = [
    "Cronhouse task",
    "",
    `Task: ${dump.title}`,
    `task_id: ${dump.taskId}`,
    `run_id: ${dump.runId}`,
  ];
  if (dump.description?.trim()) lines.push("", dump.description.trim());

  lines.push(
    "",
    dump.subtasks.length > 0
      ? "Call runs_setStep with a one-sentence update whenever progress is worth showing a person — at the start, after each tool, and when you switch subtasks. Use this run_id and that subtask's step_id. Do not use the main task_id as the step_id while subtasks are listed. If that call returns an error, ignore it and continue."
      : "Call runs_setStep with a one-sentence update whenever progress is worth showing a person — at the start and after each tool. Use this run_id and this task_id. If that call returns an error, ignore it and continue.",
  );

  if (dump.subtasks.length > 0) {
    lines.push("", "Subtasks (do this work in this same session; do not wait for Cronhouse to start each one):");
    for (const sub of dump.subtasks) {
      const n = sub.stepOrdinal != null ? `${sub.stepOrdinal}. ` : "";
      lines.push(`- ${n}${sub.title} (step_id: ${sub.id})`);
      if (sub.stepStatus) lines.push(`  Saved progress: ${sub.stepStatus}.`);
      if (sub.description?.trim()) lines.push(`  ${sub.description.trim()}`);
      if (sub.stepSkillSlug?.trim()) lines.push(`  Skill: ${sub.stepSkillSlug.trim()}`);
      if (sub.outcomeKind === "proposal") {
        lines.push(
          "  This part needs a person to decide. Call proposals_create (kind html_form, choice_set, markdown, json, subtask_list, or url_set). For a choice, put groups or choices in payload, including follow_on_steps on the options that should run after approval. Then return status success with outcome.kind proposal. Do not continue to later report subtasks in this turn.",
        );
      }
    }
  }

  if (dump.outcomeKind === "proposal") {
    lines.push(
      "",
      "This task expects you to ask a person when a decision is needed. Call proposals_create. When the whole task is finished, return a report.",
    );
  } else {
    lines.push(
      "",
      "You may ask a person if you need a decision: call proposals_create. When the whole task is finished, return a report.",
    );
  }

  lines.push(
    "",
    "Staged context files are in this working directory (and also under ../input/context/). Read them. Quote identifiers from those files exactly. Do not invent rows. Do not print secret values. Call secrets_resolve to learn which vault holds a named secret.",
    "If a file the task requires is not in the working-directory file list, return status failure. Do not invent missing files.",
    "",
    "Preserve saved work. Do not repeat completed or skipped subtasks or previously approved external actions. Use runs_setStep for progress updates. When the last subtask's work is finished, return the success result with the report reference and completion evidence.",
  );
  lines.push("", "End a finished task, a confirmed failure, or unfinished work with the cronhouse_result JSON object as your last message.");
  lines.push("", taskCompletionInstructions());
  return lines.join("\n");
}

export function dumpFromTask(task: Task, runId: string): TaskRunDump {
  return {
    taskId: task.id,
    runId,
    title: task.title,
    description: task.description,
    outcomeKind: task.outcomeKind,
    subtasks: task.subtasks.map((s) => ({
      id: s.id,
      title: s.title,
      description: s.description,
      outcomeKind: s.outcomeKind,
      stepSkillSlug: s.stepSkillSlug,
      stepOrdinal: s.stepOrdinal,
      stepStatus: s.stepStatus,
    })),
  };
}
