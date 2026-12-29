import { claudeSpec } from "./claude.js";
import { codexSpec } from "./codex.js";
import type { AdapterSpec, RuntimeKind } from "./types.js";

export function adapterFor(runtime: RuntimeKind): AdapterSpec {
  return runtime === "claude" ? claudeSpec() : codexSpec();
}

export { parseSessionId } from "./types.js";
export type { AdapterSpec, AdapterStart, RuntimeKind } from "./types.js";
export {
  runAdapterTurn,
  extractResultBlock,
  extractAdapterError,
  isRetryableAdapterError,
  killTree,
  killPidTree,
} from "./spawn.js";
