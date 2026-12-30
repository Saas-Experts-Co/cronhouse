import { z } from "zod";
import { agentRuntimeSchema, isoDateSchema, slugSchema, uuidSchema } from "./shared.js";

export const agentStatusSchema = z.enum(["provisioning", "active", "error", "retired"]);

const nativeDefinitionSchema = z.object({ path: z.string(), name: slugSchema, generatedHash: z.string().optional() }).strict();

export const nativeAgentLaunchSchema = z.object({
  name: slugSchema,
  instructions: z.string().optional(),
  effort: z.string().optional(),
  summary: z.string().optional(),
  verbosity: z.string().optional(),
  features: z.record(z.string(), z.boolean()).optional(),
  skills: z.unknown().optional(),
}).strict();

export type NativeAgentLaunch = z.infer<typeof nativeAgentLaunchSchema>;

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
    nativeDefinitions: z.object({ codex: nativeDefinitionSchema.optional(), claude: nativeDefinitionSchema.optional() }).strict().optional(),
    status: agentStatusSchema,
    lastSyncError: z.string().nullable(),
    lastSyncedAt: isoDateSchema.nullable(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type Agent = z.infer<typeof agentSchema>;
