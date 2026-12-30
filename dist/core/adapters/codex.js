import { mcpConfigArgs } from "./mcp-launch.js";
export function codexBin() {
    return process.env.CRONHOUSE_CODEX_BIN || "codex";
}
export function codexSpec() {
    return {
        runtime: "codex",
        bin: codexBin(),
        sessionEnvKey: "CODEX_HOME",
        argv(opts) {
            const args = [
                "exec",
                "--json",
                "--skip-git-repo-check",
                "--sandbox",
                "danger-full-access",
                "--color",
                "never",
                "-c",
                'approval_policy="never"',
            ];
            if (opts.model)
                args.push("--model", opts.model);
            if (opts.lastMessagePath)
                args.push("-o", opts.lastMessagePath);
            if (opts.outputSchemaPath)
                args.push("--output-schema", opts.outputSchemaPath);
            if (opts.mcp)
                args.push(...mcpConfigArgs(opts.mcp));
            if (opts.resumeSessionId)
                args.push("resume", opts.resumeSessionId);
            return args;
        },
    };
}
