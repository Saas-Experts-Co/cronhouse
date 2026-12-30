/**
 * Parse `follow_on_steps` from proposal payloads (including `choice_set`).
 * Pure, no I/O.
 */
function selectionIds(value) {
    return Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
}
export const DEFAULT_CHOICE_GROUP_ID = "default";
function normalizeStepList(raw) {
    if (!Array.isArray(raw))
        return [];
    const out = [];
    for (const item of raw) {
        if (!item || typeof item !== "object")
            continue;
        const s = item;
        const label = typeof s.label === "string" ? s.label : typeof s.title === "string" ? s.title : null;
        if (!label?.trim())
            continue;
        const notes = typeof s.notes === "string" ? s.notes : typeof s.description === "string" ? s.description : null;
        const skill_slug = typeof s.skill_slug === "string" ? s.skill_slug : null;
        out.push({ label: label.trim(), notes, skill_slug });
    }
    return out;
}
function asChoice(raw, index) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
        return null;
    const c = raw;
    const id = typeof c.id === "string" && c.id.trim() ? c.id.trim() : `choice_${index}`;
    const label = typeof c.label === "string" && c.label.trim() ? c.label.trim() : "Option";
    return { ...c, id, label };
}
export function parseChoiceSetGroups(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
        return [];
    const o = payload;
    if (Array.isArray(o.groups) && o.groups.length > 0) {
        const groups = [];
        for (let gi = 0; gi < o.groups.length; gi++) {
            const g = o.groups[gi];
            if (!g || typeof g !== "object" || Array.isArray(g))
                continue;
            const gr = g;
            const id = typeof gr.id === "string" && gr.id.trim() ? gr.id.trim() : `group_${gi}`;
            const label = typeof gr.label === "string" && gr.label.trim() ? gr.label.trim() : `Option set ${gi + 1}`;
            const rawChoices = Array.isArray(gr.choices) ? gr.choices : [];
            const choices = [];
            for (let i = 0; i < rawChoices.length; i++) {
                const c = asChoice(rawChoices[i], i);
                if (c)
                    choices.push(c);
            }
            if (choices.length === 0)
                continue;
            groups.push({
                id,
                label,
                choices,
                ...(gr.selection_mode === "multiple" ? { selection_mode: "multiple" } : {}),
            });
        }
        return groups;
    }
    if (Array.isArray(o.choices) && o.choices.length > 0) {
        const choices = [];
        for (let i = 0; i < o.choices.length; i++) {
            const c = asChoice(o.choices[i], i);
            if (c)
                choices.push(c);
        }
        if (choices.length === 0)
            return [];
        return [
            {
                id: DEFAULT_CHOICE_GROUP_ID,
                label: o.selection_mode === "multiple" ? "Choose items to include" : "Choose one option",
                choices,
                ...(o.selection_mode === "multiple" ? { selection_mode: "multiple" } : {}),
            },
        ];
    }
    return [];
}
export function normalizeChoiceSetSelections(payload, selectedChoiceIds, selectedChoiceId) {
    const groups = parseChoiceSetGroups(payload);
    const out = {};
    if (selectedChoiceIds && typeof selectedChoiceIds === "object") {
        for (const [k, v] of Object.entries(selectedChoiceIds)) {
            if (typeof k === "string" && k.trim() && typeof v === "string" && v.trim()) {
                out[k.trim()] = v.trim();
            }
            else if (k.trim() && Array.isArray(v)) {
                out[k.trim()] = v.map((id) => (typeof id === "string" ? id.trim() : ""));
            }
        }
    }
    if (Object.keys(out).length === 0 && selectedChoiceId?.trim() && groups.length === 1) {
        out[groups[0].id] = selectedChoiceId.trim();
    }
    return out;
}
export function validateChoiceSetSelections(payload, selectedChoiceIds) {
    const groups = parseChoiceSetGroups(payload);
    if (groups.length === 0) {
        return "This approval has no options to choose from.";
    }
    for (const g of groups) {
        const value = selectedChoiceIds[g.id];
        const picked = selectionIds(value);
        if (picked.length === 0) {
            return `Pick ${g.selection_mode === "multiple" ? "at least one item" : "an option"} for “${g.label}” before approving.`;
        }
        if (g.selection_mode !== "multiple" && (typeof value !== "string" || picked.length !== 1)) {
            return `Pick exactly one option for “${g.label}”.`;
        }
        const ok = new Set(picked).size === picked.length && picked.every((id) => g.choices.some((c) => c.id === id));
        if (!ok) {
            return `Invalid option for “${g.label}”.`;
        }
    }
    return null;
}
export function collapseChoiceSetPayload(payload, selectedChoiceIds) {
    const groups = parseChoiceSetGroups(payload);
    const presentation = payload &&
        typeof payload === "object" &&
        !Array.isArray(payload) &&
        typeof payload.presentation === "string"
        ? payload.presentation
        : undefined;
    const usedGroups = payload &&
        typeof payload === "object" &&
        !Array.isArray(payload) &&
        Array.isArray(payload.groups) &&
        (payload.groups.length ?? 0) > 0;
    const collapsedGroups = groups.map((g) => {
        const picked = selectionIds(selectedChoiceIds[g.id]);
        return {
            id: g.id,
            label: g.label,
            ...(g.selection_mode === "multiple" ? { selection_mode: "multiple" } : {}),
            choices: g.choices.filter((c) => picked.includes(c.id)),
        };
    });
    if (!usedGroups && collapsedGroups.length === 1) {
        const only = collapsedGroups[0];
        const out = {
            choices: only.choices,
            selected_choice_ids: selectedChoiceIds,
            ...(groups[0]?.selection_mode === "multiple" ? { selection_mode: "multiple" } : {}),
        };
        if (presentation != null)
            out.presentation = presentation;
        return out;
    }
    const out = {
        groups: collapsedGroups,
        selected_choice_ids: selectedChoiceIds,
    };
    if (presentation != null)
        out.presentation = presentation;
    return out;
}
export function extractFollowOnSteps(kind, payload, selectedChoiceId, selectedChoiceIds) {
    if (kind === "choice_set") {
        if (!payload || typeof payload !== "object")
            return [];
        const selections = normalizeChoiceSetSelections(payload, selectedChoiceIds, selectedChoiceId);
        const groups = parseChoiceSetGroups(payload);
        if (groups.length === 0)
            return [];
        if (Object.keys(selections).length === 0) {
            const steps = [];
            for (const g of groups) {
                for (const c of g.choices) {
                    steps.push(...normalizeStepList(c.follow_on_steps));
                }
            }
            return steps;
        }
        const steps = [];
        for (const g of groups) {
            const picked = selectionIds(selections[g.id]);
            for (const c of g.choices) {
                if (picked.includes(c.id))
                    steps.push(...normalizeStepList(c.follow_on_steps));
            }
        }
        return steps;
    }
    if (Array.isArray(payload)) {
        return payload.map((t) => ({
            label: (t.title ?? "Step").trim() || "Step",
            notes: t.description ?? null,
            skill_slug: null,
        }));
    }
    if (payload && typeof payload !== "object")
        return [];
    if (payload && typeof payload === "object") {
        const o = payload;
        if (Array.isArray(o.follow_on_steps)) {
            return normalizeStepList(o.follow_on_steps);
        }
        if (kind === "subtask_list" && Array.isArray(o.subtasks)) {
            return normalizeStepList(o.subtasks);
        }
    }
    return [];
}
export function pickDefaultChoiceSetSelections(payload) {
    const groups = parseChoiceSetGroups(payload);
    if (groups.length === 0)
        return null;
    const out = {};
    for (const g of groups) {
        const first = g.choices[0];
        if (!first)
            return null;
        out[g.id] = g.selection_mode === "multiple" ? [first.id] : first.id;
    }
    return out;
}
