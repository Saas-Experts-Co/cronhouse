export const jsonArg = { type: "boolean", description: "Print JSON" };
export const homeArg = { type: "string", description: "Cronhouse home" };
export const yesArg = { type: "boolean", description: "Skip confirmations" };
export const fileArg = { type: "string", description: "JSON file or - for stdin" };
export function str(value) {
    if (typeof value === "string")
        return value;
    if (Array.isArray(value) && typeof value[0] === "string")
        return value[0];
    return undefined;
}
export function bool(value) {
    return value === true;
}
