import type { Result } from "@cronhouse/core";

export function printResult(result: Result<unknown>, asJson: boolean): void {
  if (!result.ok) {
    if (asJson) {
      process.stdout.write(`${JSON.stringify({ ok: false, error: result.error, code: result.code })}\n`);
    } else {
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

function formatRow(row: unknown): string {
  if (row && typeof row === "object") {
    const o = row as Record<string, unknown>;
    const id = o.id ?? o.slug ?? "";
    const title = o.title ?? o.name ?? o.label ?? o.slug ?? "";
    const status = o.status ? ` [${o.status}]` : "";
    return `${String(id)}  ${String(title)}${status}`;
  }
  return String(row);
}

export async function readStdinJson(): Promise<unknown | undefined> {
  if (process.stdin.isTTY) return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return undefined;
  return JSON.parse(text) as unknown;
}
