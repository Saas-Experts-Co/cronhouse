import { createHash } from "node:crypto";
import { lstat, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { RuntimeKind } from "../adapters/types.js";
import { ensureDir } from "../json-file.js";
import { err, ok, type Result } from "../result.js";
import { nativeAgentLaunchSchema, type Agent, type NativeAgentLaunch } from "../schemas/agent.js";
import { slugSchema } from "../schemas/shared.js";

type Definition = NonNullable<NonNullable<Agent["nativeDefinitions"]>[RuntimeKind]>;
type DefinitionInput = Pick<Agent, "slug" | "name" | "description" | "instructions" | "personality" | "model"> & { runtime?: Agent["runtime"] };
export type NativeDefinition = { filename: string; text: string; launch: NativeAgentLaunch; model: string | null };

export const nativeRuntimes = (runtime: Agent["runtime"]): RuntimeKind[] =>
  runtime === "both" ? ["codex", "claude"] : [runtime];

export function nativeAgentFolder(runtime: RuntimeKind): string {
  return path.join(runtime === "codex" ? ".codex" : ".claude", "agents");
}

function definitionText(runtime: RuntimeKind, agent: DefinitionInput): string {
  const description = agent.description?.trim() || agent.name;
  const instructions = [agent.instructions?.trim(), agent.personality?.trim()].filter(Boolean).join("\n\n") ||
    "Work on cronhouse tasks and keep your output in the run directory described in the task contract.";
  const model = runtime === "claude" && agent.runtime === "both" ? null : agent.model;
  const base = { name: agent.slug, description, ...(model ? { model } : {}) };
  return runtime === "codex"
    ? stringifyToml({ ...base, developer_instructions: instructions })
    : `---\n${stringifyYaml(base)}---\n\n${instructions}\n`;
}

function workingDirectory(agent: Agent): string {
  return !agent.isGlobal && agent.projectSlugs[0] ? path.join("projects", agent.projectSlugs[0]) : "";
}

function filenameFor(runtime: RuntimeKind, name: string): string {
  return `${name}.${runtime === "codex" ? "toml" : "md"}`;
}

function parseDefinition(runtime: RuntimeKind, filename: string, text: string): NativeDefinition {
  const markdown = runtime === "claude" ? /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text) : null;
  const fields: Record<string, unknown> = runtime === "codex" ? parseToml(text) : parseYaml(markdown?.[1] ?? "") ?? {};
  if (typeof fields.description !== "string" || !fields.description.trim()) throw new Error("description is required");
  const instructions = runtime === "codex" ? fields.developer_instructions : markdown?.[2]?.trim();
  if (typeof instructions !== "string" || !instructions.trim()) throw new Error("instructions are required");
  const launch = nativeAgentLaunchSchema.parse({
    name: fields.name,
    instructions: runtime === "codex" ? instructions : undefined,
    effort: fields.model_reasoning_effort,
    summary: fields.model_reasoning_summary,
    verbosity: fields.model_verbosity,
    features: fields.features,
    skills: fields.skills,
  });
  return { filename, text, launch, model: typeof fields.model === "string" && fields.model !== "inherit" ? fields.model : null };
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function nativeFolder(workspace: string, relative: string): Promise<string> {
  const root = await realpath(workspace);
  let current = root;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    await ensureDir(current);
    if ((await lstat(current)).isSymbolicLink()) throw new Error(`Native agent directory is a symbolic link: ${current}`);
  }
  return current;
}

