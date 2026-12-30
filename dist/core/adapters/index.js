import { claudeSpec } from "./claude.js";
import { codexSpec } from "./codex.js";
export function adapterFor(runtime) {
    return runtime === "claude" ? claudeSpec() : codexSpec();
}
export { parseSessionId } from "./types.js";
export { runAdapterTurn, extractResultBlock, extractAdapterError, isRetryableAdapterError, killTree, killPidTree, } from "./spawn.js";
