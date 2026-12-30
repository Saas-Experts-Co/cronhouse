import { X509Certificate, createPrivateKey } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import { homePaths } from "@cronhouse/core";
import { generate } from "selfsigned";

export type ProxyCert = { key: string; cert: string; fingerprint: string };

const VALID_YEARS = 10;
const RENEW_BEFORE_MS = 30 * 24 * 60 * 60 * 1000;

/** Hosts a client can use to reach a listener bound to `host`. */
function certHosts(host: string): string[] {
  const wildcard = host === "0.0.0.0" || host === "::";
  return [...new Set(["localhost", "127.0.0.1", "::1", ...(wildcard ? [] : [host])])];
}

function usable(key: string, cert: string, host: string): boolean {
  try {
    const parsed = new X509Certificate(cert);
    if (!parsed.checkPrivateKey(createPrivateKey(key))) return false;
    if (Date.parse(parsed.validTo) - Date.now() < RENEW_BEFORE_MS) return false;
    return certHosts(host).every((h) => (isIP(h) ? parsed.checkIP(h) : parsed.checkHost(h)) !== undefined);
  } catch {
    return false;
  }
}

/** Reads the home's certificate, or creates it when it is missing, expiring, or does not cover `host`. */
export async function ensureCert(home: string, host: string): Promise<ProxyCert> {
  const p = homePaths(home);
  const [key, cert] = await Promise.all([
    readFile(p.proxyKey, "utf8").catch(() => ""),
    readFile(p.proxyCert, "utf8").catch(() => ""),
  ]);
  if (key && cert && usable(key, cert, host)) {
    return { key, cert, fingerprint: new X509Certificate(cert).fingerprint256 };
  }
  const notAfterDate = new Date();
  notAfterDate.setFullYear(notAfterDate.getFullYear() + VALID_YEARS);
  const made = await generate([{ name: "commonName", value: "Cronhouse" }], {
    keyType: "ec",
    curve: "P-256",
    algorithm: "sha256",
    notAfterDate,
    extensions: [
      { name: "basicConstraints", cA: false },
      { name: "keyUsage", digitalSignature: true },
      {
        name: "subjectAltName",
        altNames: certHosts(host).map((h) => (isIP(h) ? { type: 7 as const, ip: h } : { type: 2 as const, value: h })),
      },
    ],
  });
  await mkdir(path.dirname(p.proxyKey), { recursive: true, mode: 0o700 });
  await writeFile(p.proxyKey, made.private, { encoding: "utf8", mode: 0o600 });
  await writeFile(p.proxyCert, made.cert, "utf8");
  return { key: made.private, cert: made.cert, fingerprint: new X509Certificate(made.cert).fingerprint256 };
}
