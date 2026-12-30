#!/usr/bin/env node
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const wrapper = path.join(srcRoot, "scripts", "cronhouse.mjs");
const home = path.resolve(srcRoot, "..", "workspace");

function npmPrefix() {
  return execSync("npm prefix -g", { encoding: "utf8" }).trim();
}

function pnpmBin() {
  try {
    return execSync("pnpm bin -g", { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    return path.join(os.homedir(), "AppData", "Local", "pnpm");
  }
}

function psSingle(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function writeWindowsShims(dir) {
  mkdirSync(dir, { recursive: true });
  for (const name of ["crh", "cronhouse"]) {
    writeFileSync(
      path.join(dir, `${name}.cmd`),
      `@ECHO off
SET "CRONHOUSE_HOME=${home}"
node "${wrapper}" %*
`,
      "utf8",
    );
    writeFileSync(
      path.join(dir, `${name}.ps1`),
      `#!/usr/bin/env pwsh
$env:CRONHOUSE_HOME = ${psSingle(home)}
& node ${psSingle(wrapper)} @args
exit $LASTEXITCODE
`,
      "utf8",
    );
    writeFileSync(
      path.join(dir, name),
      `#!/bin/sh
export CRONHOUSE_HOME=${JSON.stringify(home)}
exec node ${JSON.stringify(wrapper)} "$@"
`,
      { encoding: "utf8", mode: 0o755 },
    );
  }
}

function writeUnixShims(dir) {
  mkdirSync(dir, { recursive: true });
  for (const name of ["crh", "cronhouse"]) {
    const file = path.join(dir, name);
    writeFileSync(
      file,
      `#!/bin/sh
export CRONHOUSE_HOME=${JSON.stringify(home)}
exec node ${JSON.stringify(wrapper)} "$@"
`,
      { encoding: "utf8", mode: 0o755 },
    );
  }
}

const dirs = new Set([npmPrefix()]);
if (process.platform === "win32") dirs.add(pnpmBin());

for (const dir of dirs) {
  if (process.platform === "win32") writeWindowsShims(dir);
  else writeUnixShims(dir);
}

if (process.platform === "win32") {
  execSync(`setx CRONHOUSE_HOME "${home}"`, { stdio: "pipe" });
} else {
  process.stdout.write(`Set CRONHOUSE_HOME=${home} in your shell profile if it is not already set.\n`);
}

process.stdout.write(`crh -> ${wrapper}\nCRONHOUSE_HOME=${home}\n`);
for (const dir of dirs) process.stdout.write(`linked in ${dir}\n`);
