import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { DEFAULT_PROXY, err, ok, readConfig } from "#cronhouse/core";
import { defineCommand } from "citty";
import { homeArg, jsonArg } from "../args.js";
import { readPassword } from "../password.js";
import { printResult } from "../print.js";
import { checkUrl, connection, dropSession, remoteUrl, saveSession } from "../remote.js";
const GOOGLE_WAIT_MS = 5 * 60 * 1000;
const GOOGLE_ERRORS = {
    signup_disabled: "No Cronhouse user has that Google email. Ask an owner to create the account.",
    account_not_linked: "Google has not verified that email address.",
    account_disabled: "This account is disabled.",
    access_denied: "Google sign-in was cancelled.",
};
/** Auth commands always talk to a daemon: --url if given, otherwise this home's own listener. */
async function daemonUrl(home) {
    const url = remoteUrl();
    if (url)
        return checkUrl(url);
    const config = await readConfig(home || process.env.CRONHOUSE_HOME);
    if (!config.ok)
        return config;
    const { host, port } = config.data.proxy ?? DEFAULT_PROXY;
    const reach = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host.includes(":") ? `[${host}]` : host;
    return ok(`https://${reach}:${port}`);
}
async function withDaemon(args, fn) {
    const url = await daemonUrl(args.home);
    if (!url.ok)
        return printResult(url, Boolean(args.json));
    const { RemoteClient } = await import("#cronhouse/proxy/client");
    const http = new RemoteClient(await connection(args.home, url.data));
    printResult(await fn(http, url.data), Boolean(args.json));
}
function openBrowser(url) {
    if (process.env.BROWSER === "none")
        return;
    const [command, args] = process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
        : [process.platform === "darwin" ? "open" : "xdg-open", [url]];
    const child = spawn(command, args, { stdio: "ignore", detached: true, windowsHide: true });
    child.on("error", () => undefined);
    child.unref();
}
/** The browser returns a one-time code to this process. Only the verifier held here can redeem it. */
async function googleLogin(http, url) {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const server = createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const start = `${url}/v1/auth/google?port=${server.address().port}&challenge=${challenge}`;
    try {
        const answer = new Promise((resolve) => {
            const timer = setTimeout(() => resolve(err("unavailable", "Google sign-in timed out")), GOOGLE_WAIT_MS);
            server.on("request", (req, res) => {
                const params = new URL(req.url ?? "/", "http://127.0.0.1").searchParams;
                const code = params.get("code");
                const problem = params.get("error");
                res.setHeader("content-type", "text/plain; charset=utf-8");
                if (!code && !problem) {
                    res.statusCode = 404;
                    res.end();
                    return;
                }
                res.end(code ? "Signed in. You can close this window." : "Sign-in failed. Return to the terminal.");
                clearTimeout(timer);
                resolve(code ? ok(code) : err("unauthorized", GOOGLE_ERRORS[problem ?? ""] ?? `Google sign-in failed: ${problem}`));
            });
        });
        process.stderr.write(`Open this page to sign in with Google:\n${start}\n`);
        openBrowser(start);
        const code = await answer;
        if (!code.ok)
            return code;
        return await http.json("POST", "/v1/auth/login", { body: { code: code.data, verifier } });
    }
    finally {
        server.close();
        server.closeAllConnections();
    }
}
export const auth = defineCommand({
    meta: { name: "auth", description: "Sign in to a running daemon" },
    subCommands: {
        login: defineCommand({
            meta: { name: "login", description: "Sign in with a password or Google" },
            args: {
                home: homeArg,
                json: jsonArg,
                email: { type: "string" },
                password: { type: "string", description: "Leave the value off to be asked" },
                "password-stdin": { type: "boolean" },
                google: { type: "boolean" },
            },
            async run({ args }) {
                await withDaemon(args, async (http, url) => {
                    let result;
                    if (args.google)
                        result = await googleLogin(http, url);
                    else {
                        if (!args.email)
                            return err("invalid_object", "Pass --email or --google");
                        const password = await readPassword(args, { required: true, confirm: false });
                        if (!password.ok)
                            return password;
                        result = await http.json("POST", "/v1/auth/login", { body: { email: args.email, password: password.data } });
                    }
                    if (!result.ok)
                        return result;
                    await saveSession(args.home, { url, token: result.data.token, expiresAt: result.data.expiresAt });
                    return ok({ ...result.data.user, title: result.data.user.email, expiresAt: result.data.expiresAt });
                });
            },
        }),
        logout: defineCommand({
            meta: { name: "logout", description: "Sign out and forget the token" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withDaemon(args, async (http) => {
                    const result = await http.json("POST", "/v1/auth/logout");
                    // Keep the token if the daemon was unreachable, so the session can still be ended later.
                    if (result.ok || result.code === "unauthorized")
                        await dropSession(args.home);
                    return result;
                });
            },
        }),
        whoami: defineCommand({
            meta: { name: "whoami", description: "Show who is signed in" },
            args: { home: homeArg, json: jsonArg },
            async run({ args }) {
                await withDaemon(args, (http) => http.json("GET", "/v1/auth/me"));
            },
        }),
        "forgot-password": defineCommand({
            meta: { name: "forgot-password", description: "Email a reset token" },
            args: { home: homeArg, json: jsonArg, email: { type: "string", required: true } },
            async run({ args }) {
                await withDaemon(args, (http) => http.json("POST", "/v1/auth/forgot-password", { body: { email: args.email } }));
            },
        }),
        "reset-password": defineCommand({
            meta: { name: "reset-password", description: "Choose a new password with an emailed token" },
            args: {
                home: homeArg,
                json: jsonArg,
                token: { type: "string", required: true },
                password: { type: "string", description: "Leave the value off to be asked" },
                "password-stdin": { type: "boolean" },
            },
            async run({ args }) {
                await withDaemon(args, async (http) => {
                    const password = await readPassword(args, { required: true, confirm: true });
                    if (!password.ok)
                        return password;
                    return http.json("POST", "/v1/auth/reset-password", { body: { token: args.token, password: password.data } });
                });
            },
        }),
    },
});
