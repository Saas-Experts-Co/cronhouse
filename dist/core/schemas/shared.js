import { z } from "zod";
export const uuidSchema = z.string().uuid();
export const isoDateSchema = z.string().datetime();
export const slugSchema = z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,62}$/, "slug must match ^[a-z][a-z0-9_-]{0,62}$");
export const hexColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
export const noticeModeSchema = z.enum(["everyone", "no_one", "selected_users"]);
export const noticeRuleSchema = z
    .object({
    mode: noticeModeSchema,
    userIds: z.array(uuidSchema).max(200),
})
    .strict();
export const taskStatusSchema = z.enum(["todo", "in_progress", "needs_review", "done"]);
export const runtimeKindSchema = z.enum(["codex", "claude"]);
export const agentRuntimeSchema = z.enum(["codex", "claude", "both"]);
