import { z } from "zod";
import {
  hexColorSchema,
  isoDateSchema,
  noticeRuleSchema,
  slugSchema,
  taskStatusSchema,
  uuidSchema,
} from "./shared.js";

export const channelStageSchema = z
  .object({
    id: z.string().min(1).max(80),
    label: z.string().min(1).max(80),
    mappedStatus: taskStatusSchema.nullable(),
    colorHex: hexColorSchema.nullable().optional(),
  })
  .strict();

export const channelNoticesSchema = z
  .object({
    proposalApproval: noticeRuleSchema,
    outcomeReport: noticeRuleSchema,
    runSucceeded: noticeRuleSchema,
    runFailed: noticeRuleSchema,
    needsIntervention: noticeRuleSchema,
  })
  .strict();

export const channelSchema = z
  .object({
    id: uuidSchema,
    slug: slugSchema,
    label: z.string().min(1).max(120),
    sortOrder: z.number().int(),
    colorHex: hexColorSchema,
    avatarUrl: z.string().nullable(),
    taskStages: z.array(channelStageSchema).max(30),
    notices: channelNoticesSchema,
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type Channel = z.infer<typeof channelSchema>;
export type ChannelStage = z.infer<typeof channelStageSchema>;
export type ChannelNotices = z.infer<typeof channelNoticesSchema>;
