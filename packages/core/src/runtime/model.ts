import type { Agent } from "../schemas/agent.js";
import type { Task } from "../schemas/task.js";

export function resolveModel(input: {
  invocationModel?: string | null;
  task: Task;
  agent: Agent;
  connectionDefault?: string | null;
}): string | null {
  return input.invocationModel || input.task.model || input.agent.model || input.connectionDefault || null;
}
