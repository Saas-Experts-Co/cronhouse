import { Cron } from "croner";
export function nextFireAt(cronExpression, timezone, from = new Date()) {
    const job = new Cron(cronExpression, { timezone, paused: true });
    const next = job.nextRun(from);
    return next ? next.toISOString() : null;
}
