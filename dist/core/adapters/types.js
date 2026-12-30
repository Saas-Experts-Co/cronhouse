export function parseSessionId(event) {
    if (!event || typeof event !== "object")
        return null;
    const rec = event;
    for (const key of ["session_id", "sessionId", "thread_id", "threadId"]) {
        const v = rec[key];
        if (typeof v === "string" && v.trim())
            return v;
    }
    const nested = rec.session ?? rec.thread;
    if (nested && typeof nested === "object" && "id" in nested && typeof nested.id === "string") {
        return nested.id;
    }
    return null;
}
