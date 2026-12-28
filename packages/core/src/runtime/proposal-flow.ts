/** Port of BoastOS taskRunProposalFlow. Pure rules, no I/O. */

export type OutcomeKind = "proposal" | "report";

export type ProposalAnswerStatus = "approved" | "edited_then_approved" | "rejected" | "redo_requested";

export type ProposalAnswerAction =
  | { action: "advance_to_next_step" }
  | { action: "send_to_proposal_step"; requiredKind: OutcomeKind }
  | { action: "stop_run" };

export function isApprovedStatus(status: string): boolean {
  return status === "approved" || status === "edited_then_approved";
}

export function decideProposalAnswer(input: {
  status: ProposalAnswerStatus;
  hasFollowingStep: boolean;
}): ProposalAnswerAction {
  if (input.status === "rejected") return { action: "stop_run" };
  if (input.status === "redo_requested") return { action: "send_to_proposal_step", requiredKind: "proposal" };
  return input.hasFollowingStep
    ? { action: "advance_to_next_step" }
    : { action: "send_to_proposal_step", requiredKind: "report" };
}

export function requiredOutcomeForStep(input: {
  stepOutcomeKind: OutcomeKind;
  taskOutcomeKind: OutcomeKind;
  isLastOpenStep: boolean;
}): OutcomeKind {
  return input.stepOutcomeKind === "proposal" || (input.taskOutcomeKind === "proposal" && input.isLastOpenStep)
    ? "proposal"
    : "report";
}

export function outcomeKindProblem(returned: string | undefined, requiredKind: OutcomeKind): string | null {
  return returned === requiredKind ? null : `This step requires a ${requiredKind}, but you returned a ${returned}.`;
}
