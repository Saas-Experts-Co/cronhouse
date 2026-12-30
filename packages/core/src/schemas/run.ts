import { z } from "zod";
import { isoDateSchema, runtimeKindSchema, slugSchema, uuidSchema } from "./shared.js";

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
    nativeAgent: z.object({ name: slugSchema }).strict().optional(),
    currentStepId: uuidSchema.nullable(),
    startedAt: isoDateSchema,
    finishedAt: isoDateSchema.nullable(),
    lastHeartbeatAt: isoDateSchema,
    cancelRequestedAt: isoDateSchema.nullable(),
    pauseRequestedAt: isoDateSchema.nullable(),
    cancelReason: z.string().nullable(),
    failureKind: z.string().nullable(),
    failureText: z.string().nullable(),
    failureAnalysis: z
      .object({
        status: z.enum(["queued", "in_progress", "completed", "failed"]),
        startedAt: isoDateSchema.nullable(),
        finishedAt: isoDateSchema.nullable(),
        classification: z.string().nullable(),
        summaryTitle: z.string().nullable(),
        error: z.string().nullable(),
        reportPath: z.string().nullable(),
      })
      .strict()
      .nullable()
      .optional(),
    resumeRequestedAt: isoDateSchema.nullable().optional(),
    finalSummary: z.string().nullable(),
    priorFailedRunId: uuidSchema.nullable(),
    resumeFromStepId: uuidSchema.nullable(),
    analyzePrior: z.boolean().optional(),
    interruptedResumes: z.record(z.string(), z.number().int()).optional(),
    stalled: z.boolean().optional(),
    waitingCheckIn: z.boolean().optional(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type Run = z.infer<typeof runSchema>;
export type RunStatus = z.infer<typeof runStatusSchema>;