export async function createNativeDefinitions(
  workspace: string,
  agent: Agent,
  adopted: Partial<Record<RuntimeKind, string>>,
  others: Agent[],
): Promise<Result<NonNullable<Agent["nativeDefinitions"]>>> {
  const definitions: NonNullable<Agent["nativeDefinitions"]> = {};
  const created: string[] = [];
  try {
    if (agent.slug === "cronhouse") throw new Error("cronhouse is reserved for the workspace's built-in agent");
    for (const runtime of nativeRuntimes(agent.runtime)) {
      const directory = path.join(workingDirectory(agent), nativeAgentFolder(runtime));
      const filename = adopted[runtime] ?? filenameFor(runtime, agent.slug);
      const ext = runtime === "codex" ? ".toml" : ".md";
      if (!filename.endsWith(ext) || !slugSchema.safeParse(filename.slice(0, -ext.length)).success) {
        throw new Error(`Provide a ${runtime} definition filename from ${directory}`);
      }
      const file = path.join(await nativeFolder(workspace, directory), filename);
      if (adopted[runtime] && !(await lstat(file)).isFile()) throw new Error(`Expected a regular file: ${filename}`);
      const text = adopted[runtime] ? await readFile(file, "utf8") : definitionText(runtime, agent);
      const native = parseDefinition(runtime, filename, text);
      const relativePath = path.join(directory, filename).split(path.sep).join("/");
      if (native.launch.name === "cronhouse" || others.some((other) => {
        const existing = other.nativeDefinitions?.[runtime];
        const overlap = agent.isGlobal || other.isGlobal || agent.projectSlugs.some((slug) => other.projectSlugs.includes(slug));
        return existing?.path === relativePath || (overlap && (existing?.name ?? other.slug) === native.launch.name && nativeRuntimes(other.runtime).includes(runtime));
      })) throw new Error(`Native ${runtime} agent is already registered: ${native.launch.name}`);
      if (!adopted[runtime]) {
        await writeFile(file, text, { flag: "wx" });
        created.push(file);
      }
      definitions[runtime] = { path: relativePath, name: native.launch.name, ...(adopted[runtime] ? {} : { generatedHash: hash(text) }) };
    }
    return ok(definitions);
  } catch (error) {
    await Promise.all(created.map((file) => unlink(file)));
    const code = (error as NodeJS.ErrnoException).code;
    return err(code === "EEXIST" ? "conflict" : "invalid_object", `Cannot register native agent ${agent.slug}: ${(error as Error).message}`);
  }
}

async function readRegistered(workspace: string, agent: Agent, runtime: RuntimeKind, ref: Definition) {
  const directory = path.join(workingDirectory(agent), nativeAgentFolder(runtime));
  const filename = path.posix.basename(ref.path);
  const extension = runtime === "codex" ? ".toml" : ".md";
  if (!filename.endsWith(extension) || !slugSchema.safeParse(filename.slice(0, -extension.length)).success) throw new Error("Invalid native agent filename");
  if (path.posix.join(directory.split(path.sep).join("/"), filename) !== ref.path) throw new Error("Definition is outside the agent's scope");
  const file = path.join(await nativeFolder(workspace, directory), filename);
  if (!(await lstat(file)).isFile()) throw new Error(`Expected a regular file: ${ref.path}`);
  const text = await readFile(file, "utf8");
  const native = parseDefinition(runtime, filename, text);
  if (native.launch.name !== ref.name) throw new Error(`The native name changed from ${ref.name} to ${native.launch.name}`);
  return { file, native };
}

export async function loadNativeDefinition(workspace: string, agent: Agent, runtime: RuntimeKind): Promise<Result<NativeDefinition>> {
  try {
    const ref = agent.nativeDefinitions?.[runtime];
    if (ref) return ok((await readRegistered(workspace, agent, runtime, ref)).native);
    if (agent.nativeDefinitions) throw new Error(`No ${runtime} definition is registered`);
    return ok(parseDefinition(runtime, filenameFor(runtime, agent.slug), definitionText(runtime, agent)));
  } catch (error) {
    return err("invalid_object", `Cannot load ${runtime} agent ${agent.slug}: ${(error as Error).message}`);
  }
}

export async function updateOwnedDefinitions(workspace: string, current: Agent, next: Agent): Promise<void> {
  for (const runtime of nativeRuntimes(current.runtime)) {
    const ref = current.nativeDefinitions?.[runtime];
    if (!ref?.generatedHash) continue;
    const stored = await readRegistered(workspace, current, runtime, ref).catch(() => null);
    if (!stored || hash(stored.native.text) !== ref.generatedHash) continue;
    const text = definitionText(runtime, next);
    await writeFile(stored.file, text);
    next.nativeDefinitions = { ...next.nativeDefinitions, [runtime]: { ...ref, generatedHash: hash(text) } };
  }
}

export async function retireOwnedDefinitions(workspace: string, agent: Agent): Promise<void> {
  for (const runtime of nativeRuntimes(agent.runtime)) {
    const ref = agent.nativeDefinitions?.[runtime];
    if (!ref?.generatedHash) continue;
    const stored = await readRegistered(workspace, agent, runtime, ref).catch(() => null);
    if (stored && hash(stored.native.text) === ref.generatedHash) await rename(stored.file, `${stored.file}.retired`);
  }
}

export async function writeHouseAgentDefs(workspace: string): Promise<void> {
  const agent = { slug: "cronhouse", name: "Cronhouse", description: "House agent for cronhouse tasks and chat", instructions: null, model: null, personality: null };
  for (const runtime of nativeRuntimes("both")) {
    const file = path.join(await nativeFolder(workspace, nativeAgentFolder(runtime)), filenameFor(runtime, agent.slug));
    await writeFile(file, definitionText(runtime, agent), { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
  }
}
