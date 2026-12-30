import { bindApi, err, ok, readConfig } from "#cronhouse/core";
import { getConnInfo } from "@hono/node-server/conninfo";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { isPublic } from "./public-routes.js";
import { ROUTES } from "./routes.js";
const STATUS = {
    unauthorized: 401,
    forbidden: 403,
    not_found: 404,
    conflict: 409,
    rate_limited: 429,
    internal: 500,
    vault: 502,
    unavailable: 503,
};
const MAX_BODY = 100 * 1024 * 1024;
const FAIL_WINDOW_MS = 5 * 60 * 1000;
const FAILS_PER_EMAIL = 10;
const FAILS_PER_ADDRESS = 50;
function send(result) {
    const status = result.ok ? 200 : (STATUS[result.code] ?? 400);
    return Response.json(result, { status });
}
function parse(schema, value) {
    const parsed = schema.safeParse(value);
    if (parsed.success)
        return ok(parsed.data);
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    return err("invalid_object", `${where}${issue?.message ?? "Invalid input"}`);
}
/** Counts attempts in a sliding window. Kept in memory: a restart clears it. */
function limiter() {
    const hits = new Map();
    const recent = (key) => (hits.get(key) ?? []).filter((t) => t > Date.now() - FAIL_WINDOW_MS);
    return {
        blocked: (key, max) => recent(key).length >= max,
        hit(key) {
            if (hits.size > 10_000)
                for (const k of hits.keys())
                    if (!recent(k).length)
                        hits.delete(k);
            hits.set(key, [...recent(key), Date.now()]);
        },
    };
}
const loginBody = z.union([
    z.object({ email: z.string().min(1), password: z.string().min(1) }).strict(),
    z.object({ code: z.string().min(1), verifier: z.string().min(1) }).strict(),
]);
const googleQuery = z.object({
    port: z.coerce.number().int().min(1).max(65535),
    challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    error: z.string().optional(),
});
export function createApp(opts) {
    const { ctx, auth, origin, log } = opts;
    const app = new Hono();
    const attempts = limiter();
    const address = (c) => {
        try {
            return getConnInfo(c).remote.address ?? "unknown";
        }
        catch {
            return "unknown";
        }
    };
    const tooMany = (c, email) => attempts.blocked(`${address(c)} ${email.toLowerCase()}`, FAILS_PER_EMAIL) ||
        attempts.blocked(address(c), FAILS_PER_ADDRESS);
    const countAttempt = (c, email) => {
        attempts.hit(`${address(c)} ${email.toLowerCase()}`);
        attempts.hit(address(c));
    };
    const slowDown = () => err("rate_limited", "Too many attempts. Try again in a few minutes.");
    const json = async (c) => (await c.req.json().catch(() => undefined));
    app.onError((error) => {
        log(`request failed: ${error.name}: ${error.message}\n${error.stack ?? ""}`.trimEnd());
        return send(err("internal", "Something went wrong. See the daemon log."));
    });
    app.notFound((c) => send(err("not_found", `No route: ${c.req.method} ${c.req.path}`)));
    app.use("*", async (c, next) => {
        await next();
        c.res.headers.set("cache-control", "no-store");
    });
    // Every route needs a token unless public-routes.ts lists it. This runs before any route is matched.
    app.use("*", async (c, next) => {
        if (isPublic(c.req.method, c.req.path))
            return next();
        const token = /^Bearer (\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
        const who = token ? await auth.verify(token) : null;
        if (!token || !who)
            return send(err("unauthorized", "Sign in first: crh auth login"));
        c.set("who", who);
        c.set("token", token);
        return next();
    });
    app.use("*", bodyLimit({ maxSize: MAX_BODY, onError: () => send(err("invalid_object", "The request is too large")) }));
    app.post("/v1/auth/login", async (c) => {
        const body = parse(loginBody, await json(c));
        if (!body.ok)
            return send(err("invalid_object", "Send email and password"));
        const who = "email" in body.data ? body.data.email : "google";
        if (tooMany(c, who))
            return send(slowDown());
        const result = "email" in body.data
            ? await auth.login(body.data.email, body.data.password)
            : auth.redeemCode(body.data.code, body.data.verifier);
        if (!result.ok)
            countAttempt(c, who);
        return send(result);
    });
    app.post("/v1/auth/forgot-password", async (c) => {
        const body = parse(z.object({ email: z.string().min(1) }).strict(), await json(c));
        if (!body.ok)
            return send(body);
        if (tooMany(c, body.data.email))
            return send(slowDown());
        countAttempt(c, body.data.email);
        await auth.forgotPassword(body.data.email);
        // The same answer whether or not the email exists.
        return send(ok({ message: "If that email has an account, a reset token is on its way." }));
    });
    app.post("/v1/auth/reset-password", async (c) => {
        const body = parse(z.object({ token: z.string().min(1), password: z.string() }).strict(), await json(c));
        if (!body.ok)
            return send(body);
        if (tooMany(c, "reset"))
            return send(slowDown());
        const result = await auth.resetPassword(body.data.token, body.data.password);
        if (!result.ok)
            countAttempt(c, "reset");
        return send(result);
    });
    app.get("/v1/auth/google", async (c) => {
        if (!auth.googleConfigured)
            return send(err("unavailable", "Google sign-in is not configured"));
        const query = parse(googleQuery, c.req.query());
        if (!query.ok)
            return send(query);
        const { port, challenge } = query.data;
        const complete = `${origin}/v1/auth/google/complete?port=${port}&challenge=${challenge}`;
        return auth.googleStart(c.req.raw.headers, complete, complete);
    });
    app.get("/api/auth/callback/google", (c) => auth.googleConfigured
        ? auth.googleCallback(c.req.raw)
        : send(err("unavailable", "Google sign-in is not configured")));
    app.get("/v1/auth/google/complete", async (c) => {
        const query = parse(googleQuery, c.req.query());
        if (!query.ok)
            return send(query);
        const back = new URL(`http://127.0.0.1:${query.data.port}/`);
        const code = query.data.error ? null : await auth.googleCode(c.req.raw.headers, query.data.challenge);
        if (code)
            back.searchParams.set("code", code);
        else
            back.searchParams.set("error", query.data.error ?? "no_session");
        const headers = new Headers({ location: back.toString() });
        // The CLI holds the token from here on, so the browser should not stay signed in.
        for (const name of Object.keys(parseCookies(c.req.header("cookie")))) {
            if (name.includes("better-auth"))
                headers.append("set-cookie", `${name}=; Path=/; Max-Age=0; Secure; HttpOnly`);
        }
        return new Response(null, { status: 302, headers });
    });
    app.get("/v1/auth/me", (c) => {
        const { user } = c.get("who");
        return send(ok({ id: user.cronhouseUserId, slug: user.slug, email: user.email, name: user.name, role: user.role }));
    });
    app.post("/v1/auth/logout", async (c) => {
        await ctx.index.auth.endSession(c.get("who").sessionId);
        return send(ok({ signedOut: true }));
    });
    app.post("/v1/auth/change-password", async (c) => {
        const body = parse(z.object({ currentPassword: z.string(), newPassword: z.string() }).strict(), await json(c));
        if (!body.ok)
            return send(body);
        const who = c.get("who");
        if (tooMany(c, who.user.email))
            return send(slowDown());
        const result = await auth.changePassword(who, body.data.currentPassword, body.data.newPassword);
        if (!result.ok)
            countAttempt(c, who.user.email);
        return send(result);
    });
    app.get("/v1/auth/jwks", async () => Response.json(await auth.jwks()));
    for (const r of ROUTES) {
        app.on(r.method, r.path, async (c) => {
            const query = r.query ? parse(r.query, c.req.query()) : ok(undefined);
            if (!query.ok)
                return send(query);
            const body = r.body ? parse(r.body, (await json(c)) ?? {}) : ok(undefined);
            if (!body.ok)
                return send(body);
            const config = await readConfig(ctx.home);
            if (!config.ok)
                return send(config);
            const { who, token } = c.var;
            const api = bindApi({ ...ctx, config: config.data, actor: who.actor });
            const result = await r.run({
                api,
                id: c.req.param("id") ?? "",
                param: (name) => c.req.param(name) ?? "",
                query: query.data,
                body: body.data,
                c,
                stillSignedIn: async () => (await auth.verify(token)) !== null,
            });
            return result instanceof Response ? result : send(result);
        });
    }
    return app;
}
function parseCookies(header) {
    const out = {};
    for (const part of (header ?? "").split(";")) {
        const at = part.indexOf("=");
        if (at > 0)
            out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
    }
    return out;
}
