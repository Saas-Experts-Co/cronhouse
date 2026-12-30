import { writeFile } from "node:fs/promises";
import path from "node:path";
import { ensureDir, readJsonFile, writeJsonFile } from "../json-file.js";
import { newId } from "../ids.js";
import { defaultHome, homePaths, projectDir } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import type { InstallationConfig } from "../schemas/config.js";
import { projectSchema } from "../schemas/project.js";
import { nowIso } from "../time.js";
import { readConfig } from "./config.js";
import { openIndex } from "../index-db/open.js";
import type { Actor, Ctx } from "../context.js";
import { bindApi, type CronhouseApi } from "../api.js";

export type CreateHomeInput = {
  home?: string;
  driver?: "sqlite" | "postgres";
  postgresUrl?: string;
  runtimes?: Array<"codex" | "claude">;
  force?: boolean;
};

const HOUSE_AGENTS = `# Cronhouse

You work on tasks for this installation. Stay inside the run directory given in the contract.
Quote fixture and task ids exactly. Do not invent rows. Do not print secret values.

Context files listed on the task are copied into this working directory. Read them. Use bound tools:
- runs_setStep, tasks_spawnSubtask, runs_setPlan, proposals_create, proposals_regenerate, reports_write, runs_fail, secrets_resolve, analyze_task_run_failure
- Chat also has tasks_list, tasks_get, tasks_create, tasks_update, skills_create, skills_update, runs_start

secrets_resolve returns only which vault won (project or workspace). Never print secret values.

End every task turn with a JSON object that includes "cronhouse_result": 1.
`;

export async function createHome(input: CreateHomeInput = {}): Promise<Result<CronhouseApi>> {
  const home = input.home || defaultHome();
  const existing = await readConfig(home);
  if (existing.ok && !input.force) {
    return err("already_initialized", `Home already exists at ${home}. Pass force to recreate config.`);
  }

  const driver = input.driver ?? "sqlite";
  const config: InstallationConfig = {
    schemaVersion: 1,
    home,
    index:
      driver === "postgres"
        ? { driver: "postgres", postgresUrl: input.postgresUrl }
        : { driver: "sqlite", sqlitePath: "index.sqlite" },
    runtimes: input.runtimes ?? [],
    defaultRuntime: input.runtimes?.[0] ?? null,
    vault: { bin: process.env.CRONHOUSE_TVAULT_BIN || "tvault", workspaceDir: "vault" },
  };

  const p = homePaths(home);
  await ensureDir(p.users);
  await ensureDir(p.channels);
  await ensureDir(p.tags);
  await ensureDir(p.vault);
  await ensureDir(p.projects);
  await ensureDir(p.agents);
  await ensureDir(p.skills);
  await ensureDir(p.notifications);
  await ensureDir(p.chats);
  await ensureDir(p.workspace);
  for (const [file, text] of [["AGENTS.md", HOUSE_AGENTS], ["CLAUDE.md", "@AGENTS.md\n"]] as const) {
    await writeFile(path.join(p.workspace, file), text, { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  }
  const { writeHouseAgentDefs } = await import("../runtime/agent-defs.js");
  await writeHouseAgentDefs(p.workspace);

  const written = await writeJsonFile(p.config, config);
  if (!written.ok) return written;

  const index = await openIndex(home, config);
  const now = nowIso();
  const projDir = projectDir(home, "default");
  // --force recreates the config, not the project that is already there.
  const kept = await readJsonFile(path.join(projDir, "project.json"), projectSchema);
  const defaultProject = kept.ok ? kept.data : {
    id: newId(),
    name: "Default",
    slug: "default",
    website: null,
    websiteRepositoryUrl: null,
    description: null,
    instructionsMarkdown: null,
    sitemapUrl: null,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
  };
  await ensureDir(path.join(projDir, "assets"));
  await ensureDir(path.join(projDir, "vault"));
  await ensureDir(path.join(projDir, "tasks"));
  await writeJsonFile(path.join(projDir, "project.json"), defaultProject);
  await index.upsert({
    id: defaultProject.id,
    type: "project",
    slug: "default",
    title: defaultProject.name,
    status: null,
    projectSlug: "default",
    channelSlug: null,
    assigneeKind: "none",
    assigneeSlug: null,
    path: path.join(projDir, "project.json"),
    updatedAt: now,
    isDeleted: false,
  });

  const ctx: Ctx = { home, config, index };
  const { seedHouseSkills } = await import("../seed/house-skills.js");
  await seedHouseSkills(ctx);
  return ok(bindApi(ctx));
}

export async function openHome(home?: string, actor?: Actor): Promise<Result<CronhouseApi>> {
  const resolved = home || defaultHome();
  const cfg = await readConfig(resolved);
  if (!cfg.ok) return cfg;
  const index = await openIndex(resolved, cfg.data);
  const ctx: Ctx = { home: resolved, config: cfg.data, index };
  const { seedHouseSkills } = await import("../seed/house-skills.js");
  await seedHouseSkills(ctx);
  const { writeHouseAgentDefs } = await import("../runtime/agent-defs.js");
  await writeHouseAgentDefs(homePaths(resolved).workspace);
  const { migrateNativeAgents } = await import("../objects/agents.js");
  await migrateNativeAgents(ctx);
  const { listSkills, publishWorkspaceSkill } = await import("../objects/skills.js");
  const skills = await listSkills(ctx);
  if (skills.ok) for (const skill of skills.data) await publishWorkspaceSkill(ctx, skill, homePaths(resolved).workspace);
  const { publishProjectWorkspaces } = await import("../runtime/workspace.js");
  await publishProjectWorkspaces(ctx);
  return ok(bindApi(actor ? { ...ctx, actor } : ctx));
}
