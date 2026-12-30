export type Ok<T> = { ok: true; data: T };
export type Err = { ok: false; error: string; code: string };
export type Result<T> = Ok<T> | Err;

export function ok<T>(data: T): Ok<T> {
  return { ok: true, data };
}

export function err(code: string, error: string): Err {
  return { ok: false, error, code };
}

/** Drops keys whose value is undefined, so an omitted flag keeps the stored value. */
export function defined<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export function isErr<T>(value: Result<T>): value is Err {
  return value.ok === false;
}
