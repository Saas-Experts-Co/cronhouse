import type { SuiteReport } from "./types.js";

export function formatSuiteMarkdown(report: SuiteReport): string {
  const lines = [
    "# Harbor Press scenario report",
    "",
    `- Home: \`${report.home}\``,
    `- Destroyed: ${report.destroyed ? "yes" : "no"}`,
    `- Started: ${report.startedAt}`,
    `- Finished: ${report.finishedAt}`,
    `- Passed: ${report.passed}  Failed: ${report.failed}`,
    "",
    "| Id | Title | Status | Trigger | Duration |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const row of report.scenarios) {
    lines.push(
      `| ${row.id} | ${row.title} | ${row.status} | ${row.trigger.replaceAll("|", "/")} | ${row.durationMs}ms |`,
    );
  }
  lines.push("");
  for (const row of report.scenarios) {
    lines.push(`## ${row.id} ${row.title}`);
    lines.push("");
    lines.push(`- Status: **${row.status}**`);
    lines.push(`- Model: \`${row.model}\``);
    lines.push(`- Trigger: ${row.trigger}`);
    if (row.error) lines.push(`- Error: ${row.error}`);
    const idPairs = Object.entries(row.ids).filter(([, v]) => v);
    if (idPairs.length) {
      lines.push(`- Ids: ${idPairs.map(([k, v]) => `${k}=${v}`).join(", ")}`);
    }
    const fixtureIds = row.evidence.fixtureIds;
    if (Array.isArray(fixtureIds)) lines.push(`- Fixture ids: ${fixtureIds.join(", ")}`);
    if (row.evidence.secretValuesAbsent === true) lines.push("- Secret values absent from run tree: yes");
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}
