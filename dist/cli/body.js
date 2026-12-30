import { readFile } from "node:fs/promises";
import { readStdinJson } from "./print.js";
export async function loadBody(file) {
    if (file === "-")
        return (await readStdinJson());
    if (typeof file === "string" && file) {
        const text = await readFile(file, "utf8");
        return JSON.parse(text);
    }
    if (!process.stdin.isTTY)
        return (await readStdinJson());
    return undefined;
}
