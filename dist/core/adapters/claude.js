export function claudeBin() {
    return process.env.CRONHOUSE_CLAUDE_BIN || "claude";
}
export function claudeSpec() {
    return {
        runtime: "claude",
        bin: claudeBin(),
        sessionEnvKey: "CLAUDE_CONFIG_DIR",
        argv(opts) {
            const args = [
                "-p",
                "--output-format",
                "stream-json",
                "--verbose",
                "--dangerously-skip-permissions",
            ];
            if (opts.model)
                args.push("--model", opts.model);
            if (opts.mcpConfigPath)
                args.push("--mcp-config", opts.mcpConfigPath);
            if (opts.resumeSessionId)
                args.push("--resume", opts.resumeSessionId);
            return args;
        },
    };
}
