import { defineCommand } from "citty";
import { homeArg, jsonArg, type CliArgs } from "../args.js";
import { withApi } from "../home.js";
import { printResult } from "../print.js";

export const runtime = defineCommand({
  meta: { name: "runtime", description: "Codex and Claude connections" },
  subCommands: {
    list: defineCommand({
      meta: { name: "list" },
      args: { home: homeArg, json: jsonArg },
      async run({ args }: { args: CliArgs }) {
        await withApi(args.home, Boolean(args.json), async (a) => {
          printResult(await a.runtime.list(), Boolean(args.json));
        });
      },
    }),
    login: defineCommand({
      meta: { name: "login" },
      args: { home: homeArg, json: jsonArg, runtime: { type: "positional", required: true } },
      async run({ args }: { args: CliArgs }) {
        await withApi(args.home, Boolean(args.json), async (a) => {
          printResult(await a.runtime.login(String(args.runtime) as "codex" | "claude"), Boolean(args.json));
        });
      },
    }),
    status: defineCommand({
      meta: { name: "status" },
      args: { home: homeArg, json: jsonArg },
      async run({ args }: { args: CliArgs }) {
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
      async run({ args }: { args: CliArgs }) {
        await withApi(args.home, Boolean(args.json), async (a) => {
          printResult(await a.schedule.tick(), Boolean(args.json));
        });
      },
    }),
  },
});

export const daemon = defineCommand({
  meta: { name: "daemon", description: "Background worker" },
  subCommands: {
    start: defineCommand({
      meta: { name: "start" },
      args: { home: homeArg, json: jsonArg, foreground: { type: "boolean" } },
      async run({ args }: { args: CliArgs }) {
        await withApi(args.home, Boolean(args.json), async (a) => {
          printResult(await a.daemon.start({ foreground: Boolean(args.foreground) }), Boolean(args.json));
        });
      },
    }),
    stop: defineCommand({
      meta: { name: "stop" },
      args: { home: homeArg, json: jsonArg },
      async run({ args }: { args: CliArgs }) {
        await withApi(args.home, Boolean(args.json), async (a) => {
          printResult(await a.daemon.stop(), Boolean(args.json));
        });
      },
    }),
    status: defineCommand({
      meta: { name: "status" },
      args: { home: homeArg, json: jsonArg },
      async run({ args }: { args: CliArgs }) {
        await withApi(args.home, Boolean(args.json), async (a) => {
          printResult(await a.daemon.status(), Boolean(args.json));
        });
      },
    }),
    ensure: defineCommand({
      meta: { name: "ensure" },
      args: { home: homeArg, json: jsonArg },
      async run({ args }: { args: CliArgs }) {
        await withApi(args.home, Boolean(args.json), async (a) => {
          printResult(await a.daemon.ensure(), Boolean(args.json));
        });
      },
    }),
    install: defineCommand({
      meta: { name: "install" },
      args: { home: homeArg, json: jsonArg, system: { type: "boolean" } },
      async run({ args }: { args: CliArgs }) {
        await withApi(args.home, Boolean(args.json), async (a) => {
          printResult(await a.daemon.install({ system: Boolean(args.system) }), Boolean(args.json));
        });
      },
    }),
    uninstall: defineCommand({
      meta: { name: "uninstall" },
      args: { home: homeArg, json: jsonArg },
      async run({ args }: { args: CliArgs }) {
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
  async run({ args }: { args: CliArgs }) {
    await withApi(args.home, Boolean(args.json), async (a) => {
      printResult(await a.runWorker.start(args["run-id"]), Boolean(args.json));
    });
  },
});
