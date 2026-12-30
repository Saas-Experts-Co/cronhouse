import path from "node:path";
import { resolveBin } from "../adapters/resolve-bin.js";
/**
 * How to start this same CLI again. systemd, cron, and Task Scheduler do not see the shell's PATH,
 * and Windows cannot spawn npm's .cmd shims by name, so this uses full paths.
 */
export function selfCommand() {
    const configured = process.env.CRONHOUSE_BIN;
    if (configured) {
        const { command, prefixArgs } = resolveBin(configured);
        return [command, ...prefixArgs];
    }
    return [process.execPath, ...process.execArgv, path.resolve(process.argv[1] ?? "")];
}
