export const jsonArg = { type: "boolean" as const, description: "Print JSON" };
export const homeArg = { type: "string" as const, description: "Cronhouse home" };
export const yesArg = { type: "boolean" as const, description: "Skip confirmations" };
export const fileArg = { type: "string" as const, description: "JSON file or - for stdin" };

/** Citty infers a wide union for argv. Commands read flags through this bag. */
export type CliArgs = Record<string, any>;

export function str(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return undefined;
}

export function bool(value: unknown): boolean {
  return value === true;
}
