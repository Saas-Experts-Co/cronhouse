import { createHash, createHmac, createPrivateKey, createPublicKey, randomBytes, type KeyObject } from "node:crypto";
import {
  bindApi,
  emailSettings,
  err,
  ok,
  readConfig,
  sendAppEmail,
  type Actor,
  type AuthUser,
  type Ctx,
  type Result,
} from "@cronhouse/core";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { bearer, jwt } from "better-auth/plugins";
import { SignJWT, exportJWK, jwtVerify } from "jose";

const ISSUER = "cronhouse";
const ALG = "ES256";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const CODE_TTL_MS = 60_000;
const ROLES = ["owner", "operator", "viewer"];

export type SignedIn = { token: string; expiresAt: string; user: { id: string; slug: string; email: string; role: string } };
export type Verified = { actor: Actor; sessionId: string; user: AuthUser };

export interface AuthService {
  googleConfigured: boolean;
  login(email: string, password: string): Promise<Result<SignedIn>>;
  verify(token: string): Promise<Verified | null>;
  forgotPassword(email: string): Promise<void>;
  resetPassword(token: string, password: string): Promise<Result<{ reset: true }>>;
  changePassword(who: Verified, current: string, next: string): Promise<Result<SignedIn>>;
  jwks(): Promise<{ keys: unknown[] }>;
  googleStart(headers: Headers, callbackURL: string, errorCallbackURL: string): Promise<Response>;
  googleCallback(request: Request): Promise<Response>;
  /** Turns the browser's session into a one-time code that only the holder of the verifier can use. */
  googleCode(headers: Headers, challenge: string): Promise<string | null>;
  redeemCode(code: string, verifier: string): Result<SignedIn>;
}

export async function googleCredentials(ctx: Ctx): Promise<{ clientId: string; clientSecret: string } | null> {
  const read = async (name: string): Promise<string> => {
    const fromEnv = process.env[name]?.trim();
    if (fromEnv) return fromEnv;
    const stored = await bindApi({ ...ctx, actor: undefined }).secrets.resolve(name, { show: true });
    return stored.ok ? (stored.data.value?.trim() ?? "") : "";
  };
  const clientId = await read("GOOGLE_CLIENT_ID");
  if (!clientId) return null;
  const clientSecret = await read("GOOGLE_CLIENT_SECRET");
  return clientSecret ? { clientId, clientSecret } : null;
}

