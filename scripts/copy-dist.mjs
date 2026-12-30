#!/usr/bin/env node
import { cpSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dest = path.join(srcRoot, "dist");
rmSync(dest, { recursive: true, force: true });
const copies = [
  ["packages/core/dist", "core"],
  ["packages/cli/dist", "cronhouse"],
  ["packages/proxy/dist", "proxy"],
];
for (const [from, name] of copies) {
  cpSync(path.join(srcRoot, from), path.join(dest, name), { recursive: true });
}
