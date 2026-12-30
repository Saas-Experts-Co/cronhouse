function asRecord(v) {
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
}
function asStringArray(v) {
    if (!Array.isArray(v))
        return [];
    return v.filter((x) => typeof x === "string" && x.trim().length > 0);
}
export function deriveAmendmentHints(payload, proposedEffects) {
    const p = asRecord(payload) ?? {};
    const paths = new Set();
    for (const key of [
        "overridden_artifact_paths",
        "invalidated_artifacts",
        "superseded_artifact_paths",
        "supersedes_artifact_paths",
    ]) {
        for (const raw of asStringArray(p[key]))
            paths.add(raw.trim());
    }
    for (const key of [
        "prior_list_artifact_path",
        "source_artifact_path",
        "supersedes_path",
        "original_list_artifact_path",
    ]) {
        const raw = p[key];
        if (typeof raw === "string" && raw.trim())
            paths.add(raw.trim());
    }
    const skipPatterns = [];
    let stepDescriptionOverride = null;
    const effects = Array.isArray(proposedEffects) ? proposedEffects : [];
    for (const eff of effects) {
        const e = asRecord(eff);
        if (!e)
            continue;
        const type = typeof e.type === "string" ? e.type.toLowerCase() : "";
        const count = typeof e.count === "number" ? e.count : null;
        const scope = typeof e.scope === "string" ? e.scope : "";
        if (count === 0 && type.includes("delete"))
            skipPatterns.push(/\b(delete|remove|remov)\b/i);
        if (count != null && count > 0 && (type.includes("email") || type.includes("send")) && scope.trim()) {
            stepDescriptionOverride = scope.trim().slice(0, 4000);
        }
    }
    if (typeof p.execution_note_for_downstream === "string" && p.execution_note_for_downstream.trim()) {
        stepDescriptionOverride = p.execution_note_for_downstream.trim().slice(0, 4000);
    }
    return { overriddenArtifactPaths: [...paths], skipStepTitlePatterns: skipPatterns, stepDescriptionOverride };
}
export function applyAmendmentHints(subtasks, gateStepId, hints, proposalId, now) {
    const gate = subtasks.find((s) => s.id === gateStepId);
    const gateOrdinal = gate?.stepOrdinal ?? 0;
    return subtasks.map((s) => {
        if (s.stepOrdinal <= gateOrdinal)
            return s;
        if (hints.skipStepTitlePatterns.some((re) => re.test(s.title))) {
            return {
                ...s,
                stepStatus: "skipped",
                status: "done",
                stepFinishedAt: now,
            };
        }
        if (hints.stepDescriptionOverride) {
            return { ...s, description: hints.stepDescriptionOverride };
        }
        void proposalId;
        return s;
    });
}
