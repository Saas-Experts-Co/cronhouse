import path from "node:path";
import { notificationPath } from "../paths.js";
import { listJsonFiles } from "../fs-list.js";
import { readJsonFile, writeJsonFile } from "../json-file.js";
import { listUsers } from "../objects/users.js";
import { notificationSchema } from "../schemas/notification.js";
import { nowIso } from "../time.js";
export function emailSettings(config) {
    const from = process.env.SMTP_FROM?.trim() || config.email?.from?.trim() || "";
    const apiKey = process.env.SMTP_PASSWORD?.trim() || process.env.SMTP_PASS?.trim() || config.email?.apiKey?.trim() || "";
    if (!from || !apiKey)
        return null;
    return { from, apiKey };
}
export function isEmailConfigured(config) {
    return emailSettings(config) !== null;
}
function parseFromAddress(from) {
    const match = from.match(/^(.+?)\s*<([^>]+)>$/);
    if (match) {
        const name = match[1].trim().replace(/^["']|["']$/g, "");
        return name ? { email: match[2].trim(), name } : { email: match[2].trim() };
    }
    return { email: from.trim() };
}
function escapeHtml(text) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
export async function sendAppEmail(settings, to, subject, text, html) {
    const from = parseFromAddress(settings.from);
    const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${settings.apiKey}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            personalizations: [{ to: to.map((email) => ({ email })), subject }],
            from,
            subject,
            content: [
                { type: "text/plain", value: text },
                { type: "text/html", value: html },
            ],
        }),
        signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
        const body = await res.text();
        throw new Error(`SendGrid API ${res.status}: ${body}`);
    }
}
async function recipientEmails(ctx, assignedToUserSlug) {
    const users = await listUsers(ctx, { disabled: false });
    if (!users.ok)
        return [];
    if (assignedToUserSlug) {
        const u = users.data.find((row) => row.slug === assignedToUserSlug);
        return u?.email ? [u.email] : [];
    }
    return users.data.map((u) => u.email).filter(Boolean);
}
export function notificationEmailBodies(n) {
    const subject = n.title;
    const text = [n.detail ?? "", `Kind: ${n.kind}`, n.taskId ? `Task: ${n.taskId}` : "", n.runId ? `Run: ${n.runId}` : ""]
        .filter(Boolean)
        .join("\n");
    const html = [
        `<h2>${escapeHtml(n.title)}</h2>`,
        n.detail ? `<p style="white-space:pre-wrap;">${escapeHtml(n.detail)}</p>` : "",
        `<p><small>${escapeHtml(n.kind)} · ${escapeHtml(n.createdAt)}</small></p>`,
    ].join("");
    return { subject, text, html };
}
export async function sendNotificationEmail(ctx, notification) {
    if (notification.emailedAt)
        return;
    const settings = emailSettings(ctx.config);
    const stamp = async () => {
        const next = { ...notification, emailedAt: nowIso() };
        await writeJsonFile(notificationPath(ctx.home, notification.id), next);
    };
    if (!settings)
        return;
    const to = await recipientEmails(ctx, notification.assignedToUserSlug);
    if (to.length === 0) {
        await stamp();
        return;
    }
    const bodies = notificationEmailBodies(notification);
    await sendAppEmail(settings, to, bodies.subject, bodies.text, bodies.html);
    await stamp();
}
export async function flushNotificationEmail(ctx) {
    const files = await listJsonFiles(path.join(ctx.home, "notifications"));
    let sent = 0;
    for (const f of files) {
        const rec = await readJsonFile(f, notificationSchema);
        if (!rec.ok || rec.data.emailedAt)
            continue;
        try {
            await sendNotificationEmail(ctx, rec.data);
            sent += 1;
        }
        catch {
            /* leave emailedAt empty and retry on the next tick */
        }
    }
    return sent;
}
