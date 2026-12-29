import { z } from "zod";
import { isoDateSchema, slugSchema, uuidSchema } from "./shared.js";

export const notificationKindSchema = z.enum([
  "run_succeeded",
  "run_failed",
  "needs_intervention",
  "proposal_approval",
  "outcome_report",
]);

export const notificationSchema = z
  .object({
    id: uuidSchema,
    title: z.string().min(1).max(300),
    detail: z.string().nullable(),
    kind: notificationKindSchema,
    createdByLabel: z.string().min(1),
    assignedToUserSlug: slugSchema.nullable(),
    taskId: uuidSchema.nullable(),
    runId: uuidSchema.nullable(),
    proposalId: uuidSchema.nullable(),
    reportId: uuidSchema.nullable(),
    createdAt: isoDateSchema,
    emailedAt: isoDateSchema.nullable().optional(),
  })
  .strict();

export type Notification = z.infer<typeof notificationSchema>;
