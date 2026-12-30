export function printResult(result, asJson) {
    if (!result.ok) {
        if (asJson) {
            process.stdout.write(`${JSON.stringify({ ok: false, error: result.error, code: result.code })}\n`);
        }
        else {
            process.stderr.write(`${result.error}\n`);
        }
        process.exitCode = 1;
        return;
    }
    if (asJson) {
        process.stdout.write(`${JSON.stringify(result.data, null, 2)}\n`);
        return;
    }
    const data = result.data;
    if (Array.isArray(data)) {
        if (data.length === 0) {
            process.stdout.write("(none)\n");
            return;
        }
        for (const row of data) {
            process.stdout.write(`${formatRow(row)}\n`);
        }
        return;
    }
    process.stdout.write(`${formatRow(data)}\n`);
}
function formatRow(row) {
    if (row && typeof row === "object") {
        const o = row;
        const id = o.id ?? o.slug ?? "";
        const title = o.title ?? o.name ?? o.label ?? o.slug ?? "";
        const status = o.status ? ` [${o.status}]` : "";
        if (id !== "" || title !== "")
            return `${String(id)}  ${String(title)}${status}`.trimEnd();
        return Object.entries(o)
            .map(([k, v]) => `${k}: ${v !== null && typeof v === "object" ? JSON.stringify(v) : String(v)}`)
            .join("\n");
    }
    return String(row);
}
export async function readStdinText() {
    const chunks = [];
    for await (const chunk of process.stdin)
        chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
}
export async function readStdinJson() {
    if (process.stdin.isTTY)
        return undefined;
    const text = (await readStdinText()).trim();
    if (!text)
        return undefined;
    return JSON.parse(text);
}
