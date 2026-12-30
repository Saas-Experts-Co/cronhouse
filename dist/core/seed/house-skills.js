import { writeFile } from "node:fs/promises";
import path from "node:path";
import { newId } from "../ids.js";
import { ensureDir, writeJsonFile } from "../json-file.js";
import { skillDir, skillPath } from "../paths.js";
import { nowIso } from "../time.js";
import { copyRuntime, getSkill } from "../objects/skills.js";
export const HOUSE_SKILLS = [
    {
        slug: "cronhouse-task-failure-analyzer",
        name: "Task failure analyzer",
        description: "Write a markdown failure report for a Cronhouse run that ended failed. Call analyze_task_run_failure.",
        markdown: `---
name: cronhouse-task-failure-analyzer
description: Produce a markdown failure report for a Cronhouse run that ended failed. Call analyze_task_run_failure. Do not change the run status.
---

# cronhouse-task-failure-analyzer

You analyze a failed Cronhouse run. You did not run the original task.

Call **analyze_task_run_failure** once with run_id, summary_title, report_md, and classification, then stop. Do not call runs_fail.

## Report

Write markdown a person can act on:

- What happened (facts from the transcript and logs)
- Classification
- Suggested next step

Do not invent files, ids, or errors. Separate known facts from inference.

## Classification

One of: tool_error, dispatch_error, loop, agent_reported_failure, agent_result_invalid, unrecoverable, unknown.
`,
    },
    {
        slug: "cronhouse-task-manager",
        name: "Task manager",
        description: "Read, create, and update tasks on the Cronhouse task list. Not for reporting a run result or drafting a task from a chat transcript.",
        markdown: `---
name: cronhouse-task-manager
description: Read, create, and update tasks on the Cronhouse task list. Use when asked to add tasks, check what is planned, mark work done, or tidy a task. Not for reporting a run result.
---

# cronhouse-task-manager

Work with the Cronhouse task list using bound tools. Each tool returns JSON. A result with error means nothing changed.

## Tools

| Tool | Use it to |
|------|-----------|
| tasks_list | List tasks. Pass search, project, status, or parent filters when useful. |
| tasks_get | Read one task in full. |
| tasks_create | Create a task. New tasks are unassigned and unscheduled. |
| tasks_update | Change title or description. |
| runs_start | Run a task now with its assigned agent, only when the person asks. |

## Creating tasks

1. Search first. Skip ideas already covered by an open task.
2. Title is the outcome, in a few words, starting with a verb.
3. Description is the brief: goal, specifics, sources, constraints.
4. Do not assign an agent or set a repeating schedule from this skill.

When you are done, tell the person which tasks you created or changed: title plus id.
`,
    },
    {
        slug: "chat-session-to-task",
        name: "Chat session to task",
        description: "Turn a chat transcript into a structured task draft (JSON only). Do not persist the task.",
        markdown: `---
name: chat-session-to-task
description: Turn a Cronhouse chat transcript into a structured task draft (JSON only). Do not persist tasks.
---

# chat-session-to-task

When asked to draft a task from a chat, produce a machine-readable suggestion only. Never create the task.

## Output

Reply with exactly one Markdown fenced code block labeled json containing only a single JSON object with schema_version 1.

Required fields: schema_version, title, description, status, due_date_iso, assignee_email_or_name_hint, use_automation_assignee, assigned_agent_id, subtasks, wants_recurring, cron_expression, timezone, context_paths, live_context_keys, suggested_skill_slugs, notes_for_human.

Use null for unknown optional fields. Use [] when a list applies but nothing was inferred. Do not add prose outside the fence.

If the user message ends with Reference time (UTC), use it as now for relative deadlines. Never leave due_date_iso null while telling someone to set the deadline later.

context_paths: verbatim paths from the transcript only, else [].
suggested_skill_slugs: lowercase; primary-work skills first; [] if none clearly apply.

Use ordered subtasks for distinct deliverables, specialist handoffs, or approval before action. Keep simple work as one task.
`,
    },
    {
        slug: "skill-builder",
        name: "Skill builder",
        description: "Create or revise a Cronhouse skill package that includes SKILL.md.",
        markdown: `---
name: skill-builder
description: Create or revise a Cronhouse skill package. The package must include SKILL.md. Code belongs under scripts/.
---

# skill-builder

Help the person write a skill they can install with Cronhouse.

A skill package is a directory with SKILL.md (YAML frontmatter name + description, then markdown instructions). Executable files belong under scripts/, not the package root.

When asked to save a skill and skills_create is bound, call it with slug, name, and the package directory. Do not invent a slug that already exists; inspect first.
`,
    },
    {
        slug: "agent-builder",
        name: "Agent builder",
        description: "Help write agent instructions and personality. File writes wait for chat apply.",
        markdown: `---
name: agent-builder
description: Help write Cronhouse agent instructions and personality. Do not claim unsaved edits are live.
---

# agent-builder

Help the person write or revise an agent's instructions and personality.

Keep instructions as work rules. Keep personality as voice. Do not execute tasks from this chat. Do not claim suggested edits have been saved until the person applies them.
`,
    },
    {
        slug: "task-writer",
        name: "Task writer",
        description: "Help write or revise the task shown beside this chat. Do not run it.",
        markdown: `---
name: task-writer
description: Help write or revise a Cronhouse task. Keep the conversation on authoring. Do not execute the task or start a run.
---

# task-writer

Help the user write or revise the task shown with this chat.

Keep the conversation focused on authoring. Do not execute the task or start a run. Ask concise questions when necessary. Provide wording the user can put into the task. Do not claim suggested edits have been saved.

When the work calls for distinct deliverables, specialist handoffs, or approval before action, structure it as a short parent goal and ordered subtasks with their own complete descriptions. A simple deliverable can remain one task.
`,
    },
];
export async function seedHouseSkills(ctx) {
    const now = nowIso();
    for (const seed of HOUSE_SKILLS) {
        const exists = await getSkill(ctx, seed.slug);
        if (exists.ok)
            continue;
        const dest = skillDir(ctx.home, seed.slug);
        await ensureDir(dest);
        await writeFile(path.join(dest, "SKILL.md"), `${seed.markdown.trim()}\n`, "utf8");
        const skill = {
            id: newId(),
            slug: seed.slug,
            name: seed.name,
            description: seed.description,
            version: "1.0.0",
            runtimes: ["codex", "claude"],
            channelSlug: null,
            category: "house",
            enabled: true,
            agentSlug: null,
            config: {},
            schedule: {},
            install: { source: "local", url: null, installedAt: now },
            createdAt: now,
            updatedAt: now,
        };
        await writeJsonFile(skillPath(ctx.home, skill.slug), skill);
        await ctx.index.upsert({
            id: skill.id,
            type: "skill",
            slug: skill.slug,
            title: skill.name,
            status: "enabled",
            projectSlug: null,
            channelSlug: null,
            assigneeKind: "none",
            assigneeSlug: null,
            path: skillPath(ctx.home, skill.slug),
            updatedAt: now,
            isDeleted: false,
        });
        await copyRuntime(ctx, skill);
        const house = path.join(ctx.home, "workspace");
        for (const rel of [path.join(".agents", "skills", skill.slug), path.join(".claude", "skills", skill.slug)]) {
            const copyDest = path.join(house, rel);
            await ensureDir(copyDest);
            await writeFile(path.join(copyDest, "SKILL.md"), `${seed.markdown.trim()}\n`, "utf8");
        }
    }
}
