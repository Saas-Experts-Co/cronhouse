import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { request } from "node:https";
import path from "node:path";
import { err, ok } from "#cronhouse/core";
import { unzipTo, zipDir } from "./zip.js";
export class RemoteClient {
    opts;
    constructor(opts) {
        this.opts = opts;
    }
    async send(method, route, query, body, type) {
        const url = new URL(route, this.opts.url);
        for (const [key, value] of Object.entries((query ?? {}))) {
            if (value !== undefined && value !== null)
                url.searchParams.set(key, String(value));
        }
        // Response encodes FormData, including the multipart boundary.
        const encoded = body === undefined ? null : new Response(body);
        const payload = encoded ? Buffer.from(await encoded.arrayBuffer()) : null;
        const headers = { accept: "application/json" };
        if (this.opts.token)
            headers.authorization = `Bearer ${this.opts.token}`;
        if (payload && encoded) {
            headers["content-type"] = type ?? encoded.headers.get("content-type") ?? "application/octet-stream";
            headers["content-length"] = String(payload.length);
        }
        return new Promise((resolve, reject) => {
            const req = request(url, { method, headers, ca: this.opts.ca }, (res) => {
                const chunks = [];
                res.on("data", (chunk) => chunks.push(chunk));
                res.on("error", reject);
                res.on("end", () => resolve({
                    status: res.statusCode ?? 0,
                    type: res.headers["content-type"] ?? "",
                    body: Buffer.concat(chunks),
                }));
            });
            req.on("error", reject);
            req.end(payload ?? undefined);
        });
    }
    unreachable(error) {
        const code = error.code ?? "";
        if (code === "ECONNREFUSED")
            return err("unavailable", `Nothing is listening at ${this.opts.url}. Is the daemon running?`);
        if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(code)) {
            return err("unavailable", `The certificate at ${this.opts.url} is not trusted. Copy the host's certs/proxy.crt into this home.`);
        }
        return err("unavailable", `Could not reach ${this.opts.url}: ${error instanceof Error ? error.message : String(error)}`);
    }
    read(reply) {
        try {
            const parsed = JSON.parse(reply.body.toString("utf8"));
            if (typeof parsed?.ok === "boolean")
                return parsed;
        }
        catch {
            /* not a Cronhouse reply */
        }
        return err("unavailable", `Unexpected reply from ${this.opts.url} (HTTP ${reply.status})`);
    }
    async json(method, route, input = {}) {
        try {
            const body = input.body === undefined ? undefined : JSON.stringify(input.body);
            return this.read(await this.send(method, route, input.query, body, "application/json"));
        }
        catch (error) {
            return this.unreachable(error);
        }
    }
    async upload(method, route, file, input = {}) {
        const form = new FormData();
        for (const [key, value] of Object.entries(input.fields ?? {})) {
            if (value !== undefined && value !== null)
                form.set(key, String(value));
        }
        form.set("file", new Blob([new Uint8Array(file)]), "upload");
        try {
            return this.read(await this.send(method, route, input.query, form));
        }
        catch (error) {
            return this.unreachable(error);
        }
    }
    async download(route, query) {
        try {
            const reply = await this.send("GET", route, query);
            if (reply.status === 200 && reply.type.startsWith("application/octet-stream"))
                return ok(reply.body);
            const failed = this.read(reply);
            return failed.ok ? err("unavailable", `Unexpected reply from ${this.opts.url}`) : failed;
        }
        catch (error) {
            return this.unreachable(error);
        }
    }
}
const at = (base, id, rest = "") => `${base}/${encodeURIComponent(id)}${rest}`;
/** The same API the local CLI uses, over HTTPS. Methods with no route say where they do work. */
export function createRemoteApi(opts) {
    const http = new RemoteClient(opts);
    const localOnly = async () => err("forbidden", "This command only runs on the machine that hosts Cronhouse. Run it there without --url or CRONHOUSE_URL.");
    const project = (id, rest = "") => at("/v1/projects", id, rest);
    return {
        get ctx() {
            throw new Error("A remote API has no local context");
        },
        getConfig: (key) => http.json("GET", "/v1/config", { query: { key } }),
        setConfigKey: (key, value) => http.json("PUT", "/v1/config", { body: { key, value } }),
        setConfig: localOnly,
        rebuildIndex: () => http.json("POST", "/v1/index/rebuild"),
        indexStatus: () => http.json("GET", "/v1/index/status"),
        doctor: () => http.json("GET", "/v1/doctor"),
        users: {
            list: (query) => http.json("GET", "/v1/users", { query }),
            get: (id) => http.json("GET", at("/v1/users", id)),
            create: (body) => http.json("POST", "/v1/users", { body }),
            update: (id, body) => http.json("PATCH", at("/v1/users", id), { body }),
            remove: (id, force) => http.json("DELETE", at("/v1/users", id), { query: { force } }),
            setPassword: (id, password) => http.json("POST", at("/v1/users", id, "/password"), { body: { password } }),
        },
        secrets: {
            list: (query) => http.json("GET", "/v1/secrets", { query }),
            set: (name, value, scope) => http.json("PUT", at("/v1/secrets", name), { body: { value, ...scope } }),
            remove: (name, query) => http.json("DELETE", at("/v1/secrets", name), { query }),
            resolve: (name, query) => http.json("GET", at("/v1/secrets", name), { query }),
        },
        channels: {
            list: () => http.json("GET", "/v1/channels"),
            get: (id) => http.json("GET", at("/v1/channels", id)),
            create: (body) => http.json("POST", "/v1/channels", { body }),
            update: (id, body) => http.json("PATCH", at("/v1/channels", id), { body }),
            setStages: (id, stages) => http.json("PUT", at("/v1/channels", id, "/stages"), { body: { stages } }),
            setNotices: (id, notices) => http.json("PUT", at("/v1/channels", id, "/notices"), { body: { notices } }),
            reorder: (slugs) => http.json("POST", "/v1/channels/reorder", { body: { slugs } }),
            remove: (id) => http.json("DELETE", at("/v1/channels", id)),
        },
        tags: {
            list: () => http.json("GET", "/v1/tags"),
            get: (id) => http.json("GET", at("/v1/tags", id)),
            create: (body) => http.json("POST", "/v1/tags", { body }),
            update: (id, body) => http.json("PATCH", at("/v1/tags", id), { body }),
            reorder: (slugs) => http.json("POST", "/v1/tags/reorder", { body: { slugs } }),
            remove: (id) => http.json("DELETE", at("/v1/tags", id)),
        },
        projects: {
            list: () => http.json("GET", "/v1/projects"),
            get: (id) => http.json("GET", project(id)),
            create: (body) => http.json("POST", "/v1/projects", { body }),
            update: (id, body) => http.json("PATCH", project(id), { body }),
            remove: (id, force) => http.json("DELETE", project(id), { query: { force } }),
            access: (id) => http.json("GET", project(id, "/access")),
            grant: (id, body) => http.json("POST", project(id, "/grants"), { body }),
            revoke: (id, user) => http.json("DELETE", project(id, at("/grants", user))),
        },
        assets: {
            list: (id, prefix) => http.json("GET", project(id, "/assets"), { query: { prefix } }),
            put: async (id, rel, file) => {
                const body = await readFile(file).catch(() => null);
                if (!body)
                    return err("not_found", `File not found: ${file}`);
                return http.upload("PUT", project(id, "/assets/file"), body, { query: { path: rel } });
            },
            get: async (id, rel, out) => {
                if (!out)
                    return http.json("GET", project(id, "/assets/file"), { query: { path: rel, locate: true } });
                const got = await http.download(project(id, "/assets/file"), { path: rel });
                if (!got.ok)
                    return got;
                await mkdir(path.dirname(out), { recursive: true });
                await writeFile(out, got.data);
                return ok({ path: out });
            },
            move: (id, from, to) => http.json("POST", project(id, "/assets/move"), { body: { from, to } }),
            remove: (id, rel) => http.json("DELETE", project(id, "/assets/file"), { query: { path: rel } }),
            setSummary: (id, rel, text) => http.json("PUT", project(id, "/assets/summary"), { body: { path: rel, text } }),
        },
        agents: {
            list: (query) => http.json("GET", "/v1/agents", { query }),
            get: (id) => http.json("GET", at("/v1/agents", id)),
            create: (body) => http.json("POST", "/v1/agents", { body }),
            update: (id, body) => http.json("PATCH", at("/v1/agents", id), { body }),
            retire: (id) => http.json("POST", at("/v1/agents", id, "/retire")),
            remove: (id, force) => http.json("DELETE", at("/v1/agents", id), { query: { force } }),
        },
        skills: {
            list: (query) => http.json("GET", "/v1/skills", { query }),
            get: (id) => http.json("GET", at("/v1/skills", id)),
            inspect: (id) => http.json("GET", at("/v1/skills", id, "/inspect")),
            create: async ({ dir, runtimes, ...fields }) => {
                const info = await stat(dir).catch(() => null);
                if (!info?.isDirectory())
                    return err("invalid_object", `Not a folder: ${dir}`);
                return http.upload("POST", "/v1/skills", await zipDir(dir), {
                    fields: { ...fields, runtimes: runtimes?.join(",") },
                });
            },
            enable: (id) => http.json("POST", at("/v1/skills", id, "/enable")),
            disable: (id) => http.json("POST", at("/v1/skills", id, "/disable")),
            remove: (id) => http.json("DELETE", at("/v1/skills", id)),
            install: localOnly,
            update: localOnly,
        },
        tasks: {
            list: (query) => http.json("GET", "/v1/tasks", { query }),
            get: (id) => http.json("GET", at("/v1/tasks", id)),
            create: (body) => http.json("POST", "/v1/tasks", { body }),
            update: (id, body) => http.json("PATCH", at("/v1/tasks", id), { body }),
            duplicate: (id) => http.json("POST", at("/v1/tasks", id, "/duplicate")),
            moveNext: (id, when) => http.json("POST", at("/v1/tasks", id, "/move-next"), { body: { at: when } }),
            remove: (id, hard) => http.json("DELETE", at("/v1/tasks", id), { query: { hard } }),
            addComment: (id, input) => http.json("POST", at("/v1/tasks", id, "/comments"), { body: { body: input.body } }),
            listComments: (id) => http.json("GET", at("/v1/tasks", id, "/comments")),
            spawnSubtask: localOnly,
        },
        runs: {
            start: (taskId, input) => http.json("POST", at("/v1/tasks", taskId, "/runs"), {
                body: { model: input?.model, fromStep: input?.fromStep, analyzePrior: input?.analyzePrior },
            }),
            list: (query) => http.json("GET", "/v1/runs", { query }),
            get: (id) => http.json("GET", at("/v1/runs", id)),
            events: (id, query) => http.json("GET", at("/v1/runs", id, "/events"), { query }),
            logs: (id) => http.json("GET", at("/v1/runs", id, "/logs")),
            pause: (id) => http.json("POST", at("/v1/runs", id, "/pause")),
            resume: (id) => http.json("POST", at("/v1/runs", id, "/resume")),
            cancel: (id, reason) => http.json("POST", at("/v1/runs", id, "/cancel"), { body: { reason } }),
            retry: (id, input) => http.json("POST", at("/v1/runs", id, "/retry"), { body: { fromStep: input?.fromStep } }),
            analyzeFailure: (id) => http.json("POST", at("/v1/runs", id, "/analyze-failure")),
            setStep: localOnly,
            fail: localOnly,
        },
        reports: {
            list: (query) => http.json("GET", "/v1/reports", { query }),
            get: (id) => http.json("GET", at("/v1/reports", id)),
            copyFiles: async (id, outDir) => {
                const got = await http.download(at("/v1/reports", id, "/files"));
                if (!got.ok)
                    return got;
                await mkdir(outDir, { recursive: true });
                const unpacked = await unzipTo(got.data, outDir);
                return unpacked.ok ? ok({ copied: unpacked.data.files.length }) : unpacked;
            },
            write: localOnly,
        },
        proposals: {
            list: (query) => http.json("GET", "/v1/proposals", { query }),
            get: (id) => http.json("GET", at("/v1/proposals", id)),
            approve: (id, body) => http.json("POST", at("/v1/proposals", id, "/approve"), { body: body ?? {} }),
            edit: (id, payload) => http.json("PUT", at("/v1/proposals", id), { body: { payload } }),
            reject: (id, reason) => http.json("POST", at("/v1/proposals", id, "/reject"), { body: { reason } }),
            redo: (id, instructions) => http.json("POST", at("/v1/proposals", id, "/redo"), { body: { instructions } }),
            split: (id, body) => http.json("POST", at("/v1/proposals", id, "/split"), { body: body ?? {} }),
            create: localOnly,
            regenerate: localOnly,
        },
        notifications: {
            list: (query) => http.json("GET", "/v1/notifications", { query }),
            get: (id) => http.json("GET", at("/v1/notifications", id)),
            markSeen: (id) => http.json("POST", at("/v1/notifications", id, "/seen")),
            markAllSeen: (user) => http.json("POST", "/v1/notifications/seen-all", { body: { user } }),
        },
        chat: {
            start: (body) => http.json("POST", "/v1/chats", { body: body ?? {} }),
            send: (id, message) => http.json("POST", at("/v1/chats", id, "/messages"), { body: { message } }),
            history: (id) => http.json("GET", at("/v1/chats", id, "/messages")),
            list: () => http.json("GET", "/v1/chats"),
            proposeAgent: (id, body) => http.json("POST", at("/v1/chats", id, "/propose-agent"), { body }),
            apply: (id) => http.json("POST", at("/v1/chats", id, "/apply")),
            suggestTask: (id) => http.json("POST", at("/v1/chats", id, "/suggest-task")),
            recoverOrphans: async () => 0,
        },
        runtime: {
            list: () => http.json("GET", "/v1/runtimes"),
            status: () => http.json("GET", "/v1/runtimes/status"),
            login: localOnly,
        },
        schedule: { tick: () => http.json("POST", "/v1/schedule/tick") },
        daemon: {
            status: () => http.json("GET", "/v1/daemon/status"),
            start: localOnly,
            stop: localOnly,
            ensure: localOnly,
            install: localOnly,
            uninstall: localOnly,
        },
        runWorker: { start: localOnly },
        close: async () => undefined,
    };
}
