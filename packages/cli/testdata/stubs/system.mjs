// Stands in for schtasks, systemctl, loginctl, crontab, and launchctl, so install tests never touch the host.
// On Windows the stub is node.exe under another name, with this file preloaded. Elsewhere a script imports it.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const TOOLS = ["schtasks", "systemctl", "loginctl", "crontab", "launchctl"];
const name = process.env.FAKE_TOOL ?? path.basename(process.execPath, ".exe").toLowerCase();

if (TOOLS.includes(name)) {
  const dir = process.env.FAKE_DIR;
  // Node resolves its first argument to a path, so "/Create" arrives as "C:\\Create".
  const args = process.env.FAKE_TOOL
    ? process.argv.slice(2)
    : process.argv.slice(1).map((arg, i) => (i === 0 ? `/${path.basename(arg)}` : arg));
  const table = path.join(dir, "crontab.txt");
  const stdin = name === "crontab" && args.includes("-") ? readFileSync(0, "utf8") : undefined;
  appendFileSync(path.join(dir, "system.jsonl"), `${JSON.stringify({ name, args, stdin })}\n`);
  const line = [name, ...args].join(" ");
  // FAKE_SYSTEM_FAIL holds text that makes a matching call fail. "|" separates several.
  if (process.env.FAKE_SYSTEM_FAIL?.split("|").some((text) => line.includes(text))) {
    process.stderr.write("stub refused\n");
    process.exit(1);
  }
  if (stdin !== undefined) writeFileSync(table, stdin);
  else if (name === "crontab") {
    try {
      process.stdout.write(readFileSync(table, "utf8"));
    } catch {
      process.exit(1);
    }
  }
  process.exit(0);
}
