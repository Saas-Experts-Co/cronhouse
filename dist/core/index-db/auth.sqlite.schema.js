import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
const at = (name) => integer(name, { mode: "timestamp_ms" });
/** Property names match better-auth's field names. Tables are prefixed because "user" is reserved in Postgres. */
export const user = sqliteTable("auth_user", {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
    image: text("image"),
    createdAt: at("created_at").notNull(),
    updatedAt: at("updated_at").notNull(),
    cronhouseUserId: text("cronhouse_user_id").notNull().unique(),
    slug: text("slug").notNull().unique(),
    role: text("role").notNull(),
    disabled: integer("disabled", { mode: "boolean" }).notNull().default(false),
});
export const session = sqliteTable("auth_session", {
    id: text("id").primaryKey(),
    expiresAt: at("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: at("created_at").notNull(),
    updatedAt: at("updated_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
});
export const account = sqliteTable("auth_account", {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
        .notNull()
        .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: at("access_token_expires_at"),
    refreshTokenExpiresAt: at("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: at("created_at").notNull(),
    updatedAt: at("updated_at").notNull(),
});
export const verification = sqliteTable("auth_verification", {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: at("expires_at").notNull(),
    createdAt: at("created_at").notNull(),
    updatedAt: at("updated_at").notNull(),
});
/** The jwt plugin requires this table. It stays empty, because the home's cert key signs tokens. */
export const jwks = sqliteTable("auth_jwks", {
    id: text("id").primaryKey(),
    publicKey: text("public_key").notNull(),
    privateKey: text("private_key").notNull(),
    createdAt: at("created_at").notNull(),
    expiresAt: at("expires_at"),
    alg: text("alg"),
    crv: text("crv"),
});
