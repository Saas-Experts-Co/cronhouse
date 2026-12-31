import { access, copyFile, cp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { ensureDir } from "../json-file.js";
import { skillDir } from "../paths.js";
import type { Run } from "../schemas/run.js";
import type { Task } from "../schemas/task.js";
import { getSkill } from "../objects/skills.js";
import { nativeSkillPath } from "../objects/skills.js";
import type { Skill } from "../schemas/skill.js";
import type { RuntimeKind } from "../adapters/types.js";
import { err, ok, type Result } from "../result.js";

export function currentStepSkillSlug(task: Task, run: Run): string | null {
  const step = task.subtasks.find((s) => s.id === run.currentStepId) ?? task.subtasks[0];
  return step?.stepSkillSlug ?? task.stepSkillSlug ?? null;
}

export function skillInScope(skill: Skill, agent?: string, channel?: string | null): boolean {
  return (!skill.agentSlug || skill.agentSlug === agent) && (!skill.channelSlug || skill.channelSlug === channel);
}

export async function snapshotSkill(ctx: Ctx, work: string, runtime: RuntimeKind, slug: string): Promise<void> {
  const source = skillDir(ctx.home, slug);
  const dest = nativeSkillPath(work, runtime, slug);
  const entry = path.join(source, "SKILL.md");
  const staged = path.join(dest, "SKILL.md");
  if (await access(staged).then(() => true, () => false)) return;
  await ensureDir(path.dirname(dest));
  // Publish the discoverable entry point after its supporting files are ready.
  await cp(source, dest, { recursive: true, filter: (file) => file !== entry && file !== path.join(source, "skill.json") });
  await copyFile(entry, staged);
}

export async function stageStepSkill(
  ctx: Ctx, workDir: string, slug: string | null, runtime: RuntimeKind,
  scope: { agent?: string; channel?: string | null } = {},
): Promise<Result<void>> {
  const pointer = path.join(workDir, "CURRENT_SKILL.md");
  if (!slug?.trim()) {
    await rm(pointer, { force: true });
    return ok(undefined);
  }
  const dest = nativeSkillPath(workDir, runtime, slug);
  const file = path.join(dest, "SKILL.md");
  if (!(await access(file).then(() => true, () => false))) {
    const skill = await getSkill(ctx, slug);
    if (!skill.ok) return skill;
    if (!skill.data.enabled || !skill.data.runtimes.includes(runtime) || !skillInScope(skill.data, scope.agent, scope.channel)) {
      return err("forbidden", `Skill ${slug} is not available to the agent in this run`);
    }
    try {
      await access(path.join(skillDir(ctx.home, skill.data.slug), "SKILL.md"));
      await snapshotSkill(ctx, workDir, runtime, skill.data.slug);
    } catch {
      return err("io", `Cannot stage skill ${slug}`);
    }
  }
  await writeFile(pointer, `Current step skill: ${slug}\nRead ${path.relative(workDir, file).split(path.sep).join("/")} and follow it for this step.\n`, "utf8");
  return ok(undefined);
}
