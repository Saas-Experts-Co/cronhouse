import os from "node:os";
import path from "node:path";

export function defaultHome(): string {
  return process.env.CRONHOUSE_HOME?.trim() || path.join(os.homedir(), ".cronhouse");
}

export function homePaths(home: string) {
  return {
    home,
    config: path.join(home, "config.json"),
    sqlite: path.join(home, "index.sqlite"),
    users: path.join(home, "users"),
    channels: path.join(home, "channels"),
    tags: path.join(home, "tags"),
    vault: path.join(home, "vault"),
    projects: path.join(home, "projects"),
    agents: path.join(home, "agents"),
    skills: path.join(home, "skills"),
    notifications: path.join(home, "notifications"),
    chats: path.join(home, "chats"),
    workspace: path.join(home, "workspace"),
    runArchive: path.join(home, "workspace", "run-archive"),
    runBackup: path.join(home, "workspace", "run-backup"),
    daemonLock: path.join(home, "daemon.lock"),
    daemonStop: path.join(home, "daemon.stop"),
    proxyKey: path.join(home, "certs", "proxy.key"),
    proxyCert: path.join(home, "certs", "proxy.crt"),
  };
}

export function userPath(home: string, slug: string): string {
  return path.join(home, "users", `${slug}.json`);
}

export function channelPath(home: string, slug: string): string {
  return path.join(home, "channels", `${slug}.json`);
}

export function tagPath(home: string, slug: string): string {
  return path.join(home, "tags", `${slug}.json`);
}

export function projectDir(home: string, slug: string): string {
  return path.join(home, "projects", slug);
}

export function projectPath(home: string, slug: string): string {
  return path.join(projectDir(home, slug), "project.json");
}

export function projectAccessPath(home: string, slug: string): string {
  return path.join(projectDir(home, slug), "access.json");
}

export function projectAssetsDir(home: string, slug: string): string {
  return path.join(projectDir(home, slug), "assets");
}

export function projectVaultDir(home: string, slug: string): string {
  return path.join(projectDir(home, slug), "vault");
}

export function projectTasksDir(home: string, slug: string): string {
  return path.join(projectDir(home, slug), "tasks");
}

export function taskDir(home: string, projectSlug: string, taskId: string): string {
  return path.join(projectTasksDir(home, projectSlug), taskId);
}

export function taskPath(home: string, projectSlug: string, taskId: string): string {
  return path.join(taskDir(home, projectSlug, taskId), "task.json");
}

export function runDir(home: string, projectSlug: string, taskId: string, runId: string): string {
  return path.join(taskDir(home, projectSlug, taskId), "runs", runId);
}

export function agentDir(home: string, slug: string): string {
  return path.join(home, "agents", slug);
}

export function agentPath(home: string, slug: string): string {
  return path.join(agentDir(home, slug), "agent.json");
}

export function skillDir(home: string, slug: string): string {
  return path.join(home, "skills", slug);
}

export function skillPath(home: string, slug: string): string {
  return path.join(skillDir(home, slug), "skill.json");
}

export function notificationPath(home: string, id: string): string {
  return path.join(home, "notifications", `${id}.json`);
}

export function chatDir(home: string, id: string): string {
  return path.join(home, "chats", id);
}
