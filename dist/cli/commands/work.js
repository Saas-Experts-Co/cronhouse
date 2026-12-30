import { defineCommand } from "citty";
import { fileArg, homeArg, jsonArg } from "../args.js";
import { loadBody } from "../body.js";
import { withApi } from "../home.js";
import { printResult } from "../print.js";
import { remoteUrl } from "../remote.js";
export const agent = defineCommand({
    meta: { name: "agent", description: "Agents" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: {
                home: homeArg,
                json: jsonArg,
                runtime: { type: "string" },
                status: { type: "string" },
                project: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.agents.list({ runtime: args.runtime, status: args.status, project: args.project }), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.agents.get(String(args.id)), Boolean(args.json));
                });
            },
        }),
        create: defineCommand({
            meta: { name: "create" },
            args: {
                home: homeArg,
                json: jsonArg,
                name: { type: "string", required: true },
                slug: { type: "string", required: true },
                runtime: { type: "string", required: true },
                model: { type: "string" },
                description: { type: "string" },
                instructions: { type: "string" },
                "codex-definition": { type: "string", description: "Adopt a TOML file in this scope's .codex/agents directory" },
                "claude-definition": { type: "string", description: "Adopt a Markdown file in this scope's .claude/agents directory" },
                global: { type: "boolean" },
                project: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.agents.create({
                        name: args.name,
                        slug: args.slug,
                        runtime: args.runtime,
                        model: args.model,
                        description: args.description,
                        instructions: args.instructions,
                        codexDefinition: args["codex-definition"],
                        claudeDefinition: args["claude-definition"],
                        global: args.global,
                        project: args.project,
                    }), Boolean(args.json));
                });
            },
        }),
        update: defineCommand({
            meta: { name: "update" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                name: { type: "string" },
                model: { type: "string" },
                description: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.agents.update(String(args.id), {
                        name: args.name,
                        model: args.model,
                        description: args.description,
                    }), Boolean(args.json));
                });
            },
        }),
        retire: defineCommand({
            meta: { name: "retire" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.agents.retire(String(args.id)), Boolean(args.json));
                });
            },
        }),
        delete: defineCommand({
            meta: { name: "delete" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true }, force: { type: "boolean" } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.agents.remove(String(args.id), Boolean(args.force)), Boolean(args.json));
                });
            },
        }),
    },
});
export const skill = defineCommand({
    meta: { name: "skill", description: "Skills" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: { home: homeArg, json: jsonArg, enabled: { type: "boolean" }, agent: { type: "string" }, runtime: { type: "string" } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.skills.list({ enabled: args.enabled, agent: args.agent, runtime: args.runtime }), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.skills.get(String(args.id)), Boolean(args.json));
                });
            },
        }),
        inspect: defineCommand({
            meta: { name: "inspect" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.skills.inspect(String(args.id)), Boolean(args.json));
                });
            },
        }),
        create: defineCommand({
            meta: { name: "create" },
            args: {
                home: homeArg,
                json: jsonArg,
                slug: { type: "string", required: true },
                name: { type: "string", required: true },
                dir: { type: "string", required: true },
                runtime: { type: "string" },
                agent: { type: "string" },
                channel: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.skills.create({
                        slug: args.slug,
                        name: args.name,
                        dir: args.dir,
                        runtimes: args.runtime ? args.runtime.split(",") : undefined,
                        agent: args.agent,
                        channel: args.channel,
                    }), Boolean(args.json));
                });
            },
        }),
        enable: defineCommand({
            meta: { name: "enable" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.skills.enable(String(args.id)), Boolean(args.json));
                });
            },
        }),
        disable: defineCommand({
            meta: { name: "disable" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.skills.disable(String(args.id)), Boolean(args.json));
                });
            },
        }),
        delete: defineCommand({
            meta: { name: "delete" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.skills.remove(String(args.id)), Boolean(args.json));
                });
            },
        }),
    },
});
export const task = defineCommand({
    meta: { name: "task", description: "Tasks" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: {
                home: homeArg,
                json: jsonArg,
                status: { type: "string" },
                project: { type: "string" },
                channel: { type: "string" },
                tag: { type: "string" },
                assignee: { type: "string" },
                search: { type: "string" },
                recurring: { type: "boolean" },
                "include-deleted": { type: "boolean" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tasks.list({
                        status: args.status,
                        project: args.project,
                        channel: args.channel,
                        tag: args.tag,
                        assignee: args.assignee,
                        search: args.search,
                        recurring: args.recurring,
                        includeDeleted: args["include-deleted"],
                    }), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tasks.get(String(args.id)), Boolean(args.json));
                });
            },
        }),
        create: defineCommand({
            meta: { name: "create" },
            args: {
                home: homeArg,
                json: jsonArg,
                title: { type: "string" },
                project: { type: "string" },
                channel: { type: "string" },
                "assign-agent": { type: "string" },
                "assign-user": { type: "string" },
                due: { type: "string" },
                cron: { type: "string" },
                tz: { type: "string" },
                file: fileArg,
            },
            async run({ args }) {
                const body = await loadBody(args.file);
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tasks.create({
                        title: args.title,
                        project: args.project,
                        channel: args.channel,
                        assignAgent: args["assign-agent"],
                        assignUser: args["assign-user"],
                        due: args.due,
                        cron: args.cron,
                        tz: args.tz,
                        body,
                    }), Boolean(args.json));
                });
            },
        }),
        update: defineCommand({
            meta: { name: "update" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                title: { type: "string" },
                project: { type: "string" },
                channel: { type: "string" },
                "assign-agent": { type: "string" },
                "assign-user": { type: "string" },
                due: { type: "string" },
                cron: { type: "string" },
                tz: { type: "string" },
                status: { type: "string" },
                stage: { type: "string" },
                "pause-repeat": { type: "boolean" },
                "resume-repeat": { type: "boolean" },
                "skip-next": { type: "boolean" },
                "replace-subtasks": { type: "boolean" },
                file: fileArg,
            },
            async run({ args }) {
                const body = await loadBody(args.file);
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tasks.update(String(args.id), {
                        title: args.title,
                        project: args.project,
                        channel: args.channel,
                        assignAgent: args["assign-agent"],
                        assignUser: args["assign-user"],
                        due: args.due,
                        cron: args.cron,
                        tz: args.tz,
                        status: args.status,
                        stage: args.stage,
                        pauseRepeat: args["pause-repeat"],
                        resumeRepeat: args["resume-repeat"],
                        skipNext: args["skip-next"],
                        replaceSubtasks: args["replace-subtasks"],
                        body,
                    }), Boolean(args.json));
                });
            },
        }),
        duplicate: defineCommand({
            meta: { name: "duplicate" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tasks.duplicate(String(args.id)), Boolean(args.json));
                });
            },
        }),
        "move-next": defineCommand({
            meta: { name: "move-next" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                at: { type: "string", required: true },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tasks.moveNext(String(args.id), String(args.at)), Boolean(args.json));
                });
            },
        }),
        delete: defineCommand({
            meta: { name: "delete" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                hard: { type: "boolean" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tasks.remove(String(args.id), Boolean(args.hard)), Boolean(args.json));
                });
            },
        }),
        comment: defineCommand({
            meta: { name: "comment" },
            subCommands: {
                add: defineCommand({
                    meta: { name: "add" },
                    args: {
                        home: homeArg,
                        json: jsonArg,
                        id: { type: "positional", required: true },
                        body: { type: "string", required: true },
                    },
                    async run({ args }) {
                        await withApi(args.home, Boolean(args.json), async (a) => {
                            printResult(await a.tasks.addComment(String(args.id), { body: args.body }), Boolean(args.json));
                        });
                    },
                }),
                list: defineCommand({
                    meta: { name: "list" },
                    args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
                    async run({ args }) {
                        await withApi(args.home, Boolean(args.json), async (a) => {
                            printResult(await a.tasks.listComments(String(args.id)), Boolean(args.json));
                        });
                    },
                }),
            },
        }),
        run: defineCommand({
            meta: { name: "run", description: "Start a run for a task" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                model: { type: "string" },
                "from-step": { type: "string" },
                "analyze-prior": { type: "boolean" },
                detach: { type: "boolean" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    const started = await a.runs.start(String(args.id), {
                        model: args.model,
                        fromStep: args["from-step"],
                        analyzePrior: Boolean(args["analyze-prior"]),
                        detach: Boolean(args.detach),
                    });
                    // Over --url the daemon drives the run, so there is nothing to wait for here.
                    if (!started.ok || args.detach || remoteUrl()) {
                        printResult(started, Boolean(args.json));
                        return;
                    }
                    printResult(await a.runWorker.start(started.data.id), Boolean(args.json));
                });
            },
        }),
    },
});
