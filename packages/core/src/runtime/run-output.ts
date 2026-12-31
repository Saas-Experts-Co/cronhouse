import { readFile } from "node:fs/promises";
import path from "node:path";

type OutputRecord = { stream: "stdout"; at: string; text: string } | { stream: "stdout"; at: string; base64: string };
type OutputBoundary = { stream: "stdout-start" | "stdout-end"; at: string };

export function stdoutRecord(chunk: Buffer, at: string): OutputRecord {
  const text = chunk.toString("utf8");
  return Buffer.from(text, "utf8").equals(chunk)
    ? { stream: "stdout", at, text }
    : { stream: "stdout", at, base64: chunk.toString("base64") };
}

function isOutput(value: unknown): value is OutputRecord {
  if (!value || typeof value !== "object" || !("stream" in value) || value.stream !== "stdout") return false;
  return ("text" in value && typeof value.text === "string") || ("base64" in value && typeof value.base64 === "string");
}

function isBoundary(value: unknown): value is OutputBoundary {
  return Boolean(value && typeof value === "object" && "stream" in value
    && (value.stream === "stdout-start" || value.stream === "stdout-end"));
}

function bytes(record: OutputRecord): Buffer {
  return "base64" in record ? Buffer.from(record.base64, "base64") : Buffer.from(record.text, "utf8");
}

async function readRecords(root: string): Promise<unknown[]> {
  const raw = await readFile(path.join(root, "events.jsonl"), "utf8").catch(() => "");
  // Ignore an in-progress write until its terminating newline is visible.
  return raw.split(/\r?\n/).slice(0, -1).filter(Boolean).map((line) => {
    try { return JSON.parse(line) as unknown; } catch { return line; }
  });
}

/** Returns the original bytes, including old stdout from runs continued after an upgrade. */
export async function readRunStdout(root: string): Promise<Buffer> {
  const [legacy, records] = await Promise.all([
    readFile(path.join(root, "logs", "stdout.log")).catch(() => Buffer.alloc(0)),
    readRecords(root),
  ]);
  return Buffer.concat([legacy, ...records.filter(isOutput).map(bytes)]);
}

/** Keep the same event shape and cursor semantics for legacy and newly recorded runs. */
export async function readRunEvents(root: string): Promise<unknown[]> {
  const events: unknown[] = [];
  let pending: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  for (const record of await readRecords(root)) {
    if (isBoundary(record)) {
      pending = Buffer.alloc(0);
    } else if (isOutput(record)) {
      const chunk = Buffer.concat([pending, bytes(record)]);
      let start = 0;
      for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, start)) {
        const line = chunk.toString("utf8", start, end).trim();
        start = end + 1;
        if (!line) continue;
        try { events.push({ at: record.at, event: JSON.parse(line) }); } catch { /* non-JSON remains in stdout */ }
      }
      pending = chunk.subarray(start);
    } else {
      events.push(record);
    }
  }
  return events;
}
