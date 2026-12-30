import { err, ok } from "#cronhouse/core";
import { readStdinText } from "./print.js";
/** Reads one line without showing it. */
function promptHidden(label) {
    const input = process.stdin;
    process.stderr.write(label);
    return new Promise((resolve) => {
        let value = "";
        const finish = (result) => {
            input.off("data", onData);
            input.setRawMode(false);
            input.pause();
            process.stderr.write("\n");
            resolve(result);
        };
        const onData = (chunk) => {
            for (const char of chunk) {
                if (char === "\r" || char === "\n")
                    return finish(value);
                if (char === "\u0003")
                    return finish(null);
                if (char === "\u007f" || char === "\b")
                    value = value.slice(0, -1);
                else if (char >= " ")
                    value += char;
            }
        };
        input.setRawMode(true);
        input.setEncoding("utf8");
        input.resume();
        input.on("data", onData);
    });
}
/**
 * `--password value` uses the value, `--password` alone asks, and `--password-stdin` reads a pipe.
 * Returns undefined when neither flag is present and `required` is false.
 */
export async function readPassword(args, opts) {
    if (args["password-stdin"]) {
        const piped = (await readStdinText()).replace(/\r?\n$/, "");
        return piped ? ok(piped) : err("invalid_object", "No password on stdin");
    }
    if (typeof args.password === "string" && args.password)
        return ok(args.password);
    if (args.password === undefined && !opts.required)
        return ok(undefined);
    if (!process.stdin.isTTY)
        return err("invalid_object", "Pass --password or --password-stdin");
    const first = await promptHidden("Password: ");
    if (!first)
        return err("invalid_object", "No password entered");
    if (opts.confirm && (await promptHidden("Again: ")) !== first)
        return err("invalid_object", "Passwords do not match");
    return ok(first);
}
