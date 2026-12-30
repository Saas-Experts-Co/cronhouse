import { err } from "#cronhouse/core";
import { defineCommand } from "citty";
import { readFile } from "node:fs/promises";
import { homeArg, jsonArg } from "../args.js";
import { withApi } from "../home.js";
import { readPassword } from "../password.js";
import { printResult, readStdinText } from "../print.js";
export const user = defineCommand({
    meta: { name: "user", description: "People records" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: {
                home: homeArg,
                json: jsonArg,
                role: { type: "string" },
                disabled: { type: "boolean" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.users.list({
                        role: args.role,
                        disabled: args.disabled,
                    }), Boolean(args.json));
                });
            },
        }),
        get: defineCommand({
            meta: { name: "get" },
            args: { home: homeArg, json: jsonArg, id: { type: "positional", required: true } },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.users.get(String(args.id)), Boolean(args.json));
                });
            },
        }),
        create: defineCommand({
            meta: { name: "create" },
            args: {
                home: homeArg,
                json: jsonArg,
                email: { type: "string", required: true },
                slug: { type: "string", required: true },
                name: { type: "string" },
                role: { type: "string", default: "viewer" },
                "avatar-url": { type: "string" },
                password: { type: "string", description: "Optional. Leave the value off to be asked" },
                "password-stdin": { type: "boolean", description: "Read the password from stdin" },
            },
            async run({ args }) {
                const password = await readPassword(args, { required: false, confirm: true });
                if (!password.ok)
                    return printResult(password, Boolean(args.json));
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.users.create({
                        email: args.email,
                        slug: args.slug,
                        name: args.name,
                        role: args.role ?? "viewer",
                        avatarUrl: args["avatar-url"],
                        password: password.data,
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
                email: { type: "string" },
                name: { type: "string" },
                role: { type: "string" },
                "avatar-url": { type: "string" },
                disabled: { type: "boolean" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.users.update(String(args.id), {
                        email: args.email,
                        name: args.name,
                        role: args.role,
                        avatarUrl: args["avatar-url"],
                        disabled: args.disabled,
                    }), Boolean(args.json));
                });
            },
        }),
        delete: defineCommand({
            meta: { name: "delete" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                force: { type: "boolean" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.users.remove(String(args.id), Boolean(args.force)), Boolean(args.json));
                });
            },
        }),
        passwd: defineCommand({
            meta: { name: "passwd", description: "Set a password and sign the user out everywhere" },
            args: {
                home: homeArg,
                json: jsonArg,
                id: { type: "positional", required: true },
                password: { type: "string", description: "Leave the value off to be asked" },
                "password-stdin": { type: "boolean", description: "Read the password from stdin" },
            },
            async run({ args }) {
                const password = await readPassword(args, { required: true, confirm: true });
                if (!password.ok)
                    return printResult(password, Boolean(args.json));
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.users.setPassword(String(args.id), password.data ?? ""), Boolean(args.json));
                });
            },
        }),
    },
});
export const secret = defineCommand({
    meta: { name: "secret", description: "TinyVault names (values stay in the vault)" },
    subCommands: {
        list: defineCommand({
            meta: { name: "list" },
            args: {
                home: homeArg,
                json: jsonArg,
                global: { type: "boolean" },
                project: { type: "string" },
                prefix: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.secrets.list({
                        global: Boolean(args.global) || !args.project,
                        project: args.project,
                        prefix: args.prefix,
                    }), Boolean(args.json));
                });
            },
        }),
        set: defineCommand({
            meta: { name: "set" },
            args: {
                home: homeArg,
                json: jsonArg,
                name: { type: "positional", required: true },
                global: { type: "boolean" },
                project: { type: "string" },
                stdin: { type: "boolean" },
                "from-file": { type: "string" },
            },
            async run({ args }) {
                let value = "";
                if (args["from-file"])
                    value = await readFile(args["from-file"], "utf8");
                else if (!process.stdin.isTTY)
                    value = (await readStdinText()).replace(/\r?\n$/, "");
                if (!value)
                    return printResult(err("invalid_object", "Pass the value on stdin or with --from-file"), Boolean(args.json));
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.secrets.set(String(args.name), value, {
                        global: Boolean(args.global) || !args.project,
                        project: args.project,
                    }), Boolean(args.json));
                });
            },
        }),
        delete: defineCommand({
            meta: { name: "delete" },
            args: {
                home: homeArg,
                json: jsonArg,
                name: { type: "positional", required: true },
                global: { type: "boolean" },
                project: { type: "string" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.secrets.remove(String(args.name), {
                        global: Boolean(args.global) || !args.project,
                        project: args.project,
                    }), Boolean(args.json));
                });
            },
        }),
        resolve: defineCommand({
            meta: { name: "resolve" },
            args: {
                home: homeArg,
                json: jsonArg,
                name: { type: "positional", required: true },
                project: { type: "string" },
                show: { type: "boolean" },
            },
            async run({ args }) {
                await withApi(args.home, Boolean(args.json), async (a) => {
                    printResult(await a.secrets.resolve(String(args.name), { project: args.project, show: Boolean(args.show) }), Boolean(args.json));
                });
            },
        }),
    },
});
