import { defineCommand, runMain } from "citty";
import { homeArg, jsonArg } from "./args.js";
import { auth } from "./commands/auth.js";
import { chat, notification, proposal, report, run as runCmd } from "./commands/attention.js";
import { config, doctor, indexCmd, init } from "./commands/home.js";
import { secret, user } from "./commands/identity.js";
import { asset, channel, project, tag } from "./commands/org.js";
import { daemon, runWorker, runtime, schedule } from "./commands/system.js";
import { agent, skill, task } from "./commands/work.js";
import { takeUrlFlag } from "./remote.js";
export const main = defineCommand({
    meta: {
        name: "cronhouse",
        version: "0.1.3",
        description: "File-first task runtime",
    },
    args: { home: homeArg, json: jsonArg },
    subCommands: {
        init,
        doctor,
        config,
        index: indexCmd,
        user,
        auth,
        secret,
        channel,
        tag,
        project,
        asset,
        agent,
        skill,
        task,
        run: runCmd,
        proposal,
        report,
        notification,
        chat,
        runtime,
        schedule,
        daemon,
        "run-worker": runWorker,
    },
});
export function run(argv) {
    return runMain(main, { rawArgs: takeUrlFlag(argv ?? process.argv.slice(2)) });
}
