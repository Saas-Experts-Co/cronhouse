import { z } from "zod";
import { agentRuntimeSchema, isoDateSchema, slugSchema, uuidSchema } from "./shared.js";

export const agentStatusSchema = z.enum(["provisioning", "active", "error", "retired"]);

export const agentSchema = z
  .object({
    id: uuidSchema,
    slug: slugSchema,
    name: z.string().min(1).max(120),
    description: z.string().nullable(),
    avatarUrl: z.string().nullable(),
    instructions: z.string().nullable(),
    personality: z.string().nullable(),
    runtime: agentRuntimeSchema,
    model: z.string().max(200).nullable(),
    isGlobal: z.boolean(),
    projectSlugs: z.array(slugSchema),
    status: agentStatusSchema,
    lastSyncError: z.string().nullable(),
    lastSyncedAt: isoDateSchema.nullable(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type Agent = z.infer<typeof agentSchema>;
