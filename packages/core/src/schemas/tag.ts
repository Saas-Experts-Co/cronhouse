import { z } from "zod";
import { isoDateSchema, slugSchema, uuidSchema } from "./shared.js";

export const tagSchema = z
  .object({
    id: uuidSchema,
    slug: slugSchema,
    label: z.string().min(1).max(80),
    sortOrder: z.number().int(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type Tag = z.infer<typeof tagSchema>;
