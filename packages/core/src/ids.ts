import { randomUUID } from "node:crypto";

export function newId(): string {
  return randomUUID();
}

export const SLUG_PATTERN = /^[a-z][a-z0-9_-]{0,62}$/;

export function isSlug(value: string): boolean {
  return SLUG_PATTERN.test(value);
}

export function slugify(input: string): string {
  const s = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 63);
  if (isSlug(s)) return s;
  return `x_${s.replace(/^[^a-z]+/, "").slice(0, 61) || "item"}`;
}
