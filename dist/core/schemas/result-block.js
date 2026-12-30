import { z } from "zod";
export const completionSchema = z
    .object({
    requirements: z
        .array(z
        .object({
        requirement: z.string().trim().min(1).max(2000),
        status: z.enum(["complete", "not_applicable", "pending", "blocked"]),
        evidence: z.string().trim().min(1).max(4000),
    })
        .strict())
        .min(1)
        .max(100),
    remaining_work: z.array(z.string().trim().min(1).max(2000)).max(100),
})
    .strict();
export const resultBlockSchema = z
    .object({
    cronhouse_result: z.literal(1),
    status: z.enum(["running", "continue", "success", "failure"]),
    message: z.string().nullable(),
    next_action: z.string().nullable(),
    error: z.string().nullable(),
    outcome: z
        .object({
        kind: z.enum(["report", "proposal"]),
        reports: z
            .array(z
            .object({
            path: z.string().min(1),
            filename: z.string().min(1),
        })
            .strict())
            .optional(),
        proposal_id: z.uuid().nullish(),
    })
        .strict()
        .nullable()
        .optional(),
    completion: completionSchema.nullable().optional(),
})
    .strict();
/** JSON Schema for Codex `--output-schema` so the last message is a result block. */
export const resultBlockJsonSchema = {
    type: "object",
    additionalProperties: false,
    required: ["cronhouse_result", "status", "message", "next_action", "error", "outcome", "completion"],
    properties: {
        cronhouse_result: { type: "integer", const: 1 },
        status: { type: "string", enum: ["running", "continue", "success", "failure"] },
        message: { type: ["string", "null"] },
        next_action: { type: ["string", "null"] },
        error: { type: ["string", "null"] },
        outcome: {
            type: ["object", "null"],
            additionalProperties: false,
            required: ["kind", "reports", "proposal_id"],
            properties: {
                kind: { type: "string", enum: ["report", "proposal"] },
                reports: {
                    type: "array",
                    items: {
                        type: "object",
                        additionalProperties: false,
                        required: ["path", "filename"],
                        properties: {
                            path: { type: "string" },
                            filename: { type: "string" },
                        },
                    },
                },
                proposal_id: { type: ["string", "null"] },
            },
        },
        completion: {
            type: ["object", "null"],
            additionalProperties: false,
            required: ["requirements", "remaining_work"],
            properties: {
                requirements: {
                    type: "array",
                    items: {
                        type: "object",
                        additionalProperties: false,
                        required: ["requirement", "status", "evidence"],
                        properties: {
                            requirement: { type: "string" },
                            status: { type: "string", enum: ["complete", "not_applicable", "pending", "blocked"] },
                            evidence: { type: "string" },
                        },
                    },
                },
                remaining_work: { type: "array", items: { type: "string" } },
            },
        },
    },
};
export function taskCompletionInstructions() {
    return [
        "Before returning success with a report, compare the current report and verified results against every requirement in this task's brief, including required batch coverage, evidence, and approval boundaries. Listing inputs or passing a prerequisite does not complete the requested work.",
        'Include a top-level completion object in the result: "completion":{"requirements":[{"requirement":"Each requirement from this task","status":"complete","evidence":"Verified result and its report reference"}],"remaining_work":[]}.',
        "Account for each requested requirement, not just work you chose to do. Use not_applicable only with evidence explaining why that requirement does not apply in this run, such as a verified empty batch. Pending or blocked requirements cannot accompany success. Do not mark approval-dependent writes complete before approval; finish the requested review proposal instead. If work remains, perform it or return continue with next_action. If a temporary outage prevents the required research, report failure with the actual blocker; do not relabel an incomplete search as a completed no-match. A report file alone is not proof of completion.",
    ].join("\n\n");
}
/** Says why a result cannot complete the task, or null when it can. */
export function taskCompletionProblem(completion) {
    const parsed = completionSchema.safeParse(completion);
    if (!parsed.success) {
        return "A report cannot finish the task without completion.requirements (each requested requirement, status, and verified evidence) and completion.remaining_work. Review the task brief and saved report; return continue with next_action for unfinished work or failure for a confirmed blocker.";
    }
    const pending = parsed.data.requirements.filter((item) => item.status === "pending" || item.status === "blocked");
    if (pending.length || parsed.data.remaining_work.length) {
        return "The completion check lists unfinished or blocked work. A partial report cannot complete this task. Continue the remaining work, or report a confirmed blocker as failure.";
    }
    return null;
}
