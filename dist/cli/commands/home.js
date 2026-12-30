import { createHome, err } from "#cronhouse/core";
import { defineCommand } from "citty";
import { homeArg, jsonArg } from "../args.js";
import { withApi } from "../home.js";
import { printResult } from "../print.js";
import { remoteUrl } from "../remote.js";
export const init = defineCommand({
    meta: { name: "init", description: "Create a Cronhouse home" },
    args: {
        home: homeArg,
        driver: { type: "string", description: "sqlite or postgres", default: "sqlite" },
        "postgres-url": { type: "string" },
        runtimes: { type: "string", description: "Comma list: codex,claude" },
        force: { type: "boolean", description: "Overwrite an existing config" },
        json: jsonArg,
    },
    async run({ args }) {
        if (remoteUrl()) {
            printResult(err("forbidden", "init only runs locally. Run it without --url or CRONHOUSE_URL."), Boolean(args.json));
            return;
        }
        const result = await createHome({
            home: args.home,
            driver: args.driver === "postgres" ? "postgres" : "sqlite",
            postgresUrl: args["postgres-url"],
            runtimes: args.runtimes
                ? args.runtimes.split(",").map((s) => s.trim())
                : undefined,
            force: Boolean(args.force),
        });
        if (result.ok) {
            printResult({ ok: true, data: { home: result.data.ctx.home } }, Boolean(args.json));
            await result.data.close();
            return;
        }
        printResult(result, Boolean(args.json));
    },
});
export const doctor = defineCommand({
    meta: { name: "doctor", description: "Check the home, index, and runtimes" },
    args: { home: homeArg, json: jsonArg },
    async run({ args }) {
        await withApi(args.home, Boolean(args.json), async (a) => {
            printResult(await a.doctor(), Boolean(args.json));
        });
    },
});
export const config = defineCommand({
    meta: { name: "config", description: "Installation config" },
    subCommands: {
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, key: { type: "positional", required: false } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.getConfig(args.key ? String(args.key) : undefined), Boolean(args.json));
                });
            },
        }),
        set: defineCommand({
            meta: { name: "set" },
            args: {
                home: homeArg,
                json: jsonArg,
                key: { type: "positional", required: true },
                value: { type: "positional", required: true },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.setConfigKey(String(args.key), String(args.value)), Boolean(args.json));
                });
            },
        }),
    },
});
export const indexCmd = defineCommand({
    meta: { name: "index", description: "Search index" },
    subCommands: {
        rebuild: defineCommand({
            meta: { name: "rebuild" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.rebuildIndex(), Boolean(args.json));
                });
            },
        }),
        status: defineCommand({
            meta: { name: "status" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.indexStatus(), Boolean(args.json));
                });
            },
        }),
    },
});
