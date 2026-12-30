import { z } from "zod";
import { slugSchema } from "./shared.js";

export const projectRoleSchema = z.enum(["member", "admin"]);

export const projectGrantSchema = z.object({ slug: slugSchema, role: projectRoleSchema }).strict();

export const projectAccessSchema = z
  .object({
    users: z
      .array(projectGrantSchema)
      .refine((rows) => new Set(rows.map((r) => r.slug)).size === rows.length, "Each user may have one grant"),
  })
  .strict();

export type ProjectRole = z.infer<typeof projectRoleSchema>;
export type ProjectGrant = z.infer<typeof projectGrantSchema>;
export type ProjectAccess = z.infer<typeof projectAccessSchema>;
