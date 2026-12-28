import { z } from "zod";
import { isoDateSchema, runtimeKindSchema, uuidSchema } from "./shared.js";

export const runStatusSchema = z.enum([
  "planning",
  "running",
  "paused",
  "needs_review",
  "failed",
  "completed",
  "cancelled",
]);

export const runSchema = z
  .object({
    id: uuidSchema,
    taskId: uuidSchema,
    status: runStatusSchema,
    runtime: runtimeKindSchema,
    connectionId: z.string().nullable(),
    model: z.string().nullable(),
    nativeSessionId: z.string().nullable(),
    currentStepId: uuidSchema.nullable(),
    startedAt: isoDateSchema,
    finishedAt: isoDateSchema.nullable(),
    lastHeartbeatAt: isoDateSchema,
    cancelRequestedAt: isoDateSchema.nullable(),
    pauseRequestedAt: isoDateSchema.nullable(),
    cancelReason: z.string().nullable(),
    failureKind: z.string().nullable(),
    failureText: z.string().nullable(),
    finalSummary: z.string().nullable(),
    priorFailedRunId: uuidSchema.nullable(),
    resumeFromStepId: uuidSchema.nullable(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type Run = z.infer<typeof runSchema>;
export type RunStatus = z.infer<typeof runStatusSchema>;
