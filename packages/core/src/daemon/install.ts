import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Ctx } from "../context.js";
import { err, ok, type Err, type Result } from "../result.js";
import { selfCommand } from "./self-command.js";

const LAUNCHD_LABEL = "com.cronhouse.daemon";
const CRON_MARK = "# cronhouse-watchdog";

const quoted = (args: string[]) => args.map((a) => (/[\s"]/.test(a) ? `"${a.replaceAll('"', '\\"')}"` : a)).join(" ");
const daemonArgs = (home: string, ...args: string[]) => [...selfCommand(), "daemon", ...args, "--home", home];

function failed(what: string, result: SpawnSyncReturns<string>): Err {
  const detail = result.error?.message ?? (result.stderr?.trim() || `exit ${result.status}`);
  return err("unavailable", `${what}: ${detail}`);
}

export async function daemonInstall(ctx: Ctx, opts: { system?: boolean; acceptRisk?: boolean } = {}): Promise<Result<{ method: string }>> {
  if (opts.system) {
    return err("invalid_object", "--system is not supported. Cronhouse installs for the current user only.");
  }
  if (opts.acceptRisk !== true) return err("risk_not_accepted", "Accept the unattended agent access warning before installing the daemon.");
  if (process.platform === "win32") return installSchtasks(ctx);
  if (process.platform === "darwin") return installLaunchd(ctx);
  return installUnix(ctx);
}

function installSchtasks(ctx: Ctx): Result<{ method: string }> {
  const create = (name: string, extra: string[]) =>
    spawnSync(
      "schtasks",
      ["/Create", "/TN", name, "/TR", quoted(daemonArgs(ctx.home, "ensure")), "/F", ...extra],
      { encoding: "utf8", windowsHide: true },
    );
  const logon = create("CronhouseDaemon", ["/SC", "ONLOGON"]);
  if (logon.status !== 0) return failed("Could not create the logon task", logon);
  const minute = create("CronhouseWatchdog", ["/SC", "MINUTE", "/MO", "1"]);
  if (minute.status !== 0) return failed("The logon task was created, but the one-minute watchdog was not", minute);
  return ok({ method: "schtasks" });
}

const plistPath = () => path.join(os.homedir(), "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
const launchdDomain = () => `gui/${process.getuid?.() ?? 0}`;

async function installLaunchd(ctx: Ctx): Promise<Result<{ method: string }>> {
  const xml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const args = daemonArgs(ctx.home, "start", "--foreground").map((a) => `    <string>${xml(a)}</string>`);
  // KeepAlive restarts a crashed daemon, so launchd needs no separate watchdog.
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args.join("\n")}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
</dict>
</plist>
`;
  const file = plistPath();
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, plist, "utf8");
  // Unload an earlier install first. This fails harmlessly when there is none.
  spawnSync("launchctl", ["bootout", `${launchdDomain()}/${LAUNCHD_LABEL}`], { encoding: "utf8" });
  const loaded = spawnSync("launchctl", ["bootstrap", launchdDomain(), file], { encoding: "utf8" });
  if (loaded.status !== 0) return failed("Could not load the launchd agent", loaded);
  return ok({ method: "launchd" });
}

async function installUnix(ctx: Ctx): Promise<Result<{ method: string }>> {
  // systemd expands % in unit files.
  const exec = (...args: string[]) => quoted(daemonArgs(ctx.home, ...args)).replaceAll("%", "%%");
  const unit = `[Unit]
Description=Cronhouse daemon
After=default.target

[Service]
Type=simple
ExecStart=${exec("start", "--foreground")}
Restart=on-failure

[Install]
WantedBy=default.target
`;
  const timer = `[Unit]
Description=Cronhouse watchdog

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
Persistent=true

[Install]
WantedBy=timers.target
`;
  const systemdUser = path.join(os.homedir(), ".config", "systemd", "user");
  const systemctl = spawnSync("systemctl", ["--user", "status"], { encoding: "utf8" });
  if (systemctl.status === 0 || systemctl.status === 3) {
    await mkdir(systemdUser, { recursive: true });
    await writeFile(path.join(systemdUser, "cronhouse.service"), unit, "utf8");
    await writeFile(
      path.join(systemdUser, "cronhouse-watchdog.service"),
      `[Unit]\nDescription=Cronhouse ensure\n[Service]\nType=oneshot\nExecStart=${exec("ensure")}\n`,
      "utf8",
    );
    await writeFile(path.join(systemdUser, "cronhouse-watchdog.timer"), timer, "utf8");
    spawnSync("systemctl", ["--user", "daemon-reload"], { encoding: "utf8" });
    spawnSync("systemctl", ["--user", "enable", "--now", "cronhouse.service"], { encoding: "utf8" });
    spawnSync("systemctl", ["--user", "enable", "--now", "cronhouse-watchdog.timer"], { encoding: "utf8" });
    spawnSync("loginctl", ["enable-linger", os.userInfo().username], { encoding: "utf8" });
    return ok({ method: "systemd-user" });
  }

  // cron treats an unescaped % as a newline.
  const line = `* * * * * ${quoted(daemonArgs(ctx.home, "ensure")).replaceAll("%", "\\%")} ${CRON_MARK}`;
  const others = readCrontab().filter((l) => !isOurs(l));
  const written = spawnSync("crontab", ["-"], { input: `${[...others, line].join("\n")}\n`, encoding: "utf8" });
  if (written.status !== 0) return failed("Could not update the crontab", written);
  return ok({ method: "crontab" });
}

// The second form is what earlier versions wrote.
const isOurs = (line: string) => line.includes(CRON_MARK) || line.includes("cronhouse daemon ensure");

function readCrontab(): string[] {
  const current = spawnSync("crontab", ["-l"], { encoding: "utf8" });
  return current.status === 0 ? current.stdout.split(/\r?\n/).filter(Boolean) : [];
}

export async function daemonUninstall(_ctx: Ctx): Promise<Result<{ method: string }>> {
  if (process.platform === "win32") {
    spawnSync("schtasks", ["/Delete", "/TN", "CronhouseDaemon", "/F"], { windowsHide: true });
    spawnSync("schtasks", ["/Delete", "/TN", "CronhouseWatchdog", "/F"], { windowsHide: true });
    return ok({ method: "schtasks" });
  }
  if (process.platform === "darwin") {
    spawnSync("launchctl", ["bootout", `${launchdDomain()}/${LAUNCHD_LABEL}`], { encoding: "utf8" });
    await rm(plistPath(), { force: true });
    return ok({ method: "launchd" });
  }
  spawnSync("systemctl", ["--user", "disable", "--now", "cronhouse.service"], { encoding: "utf8" });
  spawnSync("systemctl", ["--user", "disable", "--now", "cronhouse-watchdog.timer"], { encoding: "utf8" });
  const lines = readCrontab();
  if (lines.some(isOurs)) {
    const next = lines.filter((l) => !isOurs(l)).join("\n");
    spawnSync("crontab", ["-"], { input: next ? `${next}\n` : "", encoding: "utf8" });
  }
  return ok({ method: "removed" });
}
