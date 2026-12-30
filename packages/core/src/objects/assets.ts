import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Ctx } from "../context.js";
import { projectAssetsDir } from "../paths.js";
import { err, ok, type Result } from "../result.js";
import { resolveInside } from "../safe-path.js";
import { getProject } from "./projects.js";

export type AssetInfo = {
  relPath: string;
  bytes: number;
  summary: string | null;
};

async function assetsRoot(ctx: Ctx, projectSlug: string): Promise<Result<string>> {
  const project = await getProject(ctx, projectSlug);
  if (!project.ok) return project;
  return ok(projectAssetsDir(ctx.home, project.data.slug));
}

const isFile = async (file: string) => (await stat(file).catch(() => null))?.isFile() ?? false;

async function readSummary(file: string): Promise<string | null> {
  try {
    return (await readFile(`${file}.summary.txt`, "utf8")).trim() || null;
  } catch {
    return null;
  }
}

export async function listAssets(
  ctx: Ctx,
  projectSlug: string,
  prefix = "",
): Promise<Result<AssetInfo[]>> {
  const root = await assetsRoot(ctx, projectSlug);
  if (!root.ok) return root;
  const base = root.data;
  const start = prefix ? resolveInside(base, prefix) : ok(base);
  if (!start.ok) return start;
  const out: AssetInfo[] = [];
  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.endsWith(".summary.txt")) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full);
        continue;
      }
      const s = await stat(full);
      out.push({
        relPath: path.relative(base, full).replaceAll("\\", "/"),
        bytes: s.size,
        summary: await readSummary(full),
      });
    }
  }
  await walk(start.data);
  out.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return ok(out);
}

export async function putAsset(
  ctx: Ctx,
  projectSlug: string,
  relPath: string,
  localFile: string,
): Promise<Result<AssetInfo>> {
  const root = await assetsRoot(ctx, projectSlug);
  if (!root.ok) return root;
  const dest = resolveInside(root.data, relPath);
  if (!dest.ok) return dest;
  if (!(await isFile(localFile))) return err("not_found", `File not found: ${localFile}`);
  await mkdir(path.dirname(dest.data), { recursive: true });
  await cp(localFile, dest.data);
  const s = await stat(dest.data);
  return ok({
    relPath: path.relative(root.data, dest.data).replaceAll("\\", "/"),
    bytes: s.size,
    summary: await readSummary(dest.data),
  });
}

export async function getAsset(
  ctx: Ctx,
  projectSlug: string,
  relPath: string,
  outFile?: string,
): Promise<Result<{ path: string }>> {
  const root = await assetsRoot(ctx, projectSlug);
  if (!root.ok) return root;
  const src = resolveInside(root.data, relPath);
  if (!src.ok) return src;
  if (!(await isFile(src.data))) return err("not_found", `Asset not found: ${relPath}`);
  if (outFile) {
    await mkdir(path.dirname(outFile), { recursive: true });
    await cp(src.data, outFile);
    return ok({ path: outFile });
  }
  return ok({ path: src.data });
}

export async function moveAsset(
  ctx: Ctx,
  projectSlug: string,
  from: string,
  to: string,
): Promise<Result<AssetInfo>> {
  const root = await assetsRoot(ctx, projectSlug);
  if (!root.ok) return root;
  const src = resolveInside(root.data, from);
  const dest = resolveInside(root.data, to);
  if (!src.ok) return src;
  if (!dest.ok) return dest;
  if (!(await isFile(src.data))) return err("not_found", `Asset not found: ${from}`);
  await mkdir(path.dirname(dest.data), { recursive: true });
  await rename(src.data, dest.data);
  try {
    await rename(`${src.data}.summary.txt`, `${dest.data}.summary.txt`);
  } catch {
    /* no summary */
  }
  const s = await stat(dest.data);
  return ok({
    relPath: path.relative(root.data, dest.data).replaceAll("\\", "/"),
    bytes: s.size,
    summary: await readSummary(dest.data),
  });
}

export async function removeAsset(
  ctx: Ctx,
  projectSlug: string,
  relPath: string,
): Promise<Result<{ relPath: string }>> {
  const root = await assetsRoot(ctx, projectSlug);
  if (!root.ok) return root;
  const dest = resolveInside(root.data, relPath);
  if (!dest.ok) return dest;
  await rm(dest.data, { force: true });
  await rm(`${dest.data}.summary.txt`, { force: true });
  return ok({ relPath });
}

export async function setAssetSummary(
  ctx: Ctx,
  projectSlug: string,
  relPath: string,
  text: string,
): Promise<Result<{ relPath: string }>> {
  const root = await assetsRoot(ctx, projectSlug);
  if (!root.ok) return root;
  const dest = resolveInside(root.data, relPath);
  if (!dest.ok) return dest;
  await writeFile(`${dest.data}.summary.txt`, `${text.trim()}\n`, "utf8");
  return ok({ relPath });
}
