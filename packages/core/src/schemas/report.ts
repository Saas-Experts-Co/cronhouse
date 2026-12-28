import { z } from "zod";
import { isoDateSchema, slugSchema, uuidSchema } from "./shared.js";

export const reportTypeSchema = z.enum(["task_outcome", "run_failure"]);

export const reportSchema = z
  .object({
    id: uuidSchema,
    taskId: uuidSchema,
    runId: uuidSchema,
    title: z.string().min(1).max(500),
    summary: z.string().nullable(),
    reportType: reportTypeSchema,
    channelSlug: slugSchema.nullable(),
    files: z.array(
      z
        .object({
          path: z.string().min(1),
          filename: z.string().min(1),
        })
        .strict(),
    ),
    archived: z.boolean(),
    failureKind: z.string().nullable().optional(),
    failureText: z.string().nullable().optional(),
    runAt: isoDateSchema,
    createdAt: isoDateSchema,
  })
  .strict();

export type Report = z.infer<typeof reportSchema>;
