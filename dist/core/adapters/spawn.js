import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseSessionId } from "./types.js";
import { resolveBin } from "./resolve-bin.js";
import { resultBlockSchema, taskCompletionProblem } from "../schemas/result-block.js";
export function spawnAdapter(spec, opts) {
    const env = { ...process.env, ...opts.env };
    const resolved = resolveBin(spec.bin);
    return spawn(resolved.command, [...resolved.prefixArgs, ...spec.argv(opts)], {
        cwd: opts.cwd,
        env,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
    });
}
export function extractBalancedObject(text, start) {
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < text.length; i++) {
        const c = text[i];
        if (inString) {
            if (escape) {
                escape = false;
                continue;
            }
            if (c === "\\") {
                escape = true;
                continue;
            }
            if (c === '"')
                inString = false;
            continue;
        }
        if (c === '"') {
            inString = true;
            continue;
        }
        if (c === "{")
            depth += 1;
        else if (c === "}") {
            depth -= 1;
            if (depth === 0)
                return text.slice(start, i + 1);
        }
    }
    return text.slice(start);
}
export function extractAdapterError(text) {
    if (!text)
        return null;
    const fatal = text.match(/Fatal error:\s*(.+)/);
    if (fatal?.[1])
        return fatal[1].trim();
    const lines = text.split(/\r?\n/).reverse();
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("{"))
            continue;
        try {
            const event = JSON.parse(trimmed);
            if (event.type === "error" && typeof event.message === "string")
                return event.message;
            if (event.type === "turn.failed" && event.error && typeof event.error === "object") {
                const msg = event.error.message;
                if (typeof msg === "string" && msg.trim())
                    return msg;
            }
            if (event.item && typeof event.item === "object") {
                const item = event.item;
                if (item.type === "error" && typeof item.message === "string")
                    return item.message;
            }
        }
        catch {
            /* next */
        }
    }
    return null;
}
export function isRetryableAdapterError(message) {
    return /429|too many requests|exceeded retry limit|rate limit/i.test(message);
}
function listedReports(raw) {
    if (!Array.isArray(raw))
        return [];
    return raw.flatMap((item) => {
        if (typeof item?.path !== "string" || !item.path.trim())
            return [];
        const file = item.path.replaceAll("\\", "/");
        const filename = typeof item.filename === "string" && item.filename.trim() ? item.filename : path.posix.basename(file);
        return [{ path: file, filename }];
    });
}
export function coerceResultBlock(raw) {
    if (!raw || typeof raw !== "object")
        return null;
    const rec = raw;
    if (rec.cronhouse_result !== 1)
        return null;
    const status = rec.status === "running" || rec.status === "continue" || rec.status === "success" || rec.status === "failure"
        ? rec.status
        : rec.status === "complete" || rec.status === "completed"
            ? "success"
            : typeof rec.error === "string" && rec.error.trim()
                ? "failure"
                : rec.completion && !taskCompletionProblem(rec.completion)
                    ? "success"
                    : rec.outcome && typeof rec.outcome === "object" && rec.outcome.kind === "proposal"
                        ? "success"
                        : "continue";
    const rawOutcome = rec.outcome && typeof rec.outcome === "object" ? rec.outcome : null;
    const outcomeMessage = typeof rawOutcome?.message === "string" ? rawOutcome.message.trim() : "";
    const message = typeof rec.message === "string" && rec.message.trim()
        ? rec.message
        : typeof rec.summary === "string" && rec.summary.trim()
            ? rec.summary
            : outcomeMessage || "Task completed.";
    const reportPath = typeof rec.report === "string" ? rec.report.replaceAll("\\", "/") : null;
    const outcomePath = (typeof rawOutcome?.report === "string" && rawOutcome.report.replaceAll("\\", "/")) || reportPath;
    const outcome = rawOutcome || status === "success"
        ? {
            kind: rawOutcome?.kind === "proposal" ? "proposal" : "report",
            reports: outcomePath
                ? [{ path: outcomePath, filename: outcomePath.split("/").pop() ?? outcomePath }]
                : listedReports(rawOutcome?.reports),
        }
        : null;
    const parsed = resultBlockSchema.safeParse({
        cronhouse_result: 1,
        status,
        message,
        next_action: typeof rec.next_action === "string" ? rec.next_action : null,
        error: typeof rec.error === "string" ? rec.error : null,
        outcome,
        completion: rec.completion ?? null,
    });
    if (parsed.success)
        return parsed.data;
    const withoutCompletion = resultBlockSchema.safeParse({
        cronhouse_result: 1,
        status,
        message,
        next_action: typeof rec.next_action === "string" ? rec.next_action : null,
        error: typeof rec.error === "string" ? rec.error : null,
        outcome,
        completion: null,
    });
    return withoutCompletion.success ? withoutCompletion.data : null;
}
export function extractResultBlock(text) {
    if (!text)
        return null;
    const candidates = [];
    const fence = /```(?:json)?\s*([\s\S]*?)```/g;
    for (let m = fence.exec(text); m; m = fence.exec(text))
        candidates.push(m[1].trim());
    const key = '"cronhouse_result"';
    const idx = text.lastIndexOf(key);
    if (idx >= 0) {
        for (let start = text.lastIndexOf("{", idx); start >= 0;) {
            candidates.push(extractBalancedObject(text, start));
            if (start === 0)
                break;
            start = text.lastIndexOf("{", start - 1);
        }
    }
    for (const raw of [...candidates].reverse()) {
        try {
            const parsed = coerceResultBlock(JSON.parse(raw));
            if (parsed)
                return parsed;
        }
        catch {
            /* next candidate */
        }
    }
    return null;
}
/** Claude ends a turn with a result event. It has no option to write the last message to a file, as Codex does. */
function finalTextFromEvent(event) {
    const rec = event;
    return rec?.type === "result" && typeof rec.result === "string" ? rec.result : "";
}
export function textFromEvent(event) {
    if (typeof event === "string")
        return event;
    if (!event || typeof event !== "object")
        return "";
    const rec = event;
    const final = finalTextFromEvent(event);
    if (final)
        return final;
    // Claude wraps each assistant message in a message field.
    const inner = rec.item ?? (rec.type === "assistant" ? rec.message : null);
    const item = inner && typeof inner === "object" ? inner : rec;
    if (typeof item.text === "string")
        return item.text;
    if (typeof rec.text === "string")
        return rec.text;
    if (typeof rec.message === "string")
        return rec.message;
    const content = item.content ?? rec.content;
    if (typeof content === "string")
        return content;
    if (Array.isArray(content)) {
        return content
            .map((part) => {
            if (typeof part === "string")
                return part;
            if (part && typeof part === "object" && "text" in part && typeof part.text === "string") {
                return part.text;
            }
            return "";
        })
            .filter(Boolean)
            .join("\n");
    }
    return "";
}
export async function runAdapterTurn(spec, opts, logsDir, onEvent) {
    await mkdir(logsDir, { recursive: true });
    const resolved = resolveBin(spec.bin);
    const child = spawnAdapter(spec, opts);
    const pidFile = path.join(logsDir, "adapter.pid");
    if (child.pid)
        await writeFile(pidFile, `${child.pid}\n`, "utf8");
    const stdoutLog = createWriteStream(path.join(logsDir, "stdout.log"), { flags: "a" });
    const stderrLog = createWriteStream(path.join(logsDir, "stderr.log"), { flags: "a" });
    const loggedArgs = spec.argv(opts).map((arg) => arg.startsWith("developer_instructions=") ? "developer_instructions=[redacted]" : arg);
    stderrLog.write(`spawn ${resolved.command} ${JSON.stringify([...resolved.prefixArgs, ...loggedArgs])}\n`);
    let stdout = "";
    let stderr = "";
    let sessionId = null;
    let result = null;
    let agentText = "";
    let finalText = "";
    let buffer = "";
    const consider = (text) => {
        if (!text)
            return;
        agentText += `${text}\n`;
        const parsed = extractResultBlock(text);
        if (parsed)
            result = parsed;
    };
    child.stdout?.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        stdout += text;
        stdoutLog.write(text);
        buffer += text;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed)
                continue;
            try {
                const event = JSON.parse(trimmed);
                const sid = parseSessionId(event);
                if (sid)
                    sessionId = sid;
                const parsed = resultBlockSchema.safeParse(event);
                if (parsed.success)
                    result = parsed.data;
                consider(textFromEvent(event));
                finalText = finalTextFromEvent(event) || finalText;
                onEvent?.(event);
            }
            catch {
                consider(trimmed);
            }
        }
    });
    child.stderr?.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        stderr += text;
        stderrLog.write(text);
    });
    child.stdin?.write(opts.prompt);
    child.stdin?.end();
    const exitCode = await new Promise((resolve) => {
        child.on("error", (e) => {
            const msg = `spawn error: ${e instanceof Error ? e.stack ?? e.message : String(e)}\n`;
            stderr += msg;
            stderrLog.write(msg);
            resolve(127);
        });
        child.on("close", (code) => resolve(code));
    });
    stdoutLog.end();
    stderrLog.end();
    await rm(pidFile, { force: true });
    let lastMessage = "";
    if (opts.lastMessagePath) {
        try {
            lastMessage = await readFile(opts.lastMessagePath, "utf8");
        }
        catch {
            lastMessage = "";
        }
    }
    if (!lastMessage)
        lastMessage = finalText;
    if (!result)
        result = extractResultBlock(lastMessage);
    if (!result)
        result = extractResultBlock(agentText);
    if (!result)
        result = extractResultBlock(stdout);
    return { exitCode, sessionId, result, stdout, stderr, lastMessage };
}
export function killPidTree(pid) {
    if (!Number.isFinite(pid) || pid <= 0)
        return;
    if (process.platform === "win32") {
        spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
        return;
    }
    try {
        process.kill(-pid, "SIGTERM");
    }
    catch {
        try {
            process.kill(pid, "SIGTERM");
        }
        catch {
            /* already gone */
        }
    }
}
export function killTree(child) {
    if (!child.pid)
        return;
    killPidTree(child.pid);
}
