import { access, cp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { ensureDir } from "../json-file.js";
import { skillDir } from "../paths.js";
import type { Run } from "../schemas/run.js";
import type { Task } from "../schemas/task.js";
import { getSkill } from "../objects/skills.js";
import { nativeSkillPath } from "../objects/skills.js";
import type { RuntimeKind } from "../adapters/types.js";
import { err, ok, type Result } from "../result.js";

export function currentStepSkillSlug(task: Task, run: Run): string | null {
  const step = task.subtasks.find((s) => s.id === run.currentStepId) ?? task.subtasks[0];
  return step?.stepSkillSlug ?? task.stepSkillSlug ?? null;
}

export async function stageStepSkill(
  ctx: Ctx, workDir: string, slug: string | null, runtime: RuntimeKind, snapshot = false,
): Promise<Result<void>> {
  const pointer = path.join(workDir, "CURRENT_SKILL.md");
  if (!slug?.trim()) {
    await rm(pointer, { force: true });
    return ok(undefined);
  }
  const dest = nativeSkillPath(workDir, runtime, slug);
  const file = path.join(dest, "SKILL.md");
  if (!(await access(file).then(() => true, () => false))) {
    if (snapshot) return err("forbidden", `Skill ${slug} is not available to the agent in this run`);
    const skill = await getSkill(ctx, slug);
    if (!skill.ok) return skill;
    if (!skill.data.enabled || !skill.data.runtimes.includes(runtime)) return err("forbidden", `Skill ${slug} is disabled for ${runtime}`);
    await ensureDir(path.dirname(dest));
    await cp(skillDir(ctx.home, skill.data.slug), dest, { recursive: true });
  }
  await writeFile(pointer, `Current step skill: ${slug}\nRead ${path.relative(workDir, file).split(path.sep).join("/")} and follow it for this step.\n`, "utf8");
  return ok(undefined);
}
