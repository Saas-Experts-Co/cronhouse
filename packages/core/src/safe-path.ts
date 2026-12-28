import path from "node:path";
import { err, ok, type Result } from "./result.js";

/** Reject absolute paths, `..`, and anything that would leave `root`. */
export function resolveInside(root: string, rel: string): Result<string> {
  if (!rel || path.isAbsolute(rel) || rel.includes("\0")) {
    return err("invalid_path", "Path must be relative and stay inside the allowed directory");
  }
  const resolved = path.resolve(root, rel);
  const base = path.resolve(root);
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  if (resolved !== base && !resolved.startsWith(prefix)) {
    return err("invalid_path", "Path must stay inside the allowed directory");
  }
  return ok(resolved);
}
