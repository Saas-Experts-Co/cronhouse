import { cp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { ensureDir } from "../json-file.js";
import { skillDir } from "../paths.js";
import type { Run } from "../schemas/run.js";
import type { Task } from "../schemas/task.js";
import { getSkill } from "../objects/skills.js";

export function currentStepSkillSlug(task: Task, run: Run): string | null {
  const step = task.subtasks.find((s) => s.id === run.currentStepId) ?? task.subtasks[0];
  return step?.stepSkillSlug ?? task.stepSkillSlug ?? null;
}

export async function stageStepSkill(ctx: Ctx, workDir: string, slug: string | null): Promise<void> {
  if (!slug?.trim()) return;
  const skill = await getSkill(ctx, slug.trim());
  if (!skill.ok) return;
  const src = skillDir(ctx.home, skill.data.slug);
  const dests = [
    path.join(workDir, ".agents", "skills", skill.data.slug),
    path.join(workDir, ".claude", "skills", skill.data.slug),
  ];
  for (const dest of dests) {
    await ensureDir(path.dirname(dest));
    await rm(dest, { recursive: true, force: true });
    await cp(src, dest, { recursive: true });
  }
  await writeFile(
    path.join(workDir, "CURRENT_SKILL.md"),
    `Current step skill: ${skill.data.slug}\nRead .agents/skills/${skill.data.slug}/SKILL.md (and .claude/skills/${skill.data.slug}/SKILL.md) and follow it for this step.\n`,
    "utf8",
  );
}
