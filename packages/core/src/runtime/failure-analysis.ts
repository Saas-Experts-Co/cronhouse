import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import type { Run } from "../schemas/run.js";
import type { Task } from "../schemas/task.js";
import { ok, type Result } from "../result.js";
import { nowIso } from "../time.js";
import { getTask } from "../objects/tasks.js";
import { adapterFor, extractAdapterError, runAdapterTurn } from "../adapters/index.js";
import { loadRun, persistRun, runRootFromFile } from "./store.js";
import { listRuns } from "./runs.js";
import { readRunEvents, readRunStdout } from "./run-output.js";

export type FailureAnalysis = NonNullable<Run["failureAnalysis"]>;

function classify(kind: string | null, text: string | null): { classification: string; summaryTitle: string } {
  const tech = `${kind ?? ""} ${text ?? ""}`.toLowerCase();
  if (kind === "turn_limit" || tech.includes("turn limit")) {
    return { classification: "loop", summaryTitle: "Run was stopped after looping" };
  }
  if (kind === "long_running_limit") {
    return { classification: "unrecoverable", summaryTitle: "Run hit the time limit" };
  }
  if (tech.includes("429") || tech.includes("rate limit")) {
    return { classification: "dispatch_error", summaryTitle: "The model rate-limited this run" };
  }
  if (kind === "agent_fail" || kind === "agent_reported_failure") {
    return { classification: "agent_reported_failure", summaryTitle: "The agent could not complete this step" };
  }
  if (tech.includes("result block") || tech.includes("could not be read")) {
    return { classification: "agent_result_invalid", summaryTitle: "The agent's reply could not be read" };
  }
  return { classification: "unknown", summaryTitle: "Run did not finish" };
}

export function buildTemplatedFailureReport(run: Run, task: Task): {
  report: string;
  classification: string;
  summaryTitle: string;
} {
  const { classification, summaryTitle } = classify(run.failureKind, run.failureText);
  const lines = [
    `**${summaryTitle}**`,
    "",
    "## Task",
    "",
    `- **Title**: ${task.title}`,
    `- **Run ID**: \`${run.id}\``,
  ];
  if (run.startedAt) lines.push(`- **Started**: ${run.startedAt}`);
  if (run.finishedAt) lines.push(`- **Failed at**: ${run.finishedAt}`);
  lines.push("", "## What happened", "");
  lines.push(run.failureText?.trim() || "The run ended without a successful report.");
  lines.push("", "## Suggested next step", "");
  if (classification === "agent_reported_failure") {
    lines.push("Give the agent what it says is missing, then run the task again.");
  } else if (classification === "loop") {
    lines.push("Open the run transcript, then retry or tighten the task so it cannot loop.");
  } else {
    lines.push("Open the run logs and inspect the last steps before the failure.");
  }
  return { report: `${lines.join("\n").trim()}\n`, classification, summaryTitle };
}

async function writeAnalysisFile(root: string, markdown: string): Promise<string> {
  const rel = "output/files/failure-analysis.md";
  const dest = path.join(root, rel);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, markdown, "utf8");
  return rel.replaceAll("\\", "/");
}

const LOG_BUDGET = 24_000;

async function readTail(file: string, budget: number): Promise<string> {
  try {
    const raw = await readFile(file, "utf8");
    return raw.length > budget ? raw.slice(-budget) : raw;
  } catch {
    return "";
  }
}

async function collectRunEvidence(root: string): Promise<string> {
  const logs = path.join(root, "logs");
  const chunks: string[] = [];
  const stdout = (await readRunStdout(root)).toString("utf8").slice(-LOG_BUDGET);
  const stderr = await readTail(path.join(logs, "stderr.log"), Math.floor(LOG_BUDGET / 3));
  const events = (await readRunEvents(root)).map((event) => typeof event === "string" ? event : JSON.stringify(event))
    .join("\n").slice(-Math.floor(LOG_BUDGET / 3));
  if (stdout.trim()) chunks.push("## stdout.log\n\n```\n" + stdout.trim() + "\n```");
  if (stderr.trim()) chunks.push("## stderr.log\n\n```\n" + stderr.trim() + "\n```");
  if (events.trim()) chunks.push("## events.jsonl\n\n```\n" + events.trim() + "\n```");
  try {
    const names = (await readdir(logs)).filter((n) => n.startsWith("last-message-") && n.endsWith(".txt")).sort();
    const last = names.at(-1);
    if (last) {
      const body = await readTail(path.join(logs, last), Math.floor(LOG_BUDGET / 2));
      if (body.trim()) chunks.push(`## ${last}\n\n${body.trim()}`);
    }
  } catch {
    /* no logs dir */
  }
  return chunks.join("\n\n");
}

function analysisPrompt(run: Run, task: Task, fallback: string, evidence: string): string {
  return [
    "You are analyzing a failed Cronhouse run.",
    "Write a markdown report a non-technical operator can use.",
    "Separate known facts from inference. Do not invent files, ids, or errors that are not in the evidence.",
    "Call analyze_task_run_failure once with run_id, summary_title, report_md, and classification, then stop.",
    "Do not call runs_fail. Do not change the run status. Do not emit a cronhouse_result JSON object.",
    "",
    `Task title: ${task.title}`,
    `Task id: ${task.id}`,
    `Run id: ${run.id}`,
    `Runtime: ${run.runtime}`,
    `Model: ${run.model ?? "(default)"}`,
    `Failure kind: ${run.failureKind ?? "(none)"}`,
    `Failure text: ${run.failureText ?? "(none)"}`,
    "",
    "Starter notes from Cronhouse (replace or improve these; keep factual parts):",
    "",
    fallback,
    "",
    evidence.trim() ? "Evidence from this run directory:" : "No stdout/stderr/last-message files were present.",
    evidence.trim(),
  ].join("\n");
}

