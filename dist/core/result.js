export function ok(data) {
    return { ok: true, data };
}
export function err(code, error) {
    return { ok: false, error, code };
}
/** Drops keys whose value is undefined, so an omitted flag keeps the stored value. */
export function defined(patch) {
    return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
}
export function isErr(value) {
    return value.ok === false;
}
