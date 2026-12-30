import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { AUTH_ROUTES, ROUTES } from "@cronhouse/proxy";
import { childEnv, expectFail, expectOk, sh, shViaProxy, startDaemon, stopDaemon } from "../exec.js";
import { OWNER, PASSWORD, waitFor, type Group, type World } from "./world.js";

const PUBLIC = [
  "POST /v1/auth/login",
  "POST /v1/auth/forgot-password",
  "POST /v1/auth/reset-password",
  "GET /v1/auth/google",
  "GET /api/auth/callback/google",
  "GET /v1/auth/google/complete",
];

const sessions = (w: World, slug: string) =>
  w.sql("SELECT s.* FROM auth_session s JOIN auth_user u ON u.id = s.user_id WHERE u.slug = ?", slug);

async function gate(w: World): Promise<void> {
  const routes = [...ROUTES, ...AUTH_ROUTES].map((r) => `${r.method} ${r.path}`);
  const open = routes.filter((r) => PUBLIC.includes(r));
  assert.deepEqual([...new Set(open)].sort(), [...PUBLIC].sort());
  for (const name of [...routes, "GET /v1/nope", "GET /", "POST /api/auth/sign-up/email", "POST /api/auth/sign-in/email", "GET /api/auth/get-session"]) {
    const [method, route] = name.split(" ") as [string, string];
    if (PUBLIC.includes(name)) continue;
    const out = await w.fetch(method, route.replace(/:\w+/g, "x"));
    assert.equal(out.status, 401, name);
    assert.deepEqual([out.json.ok, out.json.code], [false, "unauthorized"], name);
  }

  const token = await w.token();
  const [head, body, sig] = token.split(".") as [string, string, string];
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), role: "owner", slug: "x" })).toString("base64url");
  const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${body}.`;
  for (const bad of ["x", `${head}.${forged}.${sig}`, none, `${token}x`]) {
    assert.equal((await w.fetch("GET", "/v1/projects", { token: bad })).status, 401);
  }
  assert.equal((await w.fetch("GET", "/v1/projects", { headers: { authorization: `Basic ${token}` } })).status, 401);
  assert.equal((await w.fetch("GET", "/v1/projects", { headers: { cookie: `better-auth.session_token=${token}` } })).status, 401);

  const good = await w.fetch("GET", "/v1/projects", { token });
  assert.equal(good.status, 200);
  assert.equal(good.headers["cache-control"], "no-store");
  assert.equal((await w.fetch("GET", "/v1/nope", { token })).status, 404);

  // Input is checked before it reaches a command.
  const cases: Array<[string, string, unknown]> = [
    ["GET", "/v1/users?role=admin", undefined],
    ["GET", "/v1/users?extra=1", undefined],
    ["POST", "/v1/projects", { name: "x", slug: "../x" }],
    ["POST", "/v1/projects", { name: "x", slug: "x", extra: 1 }],
    ["POST", "/v1/projects", "{broken"],
    ["PUT", "/v1/projects/default/assets/file?path=x.txt", undefined],
    ["POST", "/v1/skills", undefined],
    ["GET", "/v1/runs/x/events?since=-1", undefined],
  ];
  await w.unchanged(async () => {
    for (const [method, route, input] of cases) {
      const out = await w.fetch(method, route, { token, body: input });
      assert.equal(out.status, 400, route);
      assert.equal(out.json.code, "invalid_object", route);
    }
  });

  const jwks = await w.fetch("GET", "/v1/auth/jwks", { token });
  assert.equal(jwks.json.keys.length, 1);
  assert.equal(jwks.json.keys[0].d, undefined);
  assert.equal(jwks.json.keys[0].kid, JSON.parse(Buffer.from(head, "base64url").toString()).kid);
}

async function passwords(w: World): Promise<void> {
  const mara = await w.person("mara", "operator");
  const home = await w.client("mara");
  const via = (argv: string[], opts: { stdin?: string } = {}) => {
    w.invoked.add(argv.slice(0, 2).join(" "));
    return shViaProxy(w.ctx, argv, { ...opts, clientHome: home });
  };
  const session = () => JSON.parse(readFileSync(path.join(home, "session.json"), "utf8"));

  const saved = session();
  assert.equal(saved.url, w.ctx.daemon!.url);
  assert.deepEqual(JSON.parse(Buffer.from(saved.token.split(".")[1], "base64url").toString()).slug, "mara");
  const [row] = await sessions(w, "mara");
  assert.ok(row);
  assert.equal(JSON.stringify(row).includes(saved.token), false);
  const me = expectOk<any>(await via(["auth", "whoami"]), "whoami");
  assert.deepEqual([me.id, me.slug, me.role], [mara.id, "mara", "operator"]);

  const wrong = expectFail(await via(["auth", "login", "--email", "mara@test.example", "--password", "wrong-password"]), "wrong", "unauthorized");
  const nobody = expectFail(await via(["auth", "login", "--email", "nobody@test.example", "--password", "wrong-password"]), "nobody", "unauthorized");
  assert.equal(wrong.error, nobody.error);
  expectFail(await via(["auth", "login"]), "no email", "invalid_object");
  expectFail(await via(["auth", "login", "--email", "mara@test.example"]), "no terminal", "invalid_object");
  assert.equal(session().token, saved.token);
  assert.equal((await sessions(w, "mara")).length, 1);

  expectOk(await via(["auth", "login", "--email", "MARA@test.example", "--password-stdin"], { stdin: PASSWORD }), "stdin login");
  assert.equal((await sessions(w, "mara")).length, 2);
  const token = session().token;

  // Without --url, auth commands use this home's own listener.
  const port = new URL(w.ctx.daemon!.url).port;
  await w.local(["config", "set", "proxy.port", port]);
  await w.local(["auth", "login", "--email", "root@test.example", "--password", PASSWORD]);
  assert.equal((await w.local(["auth", "whoami"])).slug, OWNER);
  await w.local(["auth", "logout"]);
  assert.equal(w.has("session.json"), false);
  await w.localFail(["auth", "whoami"], "unauthorized");

  // Changing a password ends every session and answers with a new one.
  const post = (body: unknown, as = token) => w.fetch("POST", "/v1/auth/change-password", { token: as, body });
  assert.equal((await post({ currentPassword: "wrong-password", newPassword: "changed-password-1" })).status, 403);
  assert.equal((await post({ currentPassword: PASSWORD, newPassword: "short" })).status, 400);
  assert.equal((await post({ currentPassword: PASSWORD })).status, 400);
  const changed = await post({ currentPassword: PASSWORD, newPassword: "changed-password-1" });
  assert.equal(changed.status, 200);
  assert.equal((await w.fetch("GET", "/v1/auth/me", { token })).status, 401);
  assert.equal((await w.fetch("GET", "/v1/auth/me", { token: changed.json.data.token })).status, 200);

  // An owner's reset signs the person out too.
  await w.ok(["user", "passwd", "mara", "--password", PASSWORD]);
  assert.equal((await sessions(w, "mara")).length, 0);
  assert.equal((await w.fetch("GET", "/v1/auth/me", { token: changed.json.data.token })).status, 401);
  expectFail(await via(["auth", "whoami"]), "old token", "unauthorized");

  expectOk(await via(["auth", "login", "--email", "mara@test.example", "--password", PASSWORD]), "again");
  const last = session().token;
  expectOk(await via(["auth", "logout"]), "logout");
  assert.equal(existsSync(path.join(home, "session.json")), false);
  assert.equal((await sessions(w, "mara")).length, 0);
  assert.equal((await w.fetch("GET", "/v1/auth/me", { token: last })).status, 401);
  expectFail(await via(["auth", "logout"]), "logout twice", "unauthorized");

  // Disabled people lose access at once and cannot sign in.
  expectOk(await via(["auth", "login", "--email", "mara@test.example", "--password", PASSWORD]), "before disable");
  await w.ok(["user", "update", "mara", "--disabled"]);
  assert.equal((await sessions(w, "mara")).length, 0);
  expectFail(await via(["project", "list"]), "disabled", "unauthorized");
  expectFail(await via(["auth", "login", "--email", "mara@test.example", "--password", PASSWORD]), "disabled login", "forbidden");
  await w.ok(["user", "update", "mara", "--no-disabled"]);

  // Sessions belong to one address and one certificate.
  expectFail(await sh(w.ctx, ["project", "list", "--url", "http://127.0.0.1:1"], { home }), "http", "invalid_object");
  expectFail(await sh(w.ctx, ["project", "list", "--url", "https://127.0.0.1:1"], { home }), "nothing there", undefined);
  expectFail(await sh(w.ctx, ["project", "list", "--url", w.ctx.daemon!.url], { home: path.join(w.root, "bare") }), "no cert", undefined);
  expectFail(await sh(w.ctx, ["project", "list"], { home, env: { CRONHOUSE_URL: w.ctx.daemon!.url } }), "env url", "unauthorized");

  for (const argv of [["init"], ["daemon", "stop"], ["daemon", "start"], ["daemon", "ensure"], ["daemon", "install", "--accept-risk"], ["daemon", "uninstall"], ["runtime", "login", "codex"], ["run-worker", "--run-id", "x"]]) {
    expectFail(await shViaProxy(w.ctx, argv, { clientHome: await w.client(OWNER) }), argv.join(" "), "forbidden");
  }

  // Ten failures lock that email from this address, even with the right password.
  for (let i = 0; i < 10; i += 1) {
    const out = await w.fetch("POST", "/v1/auth/login", { body: { email: "root@test.example", password: `wrong-${i}` } });
    if (out.status === 429) break;
  }
  const locked = await w.fetch("POST", "/v1/auth/login", { body: { email: "root@test.example", password: PASSWORD } });
  assert.deepEqual([locked.status, locked.json.code], [429, "rate_limited"]);
  assert.deepEqual(await w.leaks(PASSWORD, /^$/), []);
}

async function resets(w: World): Promise<void> {
  await w.person("mara", "operator");
  await w.person("off", "viewer");
  await w.ok(["user", "update", "off", "--disabled"]);
  const home = await w.client("mara");
  const via = (argv: string[], opts: { stdin?: string } = {}) => {
    w.invoked.add(argv.slice(0, 2).join(" "));
    return shViaProxy(w.ctx, argv, { ...opts, clientHome: home });
  };
  const forgot = async (email: string) => expectOk<any>(await via(["auth", "forgot-password", "--email", email]), "forgot").message;
  const mails = () => w.log("network").filter((n) => n.to === "sendgrid");

  const answer = await forgot("mara@test.example");
  await waitFor("the skipped mail", async () => w.has("daemon.log") && w.text("daemon.log").includes("email is not configured"));
  assert.equal(mails().length, 0);

  await w.local(["config", "set", "email.from", "house@test.example"]);
  await w.local(["config", "set", "email.apiKey", "SG.fake"]);
  assert.equal(await forgot("nobody@test.example"), answer);
  assert.equal(await forgot("off@test.example"), answer);
  assert.equal(await forgot("mara@test.example"), answer);
  const mail = await waitFor("the reset mail", async () => mails()[0]);
  assert.equal(mails().length, 1);
  assert.match(JSON.stringify(mail.body), /mara@test\.example/);
  const token = /reset-password --token (\S+?)(?:\\n|\\r|<|"|\s)/.exec(JSON.stringify(mail.body))![1]!;
  assert.deepEqual(await w.leaks(token, /^index\.sqlite/), []);
  assert.equal(w.ctx.daemon!.output().includes(token), false);

  const before = await sessions(w, "mara");
  assert.equal(before.length, 1);
  expectFail(await via(["auth", "reset-password", "--token", "nope", "--password", "reset-password-1"]), "bad token", "invalid_object");
  expectFail(await via(["auth", "reset-password", "--token", token, "--password", "short"]), "short", "invalid_object");
  expectFail(await via(["auth", "reset-password", "--token", token]), "no terminal", "invalid_object");
  assert.equal((await sessions(w, "mara")).length, 1);
  expectOk(await via(["auth", "reset-password", "--token", token, "--password-stdin"], { stdin: "reset-password-1" }), "reset");
  assert.equal((await sessions(w, "mara")).length, 0);
  expectFail(await via(["auth", "reset-password", "--token", token, "--password", "reset-password-2"]), "token reuse", "invalid_object");
  expectFail(await via(["auth", "login", "--email", "mara@test.example", "--password", PASSWORD]), "old password", "unauthorized");
  expectOk(await via(["auth", "login", "--email", "mara@test.example", "--password", "reset-password-1"]), "new password");

  await writeFile(path.join(w.root, "fake", "mail-down"), "", "utf8");
  assert.equal(await forgot("mara@test.example"), answer);
  await waitFor("the mail failure", async () => /password reset mail was not sent: (?!email)/.test(w.text("daemon.log")));
}

type Identity = { sub: string; email: string; email_verified?: boolean; name?: string };

/** Plays the browser: follows Cronhouse's redirects with cookies, and answers for Google's page. */
async function browser(w: World, start: string, who: Identity | "cancel"): Promise<string> {
  const jar = new Map<string, string>();
  let next = start;
  for (let hop = 0; hop < 6; hop += 1) {
    const url = new URL(next);
    if (url.hostname === "accounts.google.com") {
      const back = new URL(url.searchParams.get("redirect_uri")!);
      assert.equal(back.pathname, "/api/auth/callback/google");
      back.searchParams.set("state", url.searchParams.get("state")!);
      if (who === "cancel") back.searchParams.set("error", "access_denied");
      else back.searchParams.set("code", Buffer.from(JSON.stringify({ email_verified: true, name: "G", ...who })).toString("base64url"));
      next = back.toString();
      continue;
    }
    if (url.protocol === "http:") {
      await fetch(new URL("/favicon.ico", url)).then((r) => assert.equal(r.status, 404));
      return (await fetch(url)).text();
    }
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const out = await w.fetch("GET", `${url.pathname}${url.search}`, { headers: cookie ? { cookie } : {} });
    assert.equal(out.status, 302, out.body.toString("utf8"));
    for (const line of [out.headers["set-cookie"] ?? []].flat()) {
      const [pair] = line.split(";");
      const at = pair!.indexOf("=");
      if (/max-age=0/i.test(line)) jar.delete(pair!.slice(0, at));
      else jar.set(pair!.slice(0, at), pair!.slice(at + 1));
    }
    next = String(out.headers.location);
  }
  throw new Error("Too many redirects");
}

async function google(w: World): Promise<void> {
  await w.person("mara", "operator");
  await w.person("off", "viewer");
  await w.ok(["user", "update", "off", "--disabled"]);
  const home = await w.client("mara");
  const wanted = `/v1/auth/google?port=5000&challenge=${"a".repeat(43)}`;
  assert.equal((await w.fetch("GET", wanted)).status, 503);
  assert.equal((await w.fetch("GET", "/api/auth/callback/google?code=x&state=y")).status, 503);

  await stopDaemon(w.ctx);
  await w.local(["secret", "set", "GOOGLE_CLIENT_SECRET", "--global"], { stdin: "google-secret-value" });
  // One value from the environment and one from the vault.
  await startDaemon(w.ctx, { GOOGLE_CLIENT_ID: "client-1" });
  assert.equal((await w.fetch("GET", "/v1/auth/google?port=0&challenge=x")).status, 400);
  assert.equal((await w.fetch("GET", "/v1/auth/google/complete?port=0&challenge=x")).status, 400);

  const signIn = async (who: Identity | "cancel") => {
    let page: Promise<string> | undefined;
    w.invoked.add("auth login");
    const out = await shViaProxy(w.ctx, ["auth", "login", "--google"], {
      clientHome: home,
      onStderr: (text) => {
        const url = /^https:\S+/m.exec(text)?.[0];
        if (url && text.endsWith("\n")) page ??= browser(w, url, who);
      },
    });
    return { out, page: await page };
  };
  const links = () => w.sql("SELECT a.*, u.slug FROM auth_account a JOIN auth_user u ON u.id = a.user_id WHERE a.provider_id = 'google'");

  const first = await signIn({ sub: "g-1", email: "mara@test.example" });
  assert.equal(expectOk<any>(first.out, "google sign-in").slug, "mara");
  assert.match(first.page!, /Signed in/);
  assert.deepEqual((await links()).map((l) => [l.slug, l.account_id]), [["mara", "g-1"]]);
  assert.equal((await w.sql("SELECT * FROM auth_user")).length, 3);
  assert.equal(w.log("network").find((n) => n.to === "google-token").pkce, true);
  assert.deepEqual(Object.keys(w.json("users", "mara.json")).filter((k) => /google|account|provider/i.test(k)), []);
  assert.deepEqual(await w.leaks("google-secret-value", /^(index\.sqlite|.*vault)/), []);
  expectOk(await shViaProxy(w.ctx, ["auth", "whoami"], { clientHome: home }), "whoami after google");

  // The link is by Google account, so a later email change at Google keeps working.
  assert.equal(expectOk<any>((await signIn({ sub: "g-1", email: "moved@test.example" })).out, "second").slug, "mara");
  assert.equal((await links()).length, 1);
  // The password still works beside Google.
  assert.equal((await w.fetch("POST", "/v1/auth/login", { body: { email: "mara@test.example", password: PASSWORD } })).status, 200);

  for (const [who, code] of [
    [{ sub: "g-2", email: "stranger@test.example" }, /Ask an owner/],
    [{ sub: "g-3", email: "root@test.example", email_verified: false }, /not verified/],
    [{ sub: "g-4", email: "off@test.example" }, /disabled|failed/],
    ["cancel", /cancelled/],
  ] as Array<[Identity | "cancel", RegExp]>) {
    const { out, page } = await signIn(who);
    assert.match(expectFail(out, "refused google", "unauthorized").error, code);
    assert.match(page!, /failed/);
  }
  assert.deepEqual((await links()).filter((l) => l.slug !== "off").map((l) => l.slug), ["mara"]);
  assert.equal((await w.sql("SELECT * FROM auth_user")).length, 3);
  assert.equal((await sessions(w, "off")).length, 0);

  // A code works once, and only with its own verifier.
  const redeem = (body: unknown) => w.fetch("POST", "/v1/auth/login", { body });
  assert.equal((await redeem({ code: "made-up", verifier: "x" })).status, 401);
  const noSession = await w.fetch("GET", `/v1/auth/google/complete?port=5000&challenge=${"a".repeat(43)}`);
  assert.match(String(noSession.headers.location), /^http:\/\/127\.0\.0\.1:5000\/\?error=no_session$/);
  assert.equal(existsSync(path.join(home, "session.json")), true);
  assert.equal(JSON.parse(await readFile(path.join(home, "session.json"), "utf8")).url, w.ctx.daemon!.url);
  assert.equal(childEnv(w.ctx).BROWSER, "none");
}

export const signin: Group[] = [
  { name: "gate", leaves: [], routes: ["GET /v1/auth/jwks"], passes: ["proxy"], run: gate },
  {
    name: "passwords",
    leaves: ["auth login", "auth logout", "auth whoami"],
    routes: ["POST /v1/auth/change-password"],
    passes: ["proxy"],
    postgres: true,
    run: passwords,
  },
  { name: "resets", leaves: ["auth forgot-password", "auth reset-password"], passes: ["proxy"], postgres: true, run: resets },
  { name: "google", leaves: ["auth login"], routes: ["GET /api/auth/callback/google"], passes: ["proxy"], postgres: true, run: google },
];
