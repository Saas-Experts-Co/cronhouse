import { z } from "zod";
import { isoDateSchema, slugSchema, uuidSchema } from "./shared.js";

export const projectSchema = z
  .object({
    id: uuidSchema,
    name: z.string().min(1).max(200),
    slug: slugSchema,
    website: z.string().nullable(),
    websiteRepositoryUrl: z.string().nullable(),
    description: z.string().nullable(),
    instructionsMarkdown: z.string().nullable(),
    sitemapUrl: z.string().nullable(),
    sortOrder: z.number().int(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type Project = z.infer<typeof projectSchema>;
