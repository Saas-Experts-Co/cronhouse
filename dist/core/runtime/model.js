export function resolveModel(input) {
    return input.invocationModel || input.task.model || input.agent.model || input.connectionDefault || null;
}
