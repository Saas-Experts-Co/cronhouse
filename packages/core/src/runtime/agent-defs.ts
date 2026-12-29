import { writeFile } from "node:fs/promises";
import path from "node:path";
import { ensureDir } from "../json-file.js";
import type { Agent } from "../schemas/agent.js";

export function agentDefMarkdown(input: {
  slug: string;
  name: string;
  description?: string | null;
  instructions?: string | null;
}): string {
  const description = (input.description?.trim() || input.name).replace(/\n/g, " ");
  const body =
    input.instructions?.trim() ||
    "You work on Cronhouse tasks for this installation. Stay inside the run directory given in the contract.";
  return `---
name: ${input.slug}
description: ${description}
---

${body}
`;
}

export async function writeNativeAgentDefs(workspace: string, agent: Agent): Promise<void> {
  const md = agentDefMarkdown(agent);
  const claudeDir = path.join(workspace, ".claude", "agents");
  const codexDir = path.join(workspace, ".codex", "agents");
  await ensureDir(claudeDir);
  await ensureDir(codexDir);
  await writeFile(path.join(claudeDir, `${agent.slug}.md`), md, "utf8");
  await writeFile(path.join(codexDir, `${agent.slug}.md`), md, "utf8");
}

export async function writeHouseAgentDefs(workspace: string): Promise<void> {
  const md = agentDefMarkdown({
    slug: "cronhouse",
    name: "Cronhouse",
    description: "House agent for Cronhouse tasks, chat, and failure analysis.",
    instructions:
      "You work on tasks for this installation. Use bound Cronhouse tools. End every task turn with a JSON object that includes \"cronhouse_result\": 1.",
  });
  await ensureDir(path.join(workspace, ".claude", "agents"));
  await ensureDir(path.join(workspace, ".codex", "agents"));
  await writeFile(path.join(workspace, ".claude", "agents", "cronhouse.md"), md, "utf8");
  await writeFile(path.join(workspace, ".codex", "agents", "cronhouse.md"), md, "utf8");
}
