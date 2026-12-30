import { appendFileSync, readFileSync } from "node:fs";
import type { Actor } from "../context.js";
import { openHome } from "../home/init.js";
import { dispatchWorkerTool, workerTools } from "./tools.js";

const envFile = process.argv[2];
if (envFile) {
  try {
    const extra = JSON.parse(readFileSync(envFile, "utf8")) as Record<string, string>;
    for (const [k, v] of Object.entries(extra)) {
      if (typeof v === "string") process.env[k] = v;
    }
  } catch {
    /* env file optional */
  }
}

type Rpc = {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: unknown;
};

type Framing = "lsp" | "ndjson";

function logRpc(line: string): void {
  try {
    appendFileSync("mcp-rpc.log", `${new Date().toISOString()} ${line}\n`);
  } catch {
    /* ignore */
  }
}

let framing: Framing = "ndjson";

function writeMessage(msg: unknown): void {
  const json = JSON.stringify(msg);
  if (framing === "ndjson") {
    process.stdout.write(`${json}\n`);
    return;
  }
  const body = Buffer.from(json, "utf8");
  const frame = Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "utf8"), body]);
  process.stdout.write(frame);
}

function ok(id: number | string | null | undefined, result: unknown): void {
  if (id === undefined || id === null) return;
  writeMessage({ jsonrpc: "2.0", id, result });
}

function fail(id: number | string | null | undefined, message: string): void {
  if (id === undefined || id === null) return;
  writeMessage({ jsonrpc: "2.0", id, error: { code: -32000, message } });
}

async function handle(msg: Rpc): Promise<void> {
  const method = msg.method ?? "";
  logRpc(`in ${method || "response?"} id=${String(msg.id)} framing=${framing}`);
  if (method === "initialize") {
    const requested = (msg.params as { protocolVersion?: string } | undefined)?.protocolVersion;
    const protocolVersion =
      requested === "2026-07-28" || requested === "2025-06-18" || requested === "2025-03-26" || requested === "2024-11-05"
        ? requested
        : "2025-06-18";
    ok(msg.id, {
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "cronhouse", version: "0.1.0" },
    });
    return;
  }
  if (method === "discover" || method === "server/discover") {
    ok(msg.id, { supported_versions: ["2025-06-18", "2025-03-26", "2024-11-05"] });
    return;
  }
  if (method === "notifications/initialized" || method === "initialized") return;
  if (method === "tools/list") {
    ok(msg.id, { tools: workerTools() });
    return;
  }
  if (method === "ping") {
    ok(msg.id, {});
    return;
  }
  if (method !== "tools/call") {
    fail(msg.id, `Unknown method: ${method}`);
    return;
  }
  const params = (msg.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
  const home = process.env.CRONHOUSE_HOME;
  if (!home) {
    ok(msg.id, {
      content: [{ type: "text", text: "CRONHOUSE_HOME is not set" }],
      isError: true,
    });
    return;
  }
  const actor = process.env.CRONHOUSE_ACTOR ? (JSON.parse(process.env.CRONHOUSE_ACTOR) as Actor) : undefined;
  const opened = await openHome(home, actor);
  if (!opened.ok) {
    ok(msg.id, {
      content: [{ type: "text", text: opened.error }],
      isError: true,
    });
    return;
  }
  try {
    const result = await dispatchWorkerTool(opened.data, params.name ?? "", params.arguments ?? {});
    ok(msg.id, {
      content: [{ type: "text", text: JSON.stringify(result) }],
      isError: result.ok === false,
    });
  } catch (e) {
    ok(msg.id, {
      content: [{ type: "text", text: String(e) }],
      isError: true,
    });
  } finally {
    await opened.data.close();
  }
}

function takeMessages(input: Buffer): { rest: Buffer; items: Array<{ body: Buffer; framing: Framing }> } {
  const items: Array<{ body: Buffer; framing: Framing }> = [];
  let rest = input;
  while (true) {
    const headerCrlf = rest.indexOf("\r\n\r\n");
    const headerLf = rest.indexOf("\n\n");
    const headerEnd = headerCrlf >= 0 ? headerCrlf : headerLf;
    const headerSep = headerCrlf >= 0 ? 4 : 2;
    if (headerEnd >= 0 && rest.subarray(0, Math.max(headerEnd, 0)).toString("utf8").includes("Content-Length:")) {
      const header = rest.subarray(0, headerEnd).toString("utf8");
      const match = header.match(/Content-Length:\s*(\d+)/i);
      if (!match) break;
      const size = Number(match[1]);
      const start = headerEnd + headerSep;
      if (rest.length < start + size) break;
      items.push({ body: rest.subarray(start, start + size), framing: "lsp" });
      rest = rest.subarray(start + size);
      continue;
    }
    const ndjsonEnd = rest.indexOf("\n");
    if (ndjsonEnd < 0) break;
    const line = rest.subarray(0, ndjsonEnd);
    rest = rest.subarray(ndjsonEnd + 1);
    const trimmed = line.toString("utf8").trim();
    if (!trimmed || trimmed.startsWith("Content-Length:")) continue;
    items.push({ body: Buffer.from(trimmed, "utf8"), framing: "ndjson" });
  }
  return { rest, items };
}

let buffer: Buffer = Buffer.alloc(0);
let chain = Promise.resolve();

function onChunk(chunk: Buffer): void {
  buffer = Buffer.concat([buffer, chunk]);
  logRpc(`chunk ${chunk.length}b`);
  const taken = takeMessages(buffer);
  buffer = taken.rest;
  for (const item of taken.items) {
    chain = chain.then(async () => {
      framing = item.framing;
      try {
        await handle(JSON.parse(item.body.toString("utf8")) as Rpc);
      } catch (e) {
        logRpc(`parse ${String(e)}`);
      }
    });
  }
}

process.stdin.on("data", (chunk: Buffer | string) => {
  onChunk(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
});
process.stdin.on("end", () => {
  logRpc("stdin end");
});
process.stdin.resume();
logRpc("listening");
