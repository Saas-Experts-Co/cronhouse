import { and, eq, ne } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { newId } from "../ids.js";
import * as sqliteAuth from "./auth.sqlite.schema.js";

export type AuthUser = typeof sqliteAuth.user.$inferSelect;

/** What the proxy hands to better-auth's drizzle adapter. */
export type AuthDb = { provider: "sqlite" | "pg"; db: unknown; schema: Record<string, unknown> };

export type AuthPerson = {
  id: string;
  slug: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  role: string;
  disabled: boolean;
};

export interface AuthStore {
  get(userId: string): Promise<AuthUser | null>;
  findByEmail(email: string): Promise<AuthUser | null>;
  /** Inserts or updates the sign-in row for a person. Leaves their password and Google link alone. */
  save(person: AuthPerson): Promise<void>;
  /** Removes the row. Sessions, passwords, and Google links go with it. */
  remove(userId: string): Promise<void>;
  setPassword(userId: string, hash: string): Promise<void>;
  sessionActive(sessionId: string, userId: string): Promise<boolean>;
  endSession(sessionId: string): Promise<void>;
  endSessions(userId: string): Promise<void>;
}

const INIT_SQL = (time: string, bool: string, no: string) => `
CREATE TABLE IF NOT EXISTS auth_user (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  email_verified ${bool} NOT NULL DEFAULT ${no},
  image text,
  created_at ${time} NOT NULL,
  updated_at ${time} NOT NULL,
  cronhouse_user_id text NOT NULL UNIQUE,
  slug text NOT NULL UNIQUE,
  role text NOT NULL,
  disabled ${bool} NOT NULL DEFAULT ${no}
);
CREATE TABLE IF NOT EXISTS auth_session (
  id text PRIMARY KEY,
  expires_at ${time} NOT NULL,
  token text NOT NULL UNIQUE,
  created_at ${time} NOT NULL,
  updated_at ${time} NOT NULL,
  ip_address text,
  user_agent text,
  user_id text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_auth_session_user ON auth_session (user_id);
CREATE TABLE IF NOT EXISTS auth_account (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  provider_id text NOT NULL,
  user_id text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at ${time},
  refresh_token_expires_at ${time},
  scope text,
  password text,
  created_at ${time} NOT NULL,
  updated_at ${time} NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_account_user ON auth_account (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_auth_account_provider ON auth_account (provider_id, account_id);
CREATE TABLE IF NOT EXISTS auth_verification (
  id text PRIMARY KEY,
  identifier text NOT NULL,
  value text NOT NULL,
  expires_at ${time} NOT NULL,
  created_at ${time} NOT NULL,
  updated_at ${time} NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_verification_identifier ON auth_verification (identifier);
CREATE TABLE IF NOT EXISTS auth_jwks (
  id text PRIMARY KEY,
  public_key text NOT NULL,
  private_key text NOT NULL,
  created_at ${time} NOT NULL,
  expires_at ${time},
  alg text,
  crv text
);
`;

export const AUTH_SQLITE_SQL = INIT_SQL("integer", "integer", "0");
export const AUTH_PG_SQL = INIT_SQL("timestamptz", "boolean", "false");

/** better-auth lowercases emails before it looks them up. */
const normalize = (email: string) => email.trim().toLowerCase();

/**
 * Both dialects share one implementation. The Postgres schema has the same property names,
 * and drizzle's builders are awaitable for both drivers, so the SQLite types stand in for both.
 */
export function createAuthStore(auth: AuthDb): AuthStore {
  const db = auth.db as BetterSQLite3Database;
  const { user, session, account } = auth.schema as unknown as typeof sqliteAuth;

  return {
    async get(userId) {
      const [row] = await db.select().from(user).where(eq(user.id, userId)).limit(1);
      return row ?? null;
    },
    async findByEmail(email) {
      const [row] = await db.select().from(user).where(eq(user.email, normalize(email))).limit(1);
      return row ?? null;
    },
    async save(person) {
      const now = new Date();
      const fields = {
        name: person.name ?? person.slug,
        email: normalize(person.email),
        image: person.avatarUrl,
        slug: person.slug,
        role: person.role,
        disabled: person.disabled,
        updatedAt: now,
      };
      const [before] = await db.select().from(user).where(eq(user.id, person.id)).limit(1);
      if (before && before.email !== fields.email) {
        // A Google link proves the old address, so it must not keep working for the new one.
        await db.delete(account).where(and(eq(account.userId, person.id), ne(account.providerId, "credential")));
        await db.update(user).set({ emailVerified: false }).where(eq(user.id, person.id));
      }
      await db
        .insert(user)
        .values({ id: person.id, cronhouseUserId: person.id, emailVerified: false, createdAt: now, ...fields })
        .onConflictDoUpdate({ target: user.id, set: fields });
    },
    async remove(userId) {
      await db.delete(session).where(eq(session.userId, userId));
      await db.delete(account).where(eq(account.userId, userId));
      await db.delete(user).where(eq(user.id, userId));
    },
    async setPassword(userId, hash) {
      const now = new Date();
      const mine = and(eq(account.userId, userId), eq(account.providerId, "credential"));
      const [existing] = await db.select().from(account).where(mine).limit(1);
      if (existing) {
        await db.update(account).set({ password: hash, updatedAt: now }).where(eq(account.id, existing.id));
        return;
      }
      await db.insert(account).values({
        id: newId(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: hash,
        createdAt: now,
        updatedAt: now,
      });
    },
    async sessionActive(sessionId, userId) {
      const [row] = await db.select().from(session).where(eq(session.id, sessionId)).limit(1);
      return Boolean(row && row.userId === userId && row.expiresAt.getTime() > Date.now());
    },
    async endSession(sessionId) {
      await db.delete(session).where(eq(session.id, sessionId));
    },
    async endSessions(userId) {
      await db.delete(session).where(eq(session.userId, userId));
    },
  };
}
