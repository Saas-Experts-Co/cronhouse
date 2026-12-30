import { defineCommand } from "citty";
import { fileArg, homeArg, jsonArg } from "../args.js";
import { loadBody } from "../body.js";
import { withApi } from "../home.js";
import { printResult } from "../print.js";
export const run = defineCommand({
    meta: { name: "run", description: "Runs" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: { home: homeArg, json: jsonArg, task: { type: "string" }, status: { type: "string" } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runs.list({ task: args.task, status: args.status }), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runs.get(String(args.id)), Boolean(args.json));
                });
            },
        }),
        events: defineCommand({
            meta: { name: "events" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true }, since: { type: "string" } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runs.events(String(args.id), { since: args.since ? Number(args.since) : undefined }), Boolean(args.json));
                });
            },
        }),
        logs: defineCommand({
            meta: { name: "logs" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runs.logs(String(args.id)), Boolean(args.json));
                });
            },
        }),
        pause: defineCommand({
            meta: { name: "pause" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runs.pause(String(args.id)), Boolean(args.json));
                });
            },
        }),
        resume: defineCommand({
            meta: { name: "resume" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runs.resume(String(args.id)), Boolean(args.json));
                });
            },
        }),
        cancel: defineCommand({
            meta: { name: "cancel" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                reason: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runs.cancel(String(args.id), args.reason), Boolean(args.json));
                });
            },
        }),
        retry: defineCommand({
            meta: { name: "retry" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                "from-step": { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runs.retry(String(args.id), { fromStep: args["from-step"] }), Boolean(args.json));
                });
            },
        }),
        "analyze-failure": defineCommand({
            meta: { name: "analyze-failure" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runs.analyzeFailure(String(args.id)), Boolean(args.json));
                });
            },
        }),
    },
});
export const proposal = defineCommand({
    meta: { name: "proposal", description: "Proposals" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: {
                home: homeArg,
                json: jsonArg,
                status: { type: "string" },
                task: { type: "string" },
                run: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.proposals.list({ status: args.status, task: args.task, run: args.run }), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.proposals.get(String(args.id)), Boolean(args.json));
                });
            },
        }),
        approve: defineCommand({
            meta: { name: "approve" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                choice: { type: "string" },
                "choice-ids": { type: "string" },
                "form-file": { type: "string" },
                "and-approve": { type: "boolean" },
            },
            async run({ args }) {
                const form = args["form-file"] ? await loadBody(args["form-file"]) : undefined;
                const choiceIds = args["choice-ids"]
                    ? JSON.parse(String(args["choice-ids"]))
                    : undefined;
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.proposals.approve(String(args.id), {
                        choice: args.choice ? args.choice.split(",") : undefined,
                        selectedChoiceIds: choiceIds,
                        form,
                    }), Boolean(args.json));
                });
            },
        }),
        edit: defineCommand({
            meta: { name: "edit" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                file: fileArg,
                "and-approve": { type: "boolean" },
            },
            async run({ args }) {
                const body = (await loadBody(args.file)) ?? {};
                await withApi(args.home, Boolean(args.json), async (a) => {
                    const edited = await a.proposals.edit(String(args.id), body);
                    if (!edited.ok || !args["and-approve"]) {
                        printResult(edited, Boolean(args.json));
                        return;
                    }
                    printResult(await a.proposals.approve(String(args.id), { edited: true, editedPayload: body }), Boolean(args.json));
                });
            },
        }),
        reject: defineCommand({
            meta: { name: "reject" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                reason: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.proposals.reject(String(args.id), args.reason), Boolean(args.json));
                });
            },
        }),
        redo: defineCommand({
            meta: { name: "redo" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                instructions: { type: "string", required: true },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.proposals.redo(String(args.id), args.instructions), Boolean(args.json));
                });
            },
        }),
        split: defineCommand({
            meta: { name: "split" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                title: { type: "string" },
                project: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.proposals.split(String(args.id), { title: args.title, project: args.project }), Boolean(args.json));
                });
            },
        }),
    },
});
export const report = defineCommand({
    meta: { name: "report", description: "Outcome reports" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: {
                home: homeArg,
                json: jsonArg,
                task: { type: "string" },
                run: { type: "string" },
                type: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.reports.list({
                        task: args.task,
                        run: args.run,
                        type: args.type,
                    }), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true }, out: { type: "string" } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    const rec = await a.reports.get(String(args.id));
                    const copied = rec.ok && args.out ? await a.reports.copyFiles(String(args.id), args.out) : null;
                    printResult(copied && !copied.ok ? copied : rec, Boolean(args.json));
                });
            },
        }),
    },
});
export const notification = defineCommand({
    meta: { name: "notification", description: "Notifications" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: {
                home: homeArg,
                json: jsonArg,
                unread: { type: "boolean" },
                kind: { type: "string" },
                user: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.notifications.list({
                        unread: args.unread,
                        kind: args.kind,
                        user: args.user,
                    }), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.notifications.get(String(args.id)), Boolean(args.json));
                });
            },
        }),
        seen: defineCommand({
            meta: { name: "seen" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.notifications.markSeen(String(args.id)), Boolean(args.json));
                });
            },
        }),
        "seen-all": defineCommand({
            meta: { name: "seen-all" },
            args: { home: homeArg, json: jsonArg, user: { type: "string" } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.notifications.markAllSeen(args.user), Boolean(args.json));
                });
            },
        }),
    },
});
export const chat = defineCommand({
    meta: { name: "chat", description: "Chat sessions" },
    subCommands: {
        start: defineCommand({
            meta: { name: "start" },
            args: {
                home: homeArg,
                json: jsonArg,
                title: { type: "string" },
                agent: { type: "string" },
                runtime: { type: "string" },
                model: { type: "string" },
                task: { type: "string" },
                run: { type: "string" },
                proposal: { type: "string" },
                skill: { type: "string" },
                plan: { type: "boolean" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.chat.start({
                        title: args.title,
                        agent: args.agent,
                        runtime: args.runtime,
                        model: args.model,
                        task: args.task,
                        run: args.run,
                        proposal: args.proposal,
                        skill: args.skill,
                        plan: Boolean(args.plan),
                    }), Boolean(args.json));
                });
            },
        }),
        "propose-agent": defineCommand({
            meta: { name: "propose-agent" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                personality: { type: "string" },
                instructions: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.chat.proposeAgent(String(args.id), {
                        personality: args.personality,
                        instructions: args.instructions,
                    }), Boolean(args.json));
                });
            },
        }),
        apply: defineCommand({
            meta: { name: "apply" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.chat.apply(String(args.id)), Boolean(args.json));
                });
            },
        }),
        send: defineCommand({
            meta: { name: "send" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                message: { type: "string", required: true },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.chat.send(String(args.id), args.message), Boolean(args.json));
                });
            },
        }),
        history: defineCommand({
            meta: { name: "history" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.chat.history(String(args.id)), Boolean(args.json));
                });
            },
        }),
        list: defineCommand({
            meta: { name: "list" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.chat.list(), Boolean(args.json));
                });
            },
        }),
        "suggest-task": defineCommand({
            meta: { name: "suggest-task" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.chat.suggestTask(String(args.id)), Boolean(args.json));
                });
            },
        }),
    },
});
