import { mcpConfigArgs, workspaceMcpConfigArgs, tomlInline } from "./mcp-launch.js";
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
            for (const server of opts.workspaceMcp ?? [])
                args.push(...workspaceMcpConfigArgs(server));
            if (opts.preparedWorkspace && !opts.resumeSessionId)
                args.push("--trust");
            const agent = opts.nativeAgent;
            if (agent) {
                const settings = {
                    developer_instructions: agent.instructions,
                    model_reasoning_effort: agent.effort,
                    model_reasoning_summary: agent.summary,
                    model_verbosity: agent.verbosity,
                    features: agent.features,
                    skills: agent.skills,
                };
                for (const [key, value] of Object.entries(settings)) {
                    if (value !== undefined)
                        args.push("-c", `${key}=${tomlInline(value)}`);
                }
            }
            if (opts.resumeSessionId)
                args.push("resume", opts.resumeSessionId);
            return args;
        },
    };
}
