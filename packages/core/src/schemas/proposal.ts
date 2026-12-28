import { z } from "zod";
import { isoDateSchema, slugSchema, uuidSchema } from "./shared.js";

export const proposalKindSchema = z.enum([
  "markdown",
  "json",
  "subtask_list",
  "url_set",
  "other",
  "choice_set",
  "html_form",
]);

export const proposalStatusSchema = z.enum([
  "open",
  "approved",
  "rejected",
  "edited_then_approved",
  "redo_requested",
]);

export const proposalSchema = z
  .object({
    id: uuidSchema,
    taskId: uuidSchema,
    runId: uuidSchema,
    stepId: uuidSchema,
    kind: proposalKindSchema,
    requestKey: z.string().min(1).max(200),
    prompt: z.string().min(1),
    payload: z.record(z.string(), z.unknown()),
    proposedEffects: z.unknown().nullable(),
    status: proposalStatusSchema,
    resolutionPayload: z.unknown().nullable(),
    redoInstructions: z.string().nullable(),
    resolvedByUserSlug: slugSchema.nullable(),
    resolvedAt: isoDateSchema.nullable(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type Proposal = z.infer<typeof proposalSchema>;
