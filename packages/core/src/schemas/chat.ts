import { z } from "zod";
import { isoDateSchema, runtimeKindSchema, slugSchema, uuidSchema } from "./shared.js";

export const chatModeSchema = z.enum(["agent", "plan"]);

export const chatSessionSchema = z
  .object({
    id: uuidSchema,
    title: z.string().nullable(),
    mode: chatModeSchema,
    userSlug: slugSchema.nullable(),
    agentSlug: slugSchema.nullable(),
    runtime: runtimeKindSchema.nullable(),
    model: z.string().nullable(),
    nativeSessionId: z.string().nullable(),
    nativeAgent: z.object({ name: slugSchema }).strict().optional(),
    preparedWorkspace: z.boolean().optional(),
    scope: z
      .object({
        taskId: uuidSchema.nullable(),
        runId: uuidSchema.nullable(),
        proposalId: uuidSchema.nullable(),
        agentSlug: slugSchema.nullable(),
        skillSlug: slugSchema.nullable(),
      })
      .strict(),
    pendingAgentProposal: z.unknown().nullable().optional(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type ChatSession = z.infer<typeof chatSessionSchema>;
