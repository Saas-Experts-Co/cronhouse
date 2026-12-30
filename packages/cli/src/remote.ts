import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { defaultHome, err, homePaths, ok, type Result } from "@cronhouse/core";

type Session = { url: string; token: string; expiresAt: string };

/** `--url` works anywhere on the command line. It is read here so every command gets it. */
export function takeUrlFlag(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") return [...out, ...argv.slice(i)];
    if (arg === "--url") {
      process.env.CRONHOUSE_URL = argv[i + 1] ?? "";
      i += 1;
    } else if (arg.startsWith("--url=")) {
      process.env.CRONHOUSE_URL = arg.slice("--url=".length);
    } else out.push(arg);
  }
  return out;
}

export function remoteUrl(): string | null {
  return process.env.CRONHOUSE_URL?.trim() || null;
}

/** Tokens and passwords must not cross the network in the clear, so only https is accepted. */
export function checkUrl(url: string): Result<string> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") return ok(parsed.origin);
  } catch {
    /* reported below */
  }
  return err("invalid_object", `Not an https URL: ${url}`);
}

const sessionFile = (home?: string) => path.join(home || defaultHome(), "session.json");

export async function readSession(home: string | undefined, url: string): Promise<Session | null> {
  try {
    const saved = JSON.parse(await readFile(sessionFile(home), "utf8")) as Session;
    // A token goes only to the server that issued it.
    return saved.url === url && typeof saved.token === "string" ? saved : null;
  } catch {
    return null;
  }
}

export async function saveSession(home: string | undefined, session: Session): Promise<void> {
  const file = sessionFile(home);
  await mkdir(path.dirname(file), { recursive: true });
  await rm(file, { force: true });
  await writeFile(file, `${JSON.stringify(session, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

export async function dropSession(home: string | undefined): Promise<void> {
  await rm(sessionFile(home), { force: true });
}

export async function connection(home: string | undefined, url: string) {
  const ca = await readFile(homePaths(home || defaultHome()).proxyCert, "utf8").catch(() => undefined);
  const session = await readSession(home, url);
  return { url, ca, token: session?.token };
}
