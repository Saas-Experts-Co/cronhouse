import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { makeTempDir } from "./scenarios/exec.js";
import { runHarborScenarios } from "./scenarios/run.js";

test("Harbor Press suite is CLI end-to-end, reports, and destroys the home", { timeout: 600_000 }, async () => {
  const out = await makeTempDir("cronhouse-harbor-evidence-");
  try {
    const result = await runHarborScenarios({ out });
    assert.equal(
      result.report.failed,
      0,
      result.report.scenarios.map((s) => `${s.id}:${s.status}:${s.error ?? ""}`).join(" | "),
    );
    assert.equal(result.report.passed, 11, `expected 11 passes, got ${result.report.passed}`);
    for (const row of result.report.scenarios) {
      assert.equal(row.status, "pass", `${row.id}: ${row.error ?? ""}`);
    }
    assert.equal(result.destroyed, true);
    assert.equal(existsSync(result.home), false, `throwaway home still exists: ${result.home}`);
    assert.equal(existsSync(result.markdownPath), true);
    assert.equal(path.dirname(result.markdownPath).startsWith(result.home), false);
    await rm(out, { recursive: true, force: true });
  } catch (err) {
    process.stderr.write(`[harbor] evidence kept: ${out}\n`);
    throw err;
  }
});
