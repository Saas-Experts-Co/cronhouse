/** Proposal rules. Pure, no I/O. */
export function isApprovedStatus(status) {
    return status === "approved" || status === "edited_then_approved";
}
export function decideProposalAnswer(input) {
    if (input.status === "rejected")
        return { action: "stop_run" };
    if (input.status === "redo_requested")
        return { action: "send_to_proposal_step", requiredKind: "proposal" };
    return input.hasFollowingStep
        ? { action: "advance_to_next_step" }
        : { action: "send_to_proposal_step", requiredKind: "report" };
}
export function requiredOutcomeForStep(input) {
    return input.stepOutcomeKind === "proposal" || (input.taskOutcomeKind === "proposal" && input.isLastOpenStep)
        ? "proposal"
        : "report";
}
export function outcomeKindProblem(returned, requiredKind) {
    return returned === requiredKind ? null : `This step requires a ${requiredKind}, but you returned a ${returned}.`;
}
