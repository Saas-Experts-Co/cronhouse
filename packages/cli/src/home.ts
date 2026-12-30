import { openHome, type CronhouseApi, type Result } from "@cronhouse/core";
import { printResult } from "./print.js";
import { checkUrl, connection, remoteUrl } from "./remote.js";

async function openRemote(home: string | undefined, url: string): Promise<Result<CronhouseApi>> {
  const checked = checkUrl(url);
  if (!checked.ok) return checked;
  const { createRemoteApi } = await import("@cronhouse/proxy/client");
  return { ok: true, data: createRemoteApi(await connection(home, checked.data)) };
}

export async function withApi(
  home: unknown,
  asJson: unknown,
  fn: (api: CronhouseApi) => Promise<void>,
): Promise<void> {
  const homePath = typeof home === "string" ? home : undefined;
  const json = Boolean(asJson);
  const url = remoteUrl();
  const opened = url ? await openRemote(homePath, url) : await openHome(homePath);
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
