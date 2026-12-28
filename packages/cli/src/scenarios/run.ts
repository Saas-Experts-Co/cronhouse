import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { HARBOR_CASES } from "./cases.js";
import { formatSuiteMarkdown } from "./report.js";
import { MODEL } from "./helpers.js";
import { ScenarioFail, type ScenarioRecord, type SuiteReport } from "./types.js";
import { setupHarborWorld } from "./world.js";
import type { SuiteCtx } from "./exec.js";

export type HarborScenarioOptions = {
  keep?: boolean;
  out?: string;
  home?: string;
};

export type HarborScenarioResult = {
  report: SuiteReport;
  markdown: string;
  jsonPath: string;
  markdownPath: string;
  home: string;
  destroyed: boolean;
};

function evidenceOf(err: unknown): Record<string, unknown> {
  if (err instanceof ScenarioFail) return err.evidence;
  return {};
}

async function destroyHome(home: string): Promise<boolean> {
  try {
    await rm(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
    return !existsSync(home);
  } catch {
    return !existsSync(home);
  }
}

function reportPaths(out: string | undefined): { dir: string; markdownPath: string; jsonPath: string } {
  const stamp = new Date().toISOString().replaceAll(":", "").replaceAll(".", "-");
  if (!out) {
    const dir = path.join(os.tmpdir(), `cronhouse-harbor-report-${stamp}`);
    return { dir, markdownPath: path.join(dir, "harbor-press.md"), jsonPath: path.join(dir, "harbor-press.json") };
  }
  if (out.endsWith(".md") || out.endsWith(".json")) {
    const dir = path.dirname(out);
    const stem = out.replace(/\.md$|\.json$/, "");
    return { dir, markdownPath: `${stem}.md`, jsonPath: `${stem}.json` };
  }
  return { dir: out, markdownPath: path.join(out, "harbor-press.md"), jsonPath: path.join(out, "harbor-press.json") };
}

export async function runHarborScenarios(opts: HarborScenarioOptions = {}): Promise<HarborScenarioResult> {
  const startedAt = new Date().toISOString();
  const keep = Boolean(opts.keep);
  const home = opts.home ?? (await mkdtemp(path.join(os.tmpdir(), "cronhouse-harbor-")));
  const paths = reportPaths(opts.out);
  const previousVault = process.env.CRONHOUSE_TVAULT_BIN;
  const scenarios: ScenarioRecord[] = [];
  let destroyed = false;
  const ctx: SuiteCtx = { home, codexFound: false, vaultStub: "" };

  try {
    await setupHarborWorld(ctx);
    if (ctx.vaultStub) process.env.CRONHOUSE_TVAULT_BIN = ctx.vaultStub;

    for (const spec of HARBOR_CASES) {
      const t0 = Date.now();
      process.stderr.write(`[harbor] start ${spec.id} ${spec.title}\n`);
      try {
        const result = await spec.run(ctx);
        scenarios.push({
          id: spec.id,
          title: spec.title,
          status: "pass",
          trigger: result.trigger,
          model: MODEL,
          ids: result.ids,
          evidence: result.evidence,
          durationMs: Date.now() - t0,
        });
        process.stderr.write(`[harbor] pass ${spec.id} (${Date.now() - t0}ms)\n`);
      } catch (err) {
        scenarios.push({
          id: spec.id,
          title: spec.title,
          status: "fail",
          trigger: "",
          model: MODEL,
          ids: {},
          evidence: evidenceOf(err),
          error: err instanceof Error ? err.message : String(err),
          durationMs: Date.now() - t0,
        });
        process.stderr.write(`[harbor] fail ${spec.id} (${Date.now() - t0}ms) ${err instanceof Error ? err.message : String(err)}\n`);
      }
      const snapshot: SuiteReport = {
        suite: "harbor-press",
        startedAt,
        finishedAt: new Date().toISOString(),
        home,
        destroyed: false,
        passed: scenarios.filter((s) => s.status === "pass").length,
        failed: scenarios.filter((s) => s.status === "fail").length,
        scenarios,
      };
      await mkdir(paths.dir, { recursive: true });
      await writeFile(paths.markdownPath, formatSuiteMarkdown(snapshot), "utf8");
      await writeFile(paths.jsonPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
    }
  } catch (err) {
    scenarios.unshift({
      id: "setup",
      title: "Scaffold Harbor Press world",
      status: "fail",
      trigger: "cronhouse init and world CLI",
      model: MODEL,
      ids: {},
      evidence: evidenceOf(err),
      error: err instanceof Error ? err.message : String(err),
      durationMs: 0,
    });
  } finally {
    if (previousVault === undefined) delete process.env.CRONHOUSE_TVAULT_BIN;
    else process.env.CRONHOUSE_TVAULT_BIN = previousVault;
    if (!keep && scenarios.every((s) => s.status === "pass")) destroyed = await destroyHome(home);
  }

  const finishedAt = new Date().toISOString();
  const report: SuiteReport = {
    suite: "harbor-press",
    startedAt,
    finishedAt,
    home,
    destroyed,
    passed: scenarios.filter((s) => s.status === "pass").length,
    failed: scenarios.filter((s) => s.status === "fail").length,
    scenarios,
  };
  const markdown = formatSuiteMarkdown(report);
  await mkdir(paths.dir, { recursive: true });
  await writeFile(paths.markdownPath, markdown, "utf8");
  await writeFile(paths.jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  return {
    report,
    markdown,
    jsonPath: paths.jsonPath,
    markdownPath: paths.markdownPath,
    home,
    destroyed,
  };
}
