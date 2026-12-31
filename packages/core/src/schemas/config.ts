import { z } from "zod";
import { runtimeKindSchema } from "./shared.js";

export const runExpireActionSchema = z.enum(["delete", "zip", "move"]);

export const runRetentionSchema = z
  .object({
    keepForDays: z.number().int().min(1).max(3650).nullable(),
    onExpire: runExpireActionSchema,
  })
  .strict();

export const installationConfigSchema = z
  .object({
    schemaVersion: z.literal(1),
    home: z.string().min(1),
    index: z.union([
      z
        .object({
          driver: z.literal("sqlite"),
          sqlitePath: z.string().min(1),
        })
        .strict(),
      z
        .object({
          driver: z.literal("postgres"),
          postgresUrl: z.string().min(1).optional(),
        })
        .strict(),
    ]),
    runtimes: z.array(runtimeKindSchema),
    defaultRuntime: runtimeKindSchema.nullable(),
    vault: z
      .object({
        bin: z.string().min(1),
        workspaceDir: z.string().min(1),
      })
      .strict(),
    proxy: z
      .object({
        host: z.string().min(1),
        port: z.number().int().min(0).max(65535),
      })
      .strict()
      .optional(),
    email: z
      .object({
        from: z.string().min(1),
        apiKey: z.string().min(1),
      })
      .strict()
      .nullable()
      .optional(),
    runs: runRetentionSchema.optional(),
  })
  .strict();

export type InstallationConfig = z.infer<typeof installationConfigSchema>;
export type RunExpireAction = z.infer<typeof runExpireActionSchema>;
export type RunRetention = z.infer<typeof runRetentionSchema>;

/** Used when config.json has no proxy section. */
export const DEFAULT_PROXY = { host: "127.0.0.1", port: 8743 };
