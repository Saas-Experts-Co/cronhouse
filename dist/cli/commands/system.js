import { createInterface } from "node:readline";
import { err } from "#cronhouse/core";
import { defineCommand } from "citty";
import { homeArg, jsonArg } from "../args.js";
import { withApi } from "../home.js";
import { printResult } from "../print.js";
import { remoteUrl } from "../remote.js";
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
======================================================================
WARNING  UNATTENDED AGENTS CAN ACCESS YOUR ACCOUNT'S FILES
======================================================================
This installs a daemon that runs agents under your OS account without
prompts for each action. Depending on the runtime, agents can read or
change files anywhere your account can access, including credentials and
files outside the run's work directory.

Cronhouse project permissions cover its own tools. They do not restrict
direct filesystem access by a runtime. Anyone allowed to start a task
or chat can direct those agents. Grant access only to people you trust
with this account, especially if you expose the proxy beyond localhost.
======================================================================
`;
async function confirmDaemonInstall() {
    const prompt = createInterface({ input: process.stdin, output: process.stderr });
    prompt.on("SIGINT", () => prompt.close());
    process.stderr.write("Type I ACCEPT to install the daemon, or press Enter to cancel.\n> ");
    try {
        for await (const response of prompt)
            return response.trim() === "I ACCEPT";
        return false;
    }
    finally {
        prompt.close();
    }
}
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
            meta: { name: "install", description: "Register the daemon after accepting the unattended access warning" },
            args: {
                home: homeArg,
                json: jsonArg,
                system: { type: "boolean" },
                "accept-risk": { type: "boolean", description: "Accept the unattended agent access warning without a prompt" },
            },
            async run({ args }) {
                const json = Boolean(args.json);
                if (remoteUrl())
                    return printResult(err("forbidden", "Daemon install only runs locally. Run it without --url or CRONHOUSE_URL."), json);
                if (!args.system) {
                    process.stderr.write(INSTALL_WARNING);
                    if (args["accept-risk"] !== true) {
                        if (!process.stdin.isTTY || !process.stderr.isTTY) {
                            return printResult(err("risk_not_accepted", "Review the warning and rerun in a terminal or pass --accept-risk."), json);
                        }
                        if (!(await confirmDaemonInstall())) {
                            return printResult(err("risk_not_accepted", "Daemon installation cancelled."), json);
                        }
                    }
                }
                await withApi(args.home, json, async (a) => {
                    printResult(await a.daemon.install({ system: Boolean(args.system), acceptRisk: !args.system }), json);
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