function pickAgentMarkdown(lastMessage: string, resultMessage: string | null | undefined): string | null {
  const text = lastMessage.trim() || (resultMessage ?? "").trim();
  if (text.length < 40) return null;
  const stripped = text.replace(/```(?:markdown|md)?\s*/gi, "").replace(/```/g, "").trim();
  return stripped.length >= 40 ? stripped + (stripped.endsWith("\n") ? "" : "\n") : null;
}

async function runAgentAnalysis(
  ctx: Ctx,
  run: Run,
  task: Task,
  root: string,
  fallback: string,
): Promise<{ markdown: string; error: string | null }> {
  const evidence = await collectRunEvidence(root);
  const spec = adapterFor(run.runtime);
  const work = path.join(root, "analysis-work");
  await mkdir(work, { recursive: true });
  const logs = path.join(root, "logs");
  await mkdir(logs, { recursive: true });
  const lastMessagePath = path.join(logs, "failure-analysis-last.txt");
  const { writeMcpWorkspace } = await import("../adapters/mcp-launch.js");
  const { stageStepSkill } = await import("./stage-skill.js");
  await stageStepSkill(ctx, work, "cronhouse-task-failure-analyzer", spec.runtime);
  const mcp = await writeMcpWorkspace(work, {
    CRONHOUSE_HOME: ctx.home,
    CRONHOUSE_RUN_ID: run.id,
    CRONHOUSE_RUN_ROOT: root,
    CRONHOUSE_TOOLSET: "analysis",
  });
  try {
    const turn = await runAdapterTurn(
      spec,
      {
        cwd: work,
        model: run.model,
        prompt: analysisPrompt(run, task, fallback, evidence),
        lastMessagePath,
        mcpConfigPath: mcp.mcpConfigPath,
        mcp: { command: mcp.command, args: mcp.args, env: {} },
      },
      path.join(logs, "failure-analysis"),
    );
    const markdown = pickAgentMarkdown(turn.lastMessage, turn.result?.message);
    if (markdown) return { markdown, error: null };
    const adapterErr = extractAdapterError(turn.stderr) || extractAdapterError(turn.stdout);
    return {
      markdown: fallback,
      error: adapterErr || (turn.exitCode ? `analyzer exit ${turn.exitCode}` : "analyzer returned no report"),
    };
  } catch (e) {
    return { markdown: fallback, error: e instanceof Error ? e.message : String(e) };
  }
}

function shouldUseAgent(opts?: { useAgent?: boolean }): boolean {
  if (opts?.useAgent === false) return false;
  if (opts?.useAgent === true) return true;
  return !process.env.NODE_TEST_CONTEXT;
}

export async function analyzeFailedRun(
  ctx: Ctx,
  runId: string,
  opts?: { useAgent?: boolean },
): Promise<Result<{ status: string }>> {
  const loaded = await loadRun(ctx, runId);
  if (!loaded.ok) return loaded;
  const { run, file } = loaded.data;
  if (run.status !== "failed") return ok({ status: run.failureAnalysis?.status ?? run.status });
  if (run.failureAnalysis?.status === "completed") return ok({ status: "completed" });
  const task = await getTask(ctx, run.taskId);
  if (!task.ok) return task;
  const startedAt = nowIso();
  await persistRun(
    ctx,
    {
      ...run,
      failureAnalysis: {
        status: "in_progress",
        startedAt,
        finishedAt: null,
        classification: null,
        summaryTitle: null,
        error: null,
        reportPath: run.failureAnalysis?.reportPath ?? null,
      },
    },
    file,
  );
  const built = buildTemplatedFailureReport(run, task.data);
  const root = runRootFromFile(file);
  let markdown = built.report;
  let error: string | null = null;
  if (shouldUseAgent(opts)) {
    const agent = await runAgentAnalysis(ctx, run, task.data, root, built.report);
    markdown = agent.markdown;
    error = agent.error;
  }
  const latest = await loadRun(ctx, runId);
  if (latest.ok && latest.data.run.failureAnalysis?.status === "completed" && latest.data.run.failureAnalysis.reportPath) {
    return ok({ status: "completed" });
  }
  const reportPath = await writeAnalysisFile(root, markdown);
  const finishedAt = nowIso();
  await persistRun(
    ctx,
    {
      ...run,
      failureAnalysis: {
        status: "completed",
        startedAt,
        finishedAt,
        classification: built.classification,
        summaryTitle: built.summaryTitle,
        error,
        reportPath,
      },
    },
    file,
  );
  return ok({ status: "completed" });
}

export async function analyzeQueuedFailures(ctx: Ctx): Promise<void> {
  const runs = await listRuns(ctx, { status: "failed" });
  if (!runs.ok) return;
  for (const run of runs.data) {
    const status = run.failureAnalysis?.status;
    if (status === "completed" || status === "in_progress") continue;
    await analyzeFailedRun(ctx, run.id);
  }
}

export async function readFailureAnalysisMarkdown(ctx: Ctx, runId: string): Promise<string | null> {
  const loaded = await loadRun(ctx, runId);
  if (!loaded.ok) return null;
  const rel = loaded.data.run.failureAnalysis?.reportPath;
  if (!rel) return null;
  try {
    return await readFile(path.join(runRootFromFile(loaded.data.file), rel), "utf8");
  } catch {
    return null;
  }
}
