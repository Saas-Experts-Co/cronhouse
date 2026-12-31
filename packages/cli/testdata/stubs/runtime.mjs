#!/usr/bin/env node
// Stands in for Codex and Claude. A task description or chat message names a script with `@@fake:<name>`,
// and FAKE_DIR/scripts/<name>.json says what each turn does. Every call is recorded in FAKE_DIR/calls.jsonl.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

const dir = process.env.FAKE_DIR;
const argv = process.argv.slice(2);
const record = (entry) => appendFileSync(path.join(dir, "calls.jsonl"), `${JSON.stringify({ argv, cwd: process.cwd(), ...entry })}\n`);

if (argv[0] === "--version") {
  console.log("fake-runtime 1.0.0");
  process.exit(0);
}
if (argv[0] === "login") {
  record({ kind: "login" });
  process.exit(0);
}

let prompt = "";
for await (const chunk of process.stdin) prompt += chunk;

const kind = prompt.startsWith("Reply with only a JSON object for your assessment")
  ? "review"
  : prompt.startsWith("You are analyzing a failed Cronhouse run.")
    ? "analysis"
    : prompt.includes("Reference time (UTC):")
      ? "suggest"
      : "turn";

const stateFile = path.join(process.cwd(), "..", "fake-state.json");
const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const state = read(stateFile) ?? { name: null, turns: 0, reviews: 0 };
if (kind === "turn") {
  const named = [...prompt.matchAll(/@@fake:([a-z0-9-]+)/g)].at(-1)?.[1];
  if (named && named !== state.name) Object.assign(state, { name: named, turns: 0, reviews: 0 });
}
const script = (state.name && read(path.join(dir, "scripts", `${state.name}.json`))) || {};
const pick = (list, n) => (list?.length ? list[Math.min(n, list.length - 1)] : null);

const done = {
  cronhouse_result: 1,
  status: "success",
  message: "Finished the work.",
  next_action: null,
  error: null,
  outcome: { kind: "report", reports: [] },
  completion: { requirements: [{ requirement: "The task", status: "complete", evidence: "Done" }], remaining_work: [] },
};
const approved = {
  verdict: "complete",
  reason: "Everything is there.",
  next_action: null,
  requirements: [{ requirement: "The task", verdict: "satisfied", evidence: "The report" }],
};
let step;
if (kind === "review") step = { say: pick(script.reviews, state.reviews++) ?? approved };
else if (kind === "analysis") step = script.analysis ?? { say: "The run stopped because the stand-in runtime was told to fail this task." };
else if (kind === "suggest") step = script.suggest ?? { say: "no draft" };
else step = pick(script.turns, state.turns++) ?? { say: done };
// "needs" lists files the agent must have been given. Without them it fails, as a real agent is told to.
const missing = kind === "turn" ? (script.needs ?? []).filter((name) => !existsSync(name)) : [];
if (missing.length) {
  step = { say: { ...done, status: "failure", message: null, error: `Missing file: ${missing.join(", ")}`, outcome: null, completion: null } };
}
mkdirSync(path.dirname(stateFile), { recursive: true });
writeFileSync(stateFile, JSON.stringify(state));
record({ kind, script: state.name, prompt: prompt.slice(0, 20_000) });

// The two CLIs report their session and their answer in different shapes.
const claude = argv.includes("stream-json");
const session = `fake-${state.name ?? "default"}`;
console.log(JSON.stringify(claude ? { type: "system", subtype: "init", session_id: session } : { type: "thread.started", thread_id: session }));

/** "$LAST.id" reads the previous tool's result, for ids that exist only during the run. */
let last = null;
const fill = (value) => {
  if (typeof value === "string" && value.startsWith("$LAST.")) {
    return value.slice(6).split(".").reduce((at, key) => at?.[key], last);
  }
  if (Array.isArray(value)) return value.map(fill);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v)]));
  return value;
};

if (step.tools || step.rpc) {
  const server = read(path.join(process.cwd(), ".mcp.json")).mcpServers[step.server ?? "cronhouse"];
  const child = spawn(server.command, server.args, { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const waiting = new Map();
  if (step.lsp) {
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      for (let m = /^Content-Length: (\d+)\r\n\r\n/.exec(buffer); m; m = /^Content-Length: (\d+)\r\n\r\n/.exec(buffer)) {
        const size = Number(m[1]);
        if (buffer.length < m[0].length + size) break;
        const reply = JSON.parse(buffer.slice(m[0].length, m[0].length + size));
        buffer = buffer.slice(m[0].length + size);
        waiting.get(reply.id)?.(reply);
      }
    });
  } else {
    createInterface({ input: child.stdout }).on("line", (line) => {
      const reply = JSON.parse(line);
      waiting.get(reply.id)?.(reply);
    });
  }
  let id = 0;
  const write = (message) => {
    const text = JSON.stringify(message);
    child.stdin.write(step.lsp ? `Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}` : `${text}\n`);
  };
  const ask = (method, params) =>
    new Promise((resolve) => {
      id += 1;
      waiting.set(id, resolve);
      write({ jsonrpc: "2.0", id, method, params });
    });
  await ask("initialize", { protocolVersion: "2025-06-18" });
  write({ jsonrpc: "2.0", method: "notifications/initialized" });
  if (step.garbage) child.stdin.write("not json\n");
  for (const call of step.rpc ?? []) record({ kind: "rpc", method: call, reply: await ask(call, {}) });
  for (const call of step.tools ?? []) {
    const reply = await ask("tools/call", { name: call.name, arguments: fill(call.args ?? {}) });
    const text = reply.result?.content?.[0]?.text ?? "null";
    let result = text;
    try {
      result = JSON.parse(text);
    } catch {
      /* plain text error */
    }
    if (result?.ok) last = result.data;
    record({ kind: "tool", name: call.name, result });
  }
  child.stdin.end();
  await new Promise((resolve) => child.on("close", resolve));
}
for (const [name, body] of Object.entries(step.files ?? {})) {
  const file = path.join(process.cwd(), "..", "output", "files", name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body);
}
if (step.sleepMs) await new Promise((r) => setTimeout(r, step.sleepMs));
if (step.stderr) process.stderr.write(`${step.stderr}\n`);
for (const event of step.events ?? []) console.log(typeof event === "string" ? event : JSON.stringify(event));
for (const chunk of step.stdoutChunks ?? []) {
  await new Promise((resolve) => process.stdout.write(Buffer.from(chunk, "hex"), resolve));
  await new Promise((resolve) => setTimeout(resolve, 15));
}

const said = step.say === "done" ? done : fill(step.say);
if (said !== undefined && said !== null) {
  const text = typeof said === "string" ? said : JSON.stringify(said);
  const out = argv.indexOf("-o");
  if (claude) {
    console.log(JSON.stringify({ type: "assistant", session_id: session, message: { role: "assistant", content: [{ type: "text", text }] } }));
    console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: session, result: text }));
  } else if (out >= 0 && !step.stdoutOnly) writeFileSync(argv[out + 1], text);
  else console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }));
}
process.exitCode = step.exit ?? 0;
