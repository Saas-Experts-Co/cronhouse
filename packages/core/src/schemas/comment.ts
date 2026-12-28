import { z } from "zod";
import { isoDateSchema, slugSchema, uuidSchema } from "./shared.js";

export const commentSchema = z
  .object({
    id: uuidSchema,
    authorSlug: slugSchema.nullable(),
    body: z.string().min(1).max(8000),
    createdAt: isoDateSchema,
  })
  .strict();

export type Comment = z.infer<typeof commentSchema>;
