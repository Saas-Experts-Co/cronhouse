import { appendFile } from "node:fs/promises";
import { createServer } from "node:https";
import path from "node:path";
import { DEFAULT_PROXY, err, ok } from "#cronhouse/core";
import { createAdaptorServer } from "@hono/node-server";
import { createApp } from "./app.js";
import { createAuth, googleCredentials } from "./auth.js";
import { ensureCert } from "./cert.js";
function urlHost(host) {
    if (host === "0.0.0.0" || host === "::")
        return "127.0.0.1";
    return host.includes(":") ? `[${host}]` : host;
}
/** Starts HTTPS for this home. The daemon calls it once it holds the lock. */
export async function startProxy(ctx) {
    const { host, port } = ctx.config.proxy ?? DEFAULT_PROXY;
    // The detached daemon has no terminal, so problems go to a file in the home.
    const log = (message) => {
        void appendFile(path.join(ctx.home, "daemon.log"), `${new Date().toISOString()} ${message}\n`).catch(() => undefined);
    };
    const cert = await ensureCert(ctx.home, host);
    // The port may be 0, and sign-in needs the real URL, so the app is built after the server listens.
    let handle = () => Response.json(err("unavailable", "Starting"), { status: 503 });
    const server = createAdaptorServer({
        fetch: (request, env) => handle(request, env),
        createServer,
        serverOptions: { key: cert.key, cert: cert.cert, minVersion: "TLSv1.2" },
    });
    const listening = await new Promise((resolve) => {
        server.once("error", (error) => {
            resolve(error.code === "EADDRINUSE"
                ? err("conflict", `Port ${port} on ${host} is in use. Change it with: crh config set proxy.port <port>`)
                : err("unavailable", `Could not listen on ${host}:${port}: ${error.message}`));
        });
        server.listen(port, host, () => resolve(ok(server.address().port)));
    });
    if (!listening.ok)
        return listening;
    const origin = `https://${urlHost(host)}:${listening.data}`;
    const auth = createAuth({ ctx, keyPem: cert.key, origin, google: await googleCredentials(ctx), log });
    const app = createApp({ ctx, auth, origin, log });
    handle = (request, env) => app.fetch(request, env);
    return ok({
        listenUrl: origin,
        certFingerprint: cert.fingerprint,
        close: () => new Promise((resolve) => {
            server.close(() => resolve());
            server.closeAllConnections();
        }),
    });
}
