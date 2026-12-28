import { z } from "zod";
import { isoDateSchema, slugSchema, uuidSchema } from "./shared.js";

export const userRoleSchema = z.enum(["owner", "operator", "viewer"]);

export const userSchema = z
  .object({
    id: uuidSchema,
    slug: slugSchema,
    email: z.string().email(),
    name: z.string().nullable(),
    avatarUrl: z.string().nullable(),
    role: userRoleSchema,
    disabled: z.boolean(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

export type User = z.infer<typeof userSchema>;
