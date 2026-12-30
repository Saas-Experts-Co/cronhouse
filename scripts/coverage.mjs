// Runs the test suite with V8 coverage and requires 95% of lines in core, cli, and proxy.
// Every CLI command, daemon, and agent tool server is a separate process, and all of them count.
import { spawnSync, spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const base = path.join(root, "temp", "coverage");
const raw = path.join(base, "raw");
const kept = path.join(base, "kept");
const LINES = 95;
// A test server. The PostgreSQL groups run again on it when this is set.
const POSTGRES = "CRONHOUSE_TEST_POSTGRES_URL";
const PACKAGES = {
  // context.ts and types.ts hold only types, so there is nothing in them to run.
  core: ["packages/core/src/context.ts", "packages/core/src/index-db/types.ts"],
  cli: ["packages/cli/src/scenarios/**", "packages/cli/src/*.test.ts"],
  proxy: [],
};

rmSync(base, { recursive: true, force: true });
mkdirSync(raw, { recursive: true });
mkdirSync(kept, { recursive: true });
if (spawnSync("pnpm build", { cwd: root, stdio: "inherit", shell: true }).status !== 0) process.exit(1);

/** Each process writes megabytes about its dependencies. Keep only our packages, and clear the rest as we go. */
function sweep(all = false) {
  for (const name of readdirSync(raw)) {
    const file = path.join(raw, name);
    try {
      if (!all && Date.now() - statSync(file).mtimeMs < 3000) continue;
      const data = JSON.parse(readFileSync(file, "utf8"));
      const ours = (url) => /\/packages\/(core|cli|proxy)\/dist\//.test(url) || /\/dist\/(core|cronhouse|proxy)\//.test(url);
      // tsx rewrites files as it loads them, so the test runner's own offsets do not match the build.
      const runner = data.result.some((entry) => entry.url.endsWith(".test.ts"));
      const result = runner ? [] : data.result.filter((entry) => ours(entry.url));
      const maps = Object.fromEntries(Object.entries(data["source-map-cache"] ?? {}).filter(([url]) => ours(url)));
      if (result.length) writeFileSync(path.join(kept, name), JSON.stringify({ result, "source-map-cache": maps }));
      rmSync(file, { force: true });
    } catch {
      if (all) rmSync(file, { force: true });
    }
  }
}

const timer = setInterval(sweep, 5000);
const test = (postgresUrl) =>
  new Promise((resolve) => {
    const env = { ...process.env, NODE_V8_COVERAGE: raw };
    delete env[POSTGRES];
    if (postgresUrl) env[POSTGRES] = postgresUrl;
    const child = spawn("pnpm --filter @cronhouse/cli test", { cwd: root, stdio: "inherit", shell: true, env });
    child.on("close", (code) => resolve(code === 0));
  });
let failed = !(await test());
const postgresUrl = process.env[POSTGRES];
if (postgresUrl) failed = !(await test(postgresUrl)) || failed;
else {
  PACKAGES.core.push("packages/core/src/index-db/postgres.ts", "packages/core/src/index-db/pg.schema.ts");
  console.log(`\n${POSTGRES} is not set, so the PostgreSQL index is not measured. CI sets it.`);
}
clearInterval(timer);
sweep(true);

const c8 = path.join(root, "node_modules", "c8", "bin", "c8.js");
for (const [name, exclude] of Object.entries(PACKAGES)) {
  console.log(`\n@cronhouse/${name}`);
  const args = [
    c8, "report", "--all", "--exclude-after-remap", "--merge-async",
    "--temp-directory", kept,
    "--reports-dir", path.join(base, name),
    "--src", path.join(root, "packages", name, "src"),
    "--include", `packages/${name}/src/**`,
    ...exclude.flatMap((pattern) => ["--exclude", pattern]),
    "--reporter", "text", "--reporter", "json-summary",
    "--check-coverage", "--lines", String(LINES), "--functions", "0", "--branches", "0", "--statements", "0",
  ];
  const done = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
  if (done.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
