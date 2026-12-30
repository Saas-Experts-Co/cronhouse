import type { NativeAgentLaunch } from "../schemas/agent.js";

export type RuntimeKind = "codex" | "claude";

export type AdapterMcp = {
  command: string;
  args: string[];
  env: Record<string, string>;
};

export type WorkspaceMcpServer = {
  name: string;
  entry: string;
  tools: string[];
  toolTimeoutSeconds?: number;
};

export type BoundWorkspaceMcp = Omit<WorkspaceMcpServer, "entry"> & { command: string; args: string[] };

export type AdapterStart = {
  cwd: string;
  model: string | null;
  prompt: string;
  resumeSessionId?: string | null;
  env?: Record<string, string | undefined>;
  lastMessagePath?: string;
  outputSchemaPath?: string;
  mcpConfigPath?: string;
  mcp?: AdapterMcp;
  workspaceMcp?: BoundWorkspaceMcp[];
  nativeAgent?: NativeAgentLaunch;
  preparedWorkspace?: boolean;
};

export type AdapterSpec = {
  runtime: RuntimeKind;
  bin: string;
  argv: (opts: AdapterStart) => string[];
  sessionEnvKey: string;
};

export function parseSessionId(event: unknown): string | null {
  if (!event || typeof event !== "object") return null;
  const rec = event as Record<string, unknown>;
  for (const key of ["session_id", "sessionId", "thread_id", "threadId"]) {
    const v = rec[key];
    if (typeof v === "string" && v.trim()) return v;
  }
  const nested = rec.session ?? rec.thread;
  if (nested && typeof nested === "object" && "id" in nested && typeof (nested as { id: unknown }).id === "string") {
    return (nested as { id: string }).id;
  }
  return null;
}
