import os from "node:os";
import path from "node:path";
export function defaultHome() {
    return process.env.CRONHOUSE_HOME?.trim() || path.join(os.homedir(), ".cronhouse");
}
export function homePaths(home) {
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
        daemonLock: path.join(home, "daemon.lock"),
        daemonStop: path.join(home, "daemon.stop"),
        proxyKey: path.join(home, "certs", "proxy.key"),
        proxyCert: path.join(home, "certs", "proxy.crt"),
    };
}
export function userPath(home, slug) {
    return path.join(home, "users", `${slug}.json`);
}
export function channelPath(home, slug) {
    return path.join(home, "channels", `${slug}.json`);
}
export function tagPath(home, slug) {
    return path.join(home, "tags", `${slug}.json`);
}
export function projectDir(home, slug) {
    return path.join(home, "projects", slug);
}
export function projectPath(home, slug) {
    return path.join(projectDir(home, slug), "project.json");
}
export function projectAccessPath(home, slug) {
    return path.join(projectDir(home, slug), "access.json");
}
export function projectAssetsDir(home, slug) {
    return path.join(projectDir(home, slug), "assets");
}
export function projectVaultDir(home, slug) {
    return path.join(projectDir(home, slug), "vault");
}
export function projectTasksDir(home, slug) {
    return path.join(projectDir(home, slug), "tasks");
}
export function taskDir(home, projectSlug, taskId) {
    return path.join(projectTasksDir(home, projectSlug), taskId);
}
export function taskPath(home, projectSlug, taskId) {
    return path.join(taskDir(home, projectSlug, taskId), "task.json");
}
export function runDir(home, projectSlug, taskId, runId) {
    return path.join(taskDir(home, projectSlug, taskId), "runs", runId);
}
export function agentDir(home, slug) {
    return path.join(home, "agents", slug);
}
export function agentPath(home, slug) {
    return path.join(agentDir(home, slug), "agent.json");
}
export function skillDir(home, slug) {
    return path.join(home, "skills", slug);
}
export function skillPath(home, slug) {
    return path.join(skillDir(home, slug), "skill.json");
}
export function notificationPath(home, id) {
    return path.join(home, "notifications", `${id}.json`);
}
export function chatDir(home, id) {
    return path.join(home, "chats", id);
}
