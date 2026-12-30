import { defineCommand } from "citty";
import { fileArg, homeArg, jsonArg } from "../args.js";
import { loadBody } from "../body.js";
import { withApi } from "../home.js";
import { printResult } from "../print.js";
export const channel = defineCommand({
    meta: { name: "channel", description: "Channels" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.channels.list(), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.channels.get(String(args.id)), Boolean(args.json));
                });
            },
        }),
        create: defineCommand({
            meta: { name: "create" },
            args: {
                home: homeArg,
                json: jsonArg,
                slug: { type: "string", required: true },
                label: { type: "string", required: true },
                "color-hex": { type: "string" },
                "sort-order": { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.channels.create({
                        slug: args.slug,
                        label: args.label,
                        colorHex: args["color-hex"],
                        sortOrder: args["sort-order"] ? Number(args["sort-order"]) : undefined,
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
                label: { type: "string" },
                "color-hex": { type: "string" },
                "sort-order": { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.channels.update(String(args.id), {
                        label: args.label,
                        colorHex: args["color-hex"],
                        sortOrder: args["sort-order"] ? Number(args["sort-order"]) : undefined,
                    }), Boolean(args.json));
                });
            },
        }),
        stages: defineCommand({
            meta: { name: "stages" },
            subCommands: {
                set: defineCommand({
                    meta: { name: "set" },
                    args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true }, file: fileArg },
                    async run({ args }) {
                        const body = await loadBody(args.file);
                        await withApi(args.home, Boolean(args.json), async (a) => {
                            printResult(await a.channels.setStages(String(args.id), body ?? []), Boolean(args.json));
                        });
                    },
                }),
            },
        }),
        notices: defineCommand({
            meta: { name: "notices" },
            subCommands: {
                set: defineCommand({
                    meta: { name: "set" },
                    args: {
                        home: homeArg,
                        json: jsonArg,
                        id: { type: "positional", required: true },
                        kind: { type: "string", required: true },
                        mode: { type: "string", required: true },
                        user: { type: "string" },
                    },
                    async run({ args }) {
                        await withApi(args.home, Boolean(args.json), async (a) => {
                            const ch = await a.channels.get(String(args.id));
                            if (!ch.ok) {
                                printResult(ch, Boolean(args.json));
                                return;
                            }
                            const keyMap = {
                                proposalApproval: "proposalApproval",
                                outcomeReport: "outcomeReport",
                                runSucceeded: "runSucceeded",
                                runFailed: "runFailed",
                                needsIntervention: "needsIntervention",
                            };
                            const key = keyMap[args.kind];
                            if (!key) {
                                printResult({ ok: false, error: `Unknown kind ${args.kind}`, code: "invalid_object" }, Boolean(args.json));
                                return;
                            }
                            let userIds = [];
                            if (args.user) {
                                const user = await a.users.get(String(args.user));
                                if (!user.ok) {
                                    printResult(user, Boolean(args.json));
                                    return;
                                }
                                userIds = [user.data.id];
                            }
                            const notices = {
                                ...ch.data.notices,
                                [key]: {
                                    mode: args.mode,
                                    userIds,
                                },
                            };
                            printResult(await a.channels.setNotices(String(args.id), notices), Boolean(args.json));
                        });
                    },
                }),
            },
        }),
        reorder: defineCommand({
            meta: { name: "reorder" },
            args: { home: homeArg, json: jsonArg, slugs: { type: "string", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.channels.reorder(args.slugs.split(",").map((s) => s.trim())), Boolean(args.json));
                });
            },
        }),
        delete: defineCommand({
            meta: { name: "delete" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.channels.remove(String(args.id)), Boolean(args.json));
                });
            },
        }),
    },
});
export const tag = defineCommand({
    meta: { name: "tag", description: "Tags" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tags.list(), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tags.get(String(args.id)), Boolean(args.json));
                });
            },
        }),
        create: defineCommand({
            meta: { name: "create" },
            args: {
                home: homeArg,
                json: jsonArg,
                slug: { type: "string", required: true },
                label: { type: "string", required: true },
                "sort-order": { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tags.create({
                        slug: args.slug,
                        label: args.label,
                        sortOrder: args["sort-order"] ? Number(args["sort-order"]) : undefined,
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
                label: { type: "string" },
                "sort-order": { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tags.update(String(args.id), {
                        label: args.label,
                        sortOrder: args["sort-order"] ? Number(args["sort-order"]) : undefined,
                    }), Boolean(args.json));
                });
            },
        }),
        reorder: defineCommand({
            meta: { name: "reorder" },
            args: { home: homeArg, json: jsonArg, slugs: { type: "string", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tags.reorder(args.slugs.split(",").map((s) => s.trim())), Boolean(args.json));
                });
            },
        }),
        delete: defineCommand({
            meta: { name: "delete" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.tags.remove(String(args.id)), Boolean(args.json));
                });
            },
        }),
    },
});
export const project = defineCommand({
    meta: { name: "project", description: "Projects" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.projects.list(), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.projects.get(String(args.id)), Boolean(args.json));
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
                website: { type: "string" },
                description: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.projects.create({
                        name: args.name,
                        slug: args.slug,
                        website: args.website,
                        description: args.description,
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
                website: { type: "string" },
                description: { type: "string" },
                "website-repository-url": { type: "string" },
                instructions: { type: "string" },
                "sitemap-url": { type: "string" },
                "sort-order": { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.projects.update(String(args.id), {
                        name: args.name,
                        website: args.website,
                        description: args.description,
                        websiteRepositoryUrl: args["website-repository-url"],
                        instructionsMarkdown: args.instructions,
                        sitemapUrl: args["sitemap-url"],
                        sortOrder: args["sort-order"] ? Number(args["sort-order"]) : undefined,
                    }), Boolean(args.json));
                });
            },
        }),
        delete: defineCommand({
            meta: { name: "delete" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true }, force: { type: "boolean" } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.projects.remove(String(args.id), Boolean(args.force)), Boolean(args.json));
                });
            },
        }),
        access: defineCommand({
            meta: { name: "access", description: "List members and project admins" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printAccess(await a.projects.access(String(args.id)), Boolean(args.json));
                });
            },
        }),
        grant: defineCommand({
            meta: { name: "grant", description: "Give a user access to a project" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                user: { type: "string", required: true },
                admin: { type: "boolean", description: "Make the user a project admin" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printAccess(await a.projects.grant(String(args.id), {
                        slug: String(args.user),
                        role: args.admin ? "admin" : "member",
                    }), Boolean(args.json));
                });
            },
        }),
        revoke: defineCommand({
            meta: { name: "revoke", description: "Remove a user's access to a project" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                user: { type: "string", required: true },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printAccess(await a.projects.revoke(String(args.id), String(args.user)), Boolean(args.json));
                });
            },
        }),
    },
});
/** The table view lists one user per line. JSON output keeps the full record. */
function printAccess(result, asJson) {
    if (!result.ok || asJson) {
        printResult(result, asJson);
        return;
    }
    printResult({ ok: true, data: result.data.users.map((u) => ({ slug: u.slug, title: u.role })) }, false);
}
export const asset = defineCommand({
    meta: { name: "asset", description: "Project files" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: {
                home: homeArg,
                json: jsonArg,
                project: { type: "positional", required: true },
                prefix: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.assets.list(String(args.project), args.prefix), Boolean(args.json));
                });
            },
        }),
        put: defineCommand({
            meta: { name: "put" },
            args: {
                home: homeArg,
                json: jsonArg,
                project: { type: "positional", required: true },
                rel: { type: "positional", required: true },
                file: { type: "string", required: true },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.assets.put(String(args.project), String(args.rel), args.file), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: {
                home: homeArg,
                json: jsonArg,
                project: { type: "positional", required: true },
                rel: { type: "positional", required: true },
                out: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.assets.get(String(args.project), String(args.rel), args.out), Boolean(args.json));
                });
            },
        }),
        mv: defineCommand({
            meta: { name: "mv" },
            args: {
                home: homeArg,
                json: jsonArg,
                project: { type: "positional", required: true },
                from: { type: "positional", required: true },
                to: { type: "positional", required: true },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.assets.move(String(args.project), String(args.from), String(args.to)), Boolean(args.json));
                });
            },
        }),
        rm: defineCommand({
            meta: { name: "rm" },
            args: {
                home: homeArg,
                json: jsonArg,
                project: { type: "positional", required: true },
                rel: { type: "positional", required: true },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.assets.remove(String(args.project), String(args.rel)), Boolean(args.json));
                });
            },
        }),
        summary: defineCommand({
            meta: { name: "summary" },
            subCommands: {
                set: defineCommand({
                    meta: { name: "set" },
                    args: {
                        home: homeArg,
                        json: jsonArg,
                        project: { type: "positional", required: true },
                        rel: { type: "positional", required: true },
                        text: { type: "string", required: true },
                    },
                    async run({ args }) {
                        await withApi(args.home, Boolean(args.json), async (a) => {
                            printResult(await a.assets.setSummary(String(args.project), String(args.rel), args.text), Boolean(args.json));
                        });
                    },
                }),
            },
        }),
    },
});