export function createAuth(opts: {
  ctx: Ctx;
  keyPem: string;
  origin: string;
  google: { clientId: string; clientSecret: string } | null;
  log: (message: string) => void;
}): AuthService {
  const { ctx, origin, google, log } = opts;
  const store = ctx.index.auth;
  const privateKey: KeyObject = createPrivateKey(opts.keyPem);
  const publicKey = createPublicKey(privateKey);
  const kid = createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("hex").slice(0, 16);

  const auth = betterAuth({
    appName: "Cronhouse",
    baseURL: origin,
    basePath: "/api/auth",
    trustedOrigins: [origin],
    // Derived from the home's key, so there is no second secret to store.
    secret: createHmac("sha256", opts.keyPem).update("better-auth").digest("hex"),
    telemetry: { enabled: false },
    logger: { level: "error", log: (_level, message) => log(`auth: ${message}`) },
    database: drizzleAdapter(ctx.index.authDb.db as never, {
      provider: ctx.index.authDb.provider,
      schema: ctx.index.authDb.schema,
    }),
    user: {
      additionalFields: {
        cronhouseUserId: { type: "string", required: true, input: false },
        slug: { type: "string", required: true, input: false },
        role: { type: "string", required: true, input: false },
        disabled: { type: "boolean", required: true, input: false },
      },
    },
    session: { expiresIn: SESSION_SECONDS },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        // Not awaited, so response time does not reveal whether the email exists.
        void mailReset(user.id, user.email, token);
      },
    },
    // Accounts are created by owners, never by sign-up, so an unverified local email is safe to link.
    // Google is deliberately not a trusted provider: it must report the email as verified.
    account: { accountLinking: { enabled: true, requireLocalEmailVerified: false } },
    socialProviders: google ? { google: { ...google, disableSignUp: true } } : {},
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const row = await store.get(session.userId);
            if (!row || row.disabled) {
              throw new APIError("FORBIDDEN", { code: "account_disabled", message: "This account is disabled" });
            }
          },
        },
      },
    },
    plugins: [
      bearer(),
      jwt({
        disableSettingJwtHeader: true,
        jwks: { remoteUrl: `${origin}/v1/auth/jwks`, keyPairConfig: { alg: ALG } },
        jwt: {
          issuer: ISSUER,
          audience: ISSUER,
          expirationTime: `${SESSION_SECONDS}s`,
          definePayload: ({ user, session }) => ({
            cronhouseUserId: user.cronhouseUserId,
            slug: user.slug,
            role: user.role,
            sid: session.id,
          }),
          sign: (payload) => new SignJWT(payload).setProtectedHeader({ alg: ALG, kid, typ: "JWT" }).sign(privateKey),
        },
      }),
    ],
  });

  async function mailReset(userId: string, email: string, token: string): Promise<void> {
    try {
      const row = await store.get(userId);
      if (!row || row.disabled) return;
      const config = await readConfig(ctx.home);
      const settings = config.ok ? emailSettings(config.data) : null;
      if (!settings) {
        log("password reset mail was not sent: email is not configured");
        return;
      }
      const command = `crh auth reset-password --token ${token}`;
      await sendAppEmail(
        settings,
        [email],
        "Reset your Cronhouse password",
        `Run this command to choose a new password. The token works once and expires in one hour.\n\n${command}\n\nIf you did not ask for this, ignore this email.`,
        `<p>Run this command to choose a new password. The token works once and expires in one hour.</p><pre>${command}</pre><p>If you did not ask for this, ignore this email.</p>`,
      );
    } catch (error) {
      log(`password reset mail was not sent: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }

  async function signedIn(sessionToken: string, userId: string): Promise<Result<SignedIn>> {
    const user = await store.get(userId);
    if (!user) return err("unauthorized", "Sign-in failed");
    const issued = await auth.api.getToken({ headers: new Headers({ authorization: `Bearer ${sessionToken}` }) });
    return ok({
      token: issued.token,
      expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000).toISOString(),
      user: { id: user.cronhouseUserId, slug: user.slug, email: user.email, role: user.role },
    });
  }

  async function login(email: string, password: string): Promise<Result<SignedIn>> {
    try {
      const result = await auth.api.signInEmail({ body: { email, password } });
      return await signedIn(result.token, result.user.id);
    } catch (error) {
      if (!(error instanceof APIError)) throw error;
      if (error.body?.code === "account_disabled") return err("forbidden", "This account is disabled");
      return err("unauthorized", "Wrong email or password");
    }
  }

  const codes = new Map<string, { challenge: string; expires: number; value: SignedIn }>();

  return {
    googleConfigured: google !== null,
    login,
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, publicKey, { algorithms: [ALG], issuer: ISSUER, audience: ISSUER });
        if (typeof payload.sub !== "string" || typeof payload.sid !== "string") return null;
        // The signature alone is not enough: signing out, disabling, or demoting must apply at once.
        if (!(await store.sessionActive(payload.sid, payload.sub))) return null;
        const user = await store.get(payload.sub);
        if (!user || user.disabled || !ROLES.includes(user.role)) return null;
        const actor: Actor = { userId: user.cronhouseUserId, slug: user.slug, role: user.role as Actor["role"] };
        return { actor, sessionId: payload.sid, user };
      } catch {
        return null;
      }
    },
    async forgotPassword(email) {
      try {
        await auth.api.requestPasswordReset({ body: { email } });
      } catch (error) {
        log(`password reset request failed: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    },
    async resetPassword(token, password) {
      try {
        await auth.api.resetPassword({ body: { token, newPassword: password } });
        return ok({ reset: true });
      } catch (error) {
        if (!(error instanceof APIError)) throw error;
        return err("invalid_object", error.message || "The reset token is invalid or expired");
      }
    },
    async changePassword(who, current, next) {
      const checked = await login(who.user.email, current);
      if (!checked.ok) return err("forbidden", "Current password is wrong");
      const changed = await bindApi({ ...ctx, actor: undefined }).users.setPassword(who.user.id, next);
      if (!changed.ok) return changed;
      return login(who.user.email, next);
    },
    async jwks() {
      return { keys: [{ ...(await exportJWK(publicKey)), kid, alg: ALG, use: "sig" }] };
    },
    async googleStart(headers, callbackURL, errorCallbackURL) {
      const started = await auth.api.signInSocial({
        body: { provider: "google", callbackURL, errorCallbackURL, disableRedirect: true },
        headers,
        asResponse: true,
      });
      const { url } = (await started.json()) as { url?: string };
      if (!started.ok || !url) throw new Error("Google sign-in could not start");
      const redirect = new Headers({ location: url });
      for (const cookie of started.headers.getSetCookie()) redirect.append("set-cookie", cookie);
      return new Response(null, { status: 302, headers: redirect });
    },
    googleCallback: (request) => auth.handler(request),
    async googleCode(headers, challenge) {
      const found = await auth.api.getSession({ headers });
      if (!found) return null;
      const result = await signedIn(found.session.token, found.user.id);
      if (!result.ok) return null;
      const now = Date.now();
      for (const [key, entry] of codes) if (entry.expires < now) codes.delete(key);
      const code = randomBytes(32).toString("base64url");
      codes.set(code, { challenge, expires: now + CODE_TTL_MS, value: result.data });
      return code;
    },
    redeemCode(code, verifier) {
      const entry = codes.get(code);
      codes.delete(code);
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      if (!entry || entry.expires < Date.now() || entry.challenge !== challenge) {
        return err("unauthorized", "The sign-in code is invalid or expired");
      }
      return ok(entry.value);
    },
  };
}
