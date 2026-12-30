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
            ];
            if (process.getuid?.() === 0) {
                // Claude rejects permission bypass as root. Grant only the configured connector tool names.
                const tools = ["Read", "Glob", "Grep", "Skill", "mcp__cronhouse__*"];
                for (const server of opts.workspaceMcp ?? []) {
                    tools.push(...server.tools.map((tool) => `mcp__${server.name}__${tool}`));
                }
                args.push("--permission-mode", "dontAsk", "--allowedTools", tools.join(","));
            }
            else {
                args.push("--dangerously-skip-permissions");
            }
            if (opts.model)
                args.push("--model", opts.model);
            if (opts.nativeAgent)
                args.push("--agent", opts.nativeAgent.name);
            if (opts.mcpConfigPath)
                args.push("--mcp-config", opts.mcpConfigPath);
            if (opts.resumeSessionId)
                args.push("--resume", opts.resumeSessionId);
            return args;
        },
    };
}
