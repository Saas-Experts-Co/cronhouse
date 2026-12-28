import { z } from "zod";
import { isoDateSchema, runtimeKindSchema, slugSchema, uuidSchema } from "./shared.js";

export const skillSchema = z
  .object({
    id: uuidSchema,
    slug: slugSchema,
    name: z.string().min(1).max(120),
    description: z.string().nullable(),
    version: z.string().min(1).max(40),
    runtimes: z.array(runtimeKindSchema).min(1),
    channelSlug: slugSchema.nullable(),
    category: z.string().nullable(),
    enabled: z.boolean(),
    agentSlug: slugSchema.nullable(),
    config: z.record(z.string(), z.unknown()),
    schedule: z.record(z.string(), z.unknown()),
    install: z
      .object({
        source: z.enum(["local", "url"]),
        url: z.string().nullable(),
        installedAt: isoDateSchema,
      })
      .strict(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type Skill = z.infer<typeof skillSchema>;
