import { newId } from "../ids.js";
import { writeJsonFile } from "../json-file.js";
import { notificationPath } from "../paths.js";
import { getChannel } from "../objects/channels.js";
import { listUsers } from "../objects/users.js";
import { nowIso } from "../time.js";
const KIND_TO_NOTICE = {
    proposal_approval: "proposalApproval",
    outcome_report: "outcomeReport",
    run_succeeded: "runSucceeded",
    run_failed: "runFailed",
    needs_intervention: "needsIntervention",
};
export async function fanOutNotice(ctx, input) {
    const channel = input.channelSlug ? await getChannel(ctx, input.channelSlug) : null;
    const rule = channel?.ok ? channel.data.notices[KIND_TO_NOTICE[input.kind]] : { mode: "everyone", userIds: [] };
    const users = await listUsers(ctx);
    const enabled = users.ok ? users.data.filter((u) => !u.disabled) : [];
    const now = nowIso();
    const write = async (assignedToUserSlug) => {
        const n = {
            id: newId(),
            title: input.title,
            detail: input.detail ?? null,
            kind: input.kind,
            createdByLabel: "cronhouse",
            assignedToUserSlug,
            taskId: input.taskId ?? null,
            runId: input.runId ?? null,
            proposalId: input.proposalId ?? null,
            reportId: input.reportId ?? null,
            createdAt: now,
            emailedAt: null,
        };
        await writeJsonFile(notificationPath(ctx.home, n.id), n);
        await ctx.index.upsert({
            id: n.id,
            type: "notification",
            slug: null,
            title: n.title,
            status: "unread",
            projectSlug: null,
            channelSlug: input.channelSlug ?? null,
            assigneeKind: assignedToUserSlug ? "user" : "none",
            assigneeSlug: assignedToUserSlug,
            path: notificationPath(ctx.home, n.id),
            updatedAt: now,
            isDeleted: false,
        });
        try {
            const { sendNotificationEmail } = await import("./email.js");
            await sendNotificationEmail(ctx, n);
        }
        catch {
            /* daemon flush retries */
        }
    };
    if (rule.mode === "no_one")
        return;
    if (rule.mode === "everyone") {
        await write(null);
        return;
    }
    const byId = new Map(enabled.map((u) => [u.id, u]));
    for (const id of rule.userIds) {
        const u = byId.get(id);
        if (u)
            await write(u.slug);
    }
}
