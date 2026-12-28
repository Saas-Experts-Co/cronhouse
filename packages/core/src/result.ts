export type Ok<T> = { ok: true; data: T };
export type Err = { ok: false; error: string; code: string };
export type Result<T> = Ok<T> | Err;

export function ok<T>(data: T): Ok<T> {
  return { ok: true, data };
}

export function err(code: string, error: string): Err {
  return { ok: false, error, code };
}

export function isErr<T>(value: Result<T>): value is Err {
  return value.ok === false;
}
