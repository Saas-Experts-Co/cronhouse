import { z } from "zod";
import { runtimeKindSchema } from "./shared.js";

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
    email: z
      .object({
        from: z.string().min(1),
        apiKey: z.string().min(1),
      })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();

export type InstallationConfig = z.infer<typeof installationConfigSchema>;
