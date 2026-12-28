import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Ctx } from "../context.js";
import { err, ok, type Result } from "../result.js";

function bin(): string {
  return process.env.CRONHOUSE_BIN || process.execPath;
}

function ensureCmd(home: string): string {
  const cli = process.env.CRONHOUSE_BIN || "cronhouse";
  return `${cli} daemon ensure --home "${home}"`;
}

export async function daemonInstall(ctx: Ctx, opts: { system?: boolean } = {}): Promise<Result<{ method: string }>> {
  if (process.platform === "win32") {
    const create = (name: string, extra: string[]) =>
      spawnSync(
        "schtasks",
        ["/Create", "/TN", name, "/TR", ensureCmd(ctx.home), "/F", ...extra],
        { encoding: "utf8", windowsHide: true },
      );
    const logon = create("CronhouseDaemon", ["/SC", "ONLOGON"]);
    const minute = create("CronhouseWatchdog", ["/SC", "MINUTE", "/MO", "1"]);
    if (logon.status !== 0) return err("unavailable", logon.stderr || "schtasks failed");
    void minute;
    void opts.system;
    return ok({ method: "schtasks" });
  }

  const unit = `[Unit]
Description=Cronhouse daemon
After=default.target

[Service]
Type=simple
ExecStart=${ensureCmd(ctx.home).replace(" daemon ensure", " daemon start --foreground")}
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
      `[Unit]\nDescription=Cronhouse ensure\n[Service]\nType=oneshot\nExecStart=${ensureCmd(ctx.home)}\n`,
      "utf8",
    );
    await writeFile(path.join(systemdUser, "cronhouse-watchdog.timer"), timer, "utf8");
    spawnSync("systemctl", ["--user", "daemon-reload"], { encoding: "utf8" });
    spawnSync("systemctl", ["--user", "enable", "--now", "cronhouse.service"], { encoding: "utf8" });
    spawnSync("systemctl", ["--user", "enable", "--now", "cronhouse-watchdog.timer"], { encoding: "utf8" });
    spawnSync("loginctl", ["enable-linger", os.userInfo().username], { encoding: "utf8" });
    return ok({ method: "systemd-user" });
  }

  const line = `* * * * * ${ensureCmd(ctx.home)}`;
  const current = spawnSync("crontab", ["-l"], { encoding: "utf8" });
  const existing = current.status === 0 ? current.stdout : "";
  if (!existing.includes("cronhouse daemon ensure")) {
    spawnSync("crontab", ["-"], { input: `${existing.trim()}\n${line}\n`, encoding: "utf8" });
  }
  void bin;
  return ok({ method: "crontab" });
}

export async function daemonUninstall(ctx: Ctx): Promise<Result<{ method: string }>> {
  if (process.platform === "win32") {
    spawnSync("schtasks", ["/Delete", "/TN", "CronhouseDaemon", "/F"], { windowsHide: true });
    spawnSync("schtasks", ["/Delete", "/TN", "CronhouseWatchdog", "/F"], { windowsHide: true });
    return ok({ method: "schtasks" });
  }
  spawnSync("systemctl", ["--user", "disable", "--now", "cronhouse.service"], { encoding: "utf8" });
  spawnSync("systemctl", ["--user", "disable", "--now", "cronhouse-watchdog.timer"], { encoding: "utf8" });
  const current = spawnSync("crontab", ["-l"], { encoding: "utf8" });
  if (current.status === 0) {
    const next = current.stdout
      .split(/\r?\n/)
      .filter((l) => !l.includes("cronhouse daemon ensure"))
      .join("\n");
    spawnSync("crontab", ["-"], { input: `${next}\n`, encoding: "utf8" });
  }
  void ctx;
  return ok({ method: "removed" });
}
