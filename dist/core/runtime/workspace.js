import { createHash } from "node:crypto";
import { cp, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ensureDir, writeJsonFile } from "../json-file.js";
import { listAgents } from "../objects/agents.js";
import { listSkills, nativeSkillPath, publishWorkspaceSkill } from "../objects/skills.js";
import { homePaths, skillDir } from "../paths.js";
import { err, ok } from "../result.js";
import { loadNativeDefinition, nativeAgentFolder, nativeRuntimes } from "./agent-defs.js";
import { slugSchema } from "../schemas/shared.js";
const fingerprint = (text) => createHash("sha256").update(text).digest("hex");
/** Project roots work even when the native CLI only discovers files in its current directory. */
export async function publishProjectWorkspaces(ctx) {
    const root = homePaths(ctx.home).workspace;
    const projects = (await readdir(path.join(root, "projects"), { withFileTypes: true }).catch(() => []))
        .filter((entry) => entry.isDirectory() && slugSchema.safeParse(entry.name).success);
    if (!projects.length)
        return;
    const agents = await listAgents(ctx, { status: "active" });
    const skills = await listSkills(ctx);
    if (!agents.ok || !skills.ok)
        return;
    const shared = new Map();
    for (const file of ["AGENTS.md", "CLAUDE.md"]) {
        shared.set(file, await readFile(path.join(root, file), "utf8"));
    }
    for (const agent of agents.data.filter((entry) => entry.isGlobal)) {
        for (const runtime of nativeRuntimes(agent.runtime)) {
            const definition = await loadNativeDefinition(root, agent, runtime);
            if (definition.ok) {
                const relative = path.join(nativeAgentFolder(runtime), definition.data.launch.name + path.extname(definition.data.filename));
                shared.set(relative, definition.data.text);
            }
        }
    }
    for (const { name } of projects) {
        const directory = path.join(root, "projects", name);
        const manifest = path.join(directory, ".cronhouse-project-view.json");
        const previous = await readFile(manifest, "utf8").then(JSON.parse).catch(() => ({}));
        const next = {};
        for (const [relative, text] of shared) {
            const file = path.join(directory, relative);
            const current = await readFile(file, "utf8").catch(() => null);
            if (current === null || fingerprint(current) === previous[relative]) {
                await ensureDir(path.dirname(file));
                if (current !== text) {
                    try {
                        await writeFile(file, text, { flag: current === null ? "wx" : "w" });
                    }
                    catch (error) {
                        if (error.code !== "EEXIST")
                            throw error;
                        continue;
                    }
                }
                next[relative] = fingerprint(text);
            }
        }
        for (const [relative, expected] of Object.entries(previous)) {
            if (shared.has(relative) || !/^\.(?:codex|claude)[\\/]agents[\\/][a-z][a-z0-9_-]*\.(?:toml|md)$/.test(relative))
                continue;
            const file = path.join(directory, relative);
            const current = await readFile(file, "utf8").catch(() => null);
            if (current !== null && fingerprint(current) === expected)
                await unlink(file);
        }
        if (JSON.stringify(next) !== JSON.stringify(previous))
            await writeJsonFile(manifest, next);
        for (const skill of skills.data)
            await publishWorkspaceSkill(ctx, skill, directory);
    }
}
export async function prepareRuntimeWorkspace(ctx, work, scope) {
    const root = homePaths(ctx.home).workspace;
    const { runtime, agent, project, channel, selected } = scope;
    const listedAgents = await listAgents(ctx, { runtime, status: "active" });
    if (!listedAgents.ok)
        return listedAgents;
    const listedSkills = await listSkills(ctx, { enabled: true, runtime });
    if (!listedSkills.ok)
        return listedSkills;
    try {
        await ensureDir(work);
        const instructions = await readFile(path.join(root, "AGENTS.md"), "utf8");
        await writeFile(path.join(work, "AGENTS.md"), instructions);
        if (runtime === "claude") {
            const claude = await readFile(path.join(root, "CLAUDE.md"), "utf8").catch(() => "@AGENTS.md\n");
            await writeFile(path.join(work, "CLAUDE.md"), claude);
        }
        const definitions = new Map();
        for (const candidate of listedAgents.data) {
            if (!candidate.isGlobal && (!project || !candidate.projectSlugs.includes(project)))
                continue;
            const resolved = candidate.id === agent?.id && selected ? ok(selected) : await loadNativeDefinition(root, candidate, runtime);
            if (!resolved.ok)
                return resolved;
            const definition = resolved.data;
            const name = definition.launch.name;
            if (definitions.has(name))
                return err("conflict", `Multiple ${runtime} agents named ${name} in this workspace`);
            definitions.set(name, definition);
        }
        const folder = path.join(work, nativeAgentFolder(runtime));
        await ensureDir(folder);
        for (const [name, definition] of definitions) {
            const extension = path.extname(definition.filename);
            await writeFile(path.join(folder, `${name}${extension}`), definition.text);
        }
        for (const skill of listedSkills.data) {
            if (skill.agentSlug && skill.agentSlug !== agent?.slug)
                continue;
            if (skill.channelSlug && skill.channelSlug !== channel)
                continue;
            const source = skillDir(ctx.home, skill.slug);
            await cp(source, nativeSkillPath(work, runtime, skill.slug), {
                recursive: true,
                filter: (file) => file !== path.join(source, "skill.json"),
            });
        }
        return ok(undefined);
    }
    catch (error) {
        return err("io", `Cannot prepare the ${runtime} work directory: ${error.message}`);
    }
}
