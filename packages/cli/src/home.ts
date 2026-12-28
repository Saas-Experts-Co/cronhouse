import { openHome, type CronhouseApi } from "@cronhouse/core";
import { printResult } from "./print.js";

export async function withApi(
  home: unknown,
  asJson: unknown,
  fn: (api: CronhouseApi) => Promise<void>,
): Promise<void> {
  const homePath = typeof home === "string" ? home : undefined;
  const json = Boolean(asJson);
  const opened = await openHome(homePath);
  if (!opened.ok) {
    printResult(opened, json);
    process.exitCode = 1;
    return;
  }
  try {
    await fn(opened.data);
  } finally {
    await opened.data.close();
  }
}
