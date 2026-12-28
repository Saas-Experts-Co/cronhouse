import { Cron } from "croner";

export function nextFireAt(cronExpression: string, timezone: string, from = new Date()): string | null {
  const job = new Cron(cronExpression, { timezone, paused: true });
  const next = job.nextRun(from);
  return next ? next.toISOString() : null;
}
