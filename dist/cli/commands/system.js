import { defineCommand } from "citty";
import { homeArg, jsonArg } from "../args.js";
import { withApi } from "../home.js";
import { printResult } from "../print.js";
export const runtime = defineCommand({
    meta: { name: "runtime", description: "Codex and Claude connections" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runtime.list(), Boolean(args.json));
                });
            },
        }),
        login: defineCommand({
            meta: { name: "login" },
            args: { home: homeArg, json: jsonArg, runtime: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runtime.login(String(args.runtime)), Boolean(args.json));
                });
            },
        }),
        status: defineCommand({
            meta: { name: "status" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.runtime.status(), Boolean(args.json));
                });
            },
        }),
    },
});
export const schedule = defineCommand({
    meta: { name: "schedule", description: "Scheduler" },
    subCommands: {
        tick: defineCommand({
            meta: { name: "tick" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.schedule.tick(), Boolean(args.json));
                });
            },
        }),
    },
});
const INSTALL_WARNING = `
Warning: agents run with full access to this computer under your account.
Anyone who can start a task or chat through this daemon can have an agent read or change your files.
By default the daemon accepts connections only from this computer. Before you change proxy.host to let
others in, give the operator and project admin roles only to people you trust with this account.
To undo this install, run: crh daemon uninstall
`;
export const daemon = defineCommand({
    meta: { name: "daemon", description: "Background worker" },
    subCommands: {
        start: defineCommand({
            meta: { name: "start" },
            args: { home: homeArg, json: jsonArg, foreground: { type: "boolean" } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    const afterLock = args.foreground ? (await import("#cronhouse/proxy")).startProxy : undefined;
                    printResult(await a.daemon.start({ foreground: Boolean(args.foreground), afterLock }), Boolean(args.json));
                });
            },
        }),
        stop: defineCommand({
            meta: { name: "stop" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.daemon.stop(), Boolean(args.json));
                });
            },
        }),
        status: defineCommand({
            meta: { name: "status" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.daemon.status(), Boolean(args.json));
                });
            },
        }),
        ensure: defineCommand({
            meta: { name: "ensure" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.daemon.ensure(), Boolean(args.json));
                });
            },
        }),
        install: defineCommand({
            meta: { name: "install" },
            args: { home: homeArg, json: jsonArg, system: { type: "boolean" } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    const installed = await a.daemon.install({ system: Boolean(args.system) });
                    printResult(installed, Boolean(args.json));
                    // On stderr, so scripts that read --json still get clean output.
                    if (installed.ok)
                        process.stderr.write(INSTALL_WARNING);
                });
            },
        }),
        uninstall: defineCommand({
            meta: { name: "uninstall" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.daemon.uninstall(), Boolean(args.json));
                });
            },
        }),
    },
});
export const runWorker = defineCommand({
    meta: { name: "run-worker", description: "Own one run process tree" },
    args: { home: homeArg, json: jsonArg, "run-id": { type: "string", required: true } },
    async run({ args }) {
        await withApi(args.home, Boolean(args.json), async (a) => {
            printResult(await a.runWorker.start(args["run-id"]), Boolean(args.json));
        });
    },
});
