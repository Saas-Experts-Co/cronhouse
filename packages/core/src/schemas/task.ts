import { z } from "zod";
import { isoDateSchema, slugSchema, taskStatusSchema, uuidSchema } from "./shared.js";

export const stepStatusSchema = z.enum([
  "pending",
  "in_progress",
  "proposals_pending",
  "done",
  "needs_review",
  "failed",
  "skipped",
]);

export const outcomeKindSchema = z.enum(["proposal", "report"]);
export const outcomeDestinationSchema = z.enum(["external_report", "next_step"]);
export const liveContextKeySchema = z.enum(["recent_reports", "proposals_recent"]);
export const stepContextModeSchema = z.enum(["inherit", "subtask_only", "custom"]);

export const stepContextSchema = z
  .object({
    mode: stepContextModeSchema,
    includeMainTask: z.boolean().optional(),
    includePreviousOutput: z.boolean().optional(),
    priorStepIds: z.array(uuidSchema).optional(),
    contextFiles: z.array(z.string()).optional(),
    liveContext: z.array(liveContextKeySchema).optional(),
    freshSession: z.boolean().optional(),
  })
  .strict();

export const attachmentSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(["url", "file", "image"]),
    urlOrPath: z.string().min(1),
    label: z.string().nullable(),
  })
  .strict();

export const subtaskSchema = z
  .object({
    id: uuidSchema,
    title: z.string().min(1).max(500),
    description: z.string().nullable(),
    status: z.enum(["todo", "done"]),
    stepSkillSlug: slugSchema.nullable(),
    stepContext: stepContextSchema.nullable(),
    outcomeKind: outcomeKindSchema,
    outcomeDestination: outcomeDestinationSchema,
    aiGenerated: z.boolean(),
    createdByRunId: uuidSchema.nullable(),
    materializedFromProposalId: uuidSchema.nullable().optional(),
    stepOrdinal: z.number().int().positive(),
    stepStatus: stepStatusSchema,
    stepStartedAt: isoDateSchema.nullable(),
    stepFinishedAt: isoDateSchema.nullable(),
    stepOutput: z.unknown().nullable(),
    percentComplete: z.number().int().min(0).max(100).nullable(),
  })
  .strict();

export const taskSchema = z
  .object({
    id: uuidSchema,
    title: z.string().min(1).max(500),
    description: z.string().nullable(),
    status: taskStatusSchema,
    channelSlug: slugSchema.nullable(),
    channelStageId: z.string().nullable(),
    tagSlugs: z.array(slugSchema),
    projectSlug: slugSchema,
    createdByUserSlug: slugSchema.nullable(),
    assignedToUserSlug: slugSchema.nullable(),
    assignedAgentSlug: slugSchema.nullable(),
    cronExpression: z.string().nullable(),
    timezone: z.string().min(1),
    recurringSchedulePaused: z.boolean(),
    dueDate: isoDateSchema.nullable(),
    priority: z.number().int(),
    model: z.string().max(200).nullable(),
    stepSkillSlug: slugSchema.nullable(),
    longRunning: z.boolean(),
    outcomeKind: outcomeKindSchema,
    outcomeDestination: outcomeDestinationSchema,
    contextFiles: z.array(z.string()).max(100),
    liveContext: z.array(liveContextKeySchema).max(2),
    attachments: z.array(attachmentSchema).max(20),
    subtasks: z.array(subtaskSchema).max(100),
    aiGenerated: z.boolean(),
    isDeleted: z.boolean(),
    movedNextRunAt: isoDateSchema.nullable().optional(),
    movedOriginalAt: isoDateSchema.nullable().optional(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type Task = z.infer<typeof taskSchema>;
export type Subtask = z.infer<typeof subtaskSchema>;
export type StepContext = z.infer<typeof stepContextSchema>;
