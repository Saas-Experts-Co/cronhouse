import { mkdirSync, readFileSync, readdirSync, writeFileSync, copyFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = process.argv[2];
if (!output) throw new Error("Usage: node scripts/package-git-install.mjs <new-package-directory>");

const packages = ["core", "proxy", "cli"];
const manifests = packages.map((name) => readJson(path.join(root, "packages", name, "package.json")));
const cli = manifests.at(-1);
const dependencies = {};
for (const manifest of manifests) {
  if (manifest.version !== cli.version) throw new Error(`Version mismatch in ${manifest.name}`);
  for (const [name, version] of Object.entries(manifest.dependencies)) {
    if (version.startsWith("workspace:")) continue;
    if (dependencies[name] && dependencies[name] !== version) {
      throw new Error(`Conflicting versions of ${name}`);
    }
    dependencies[name] = version;
  }
}

const imports = {
  "#cronhouse/core": "./dist/core/index.js",
  "#cronhouse/proxy": "./dist/proxy/index.js",
  "#cronhouse/proxy/client": "./dist/proxy/client.js",
};

const target = path.resolve(output);
mkdirSync(target);
for (const name of packages) {
  copyJavaScript(path.join(root, "packages", name, "dist"), path.join(target, "dist", name));
}
copyFileSync(path.join(root, "LICENSE"), path.join(target, "LICENSE"));
writeFileSync(path.join(target, "package.json"), JSON.stringify({
  name: "cronhouse",
  version: cli.version,
  description: "Task and workflow management with a local daemon and HTTPS API",
  license: cli.license,
  type: "module",
  engines: cli.engines,
  bin: Object.fromEntries(Object.keys(cli.bin).map((name) => [name, "./dist/cli/bin.js"])),
  files: ["dist", "LICENSE"],
  imports,
  dependencies: Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b))),
}, null, 2) + "\n");

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function copyJavaScript(source, destination) {
  mkdirSync(destination, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) {
      copyJavaScript(from, to);
    } else if (entry.name.endsWith(".js")) {
      const code = readFileSync(from, "utf8")
        .replace(/(["'])@cronhouse\/(core|proxy(?:\/client)?)\1/g, "$1#cronhouse/$2$1")
        .replace(/\r?\n\/\/# sourceMappingURL=[^\r\n]*$/, "\n");
      writeFileSync(to, code, { mode: entry.name === "bin.js" ? 0o755 : 0o644 });
    }
  }
}
