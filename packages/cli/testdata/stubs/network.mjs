// Loaded into every process of a test home with NODE_OPTIONS=--import. It answers for SendGrid and Google, so sign-in and
// mail run offline. The product has no switch for this. Requests are recorded in FAKE_DIR/network.jsonl.
import { generateKeyPairSync, sign } from "node:crypto";
import { appendFileSync, existsSync } from "node:fs";
import path from "node:path";

const dir = process.env.FAKE_DIR;
const real = globalThis.fetch;
let pair;
const keys = () => (pair ??= generateKeyPairSync("rsa", { modulusLength: 2048 }));
const record = (entry) => appendFileSync(path.join(dir, "network.jsonl"), `${JSON.stringify(entry)}\n`);

function idToken(claims) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = `${part({ alg: "RS256", kid: "fake", typ: "JWT" })}.${part({
    iss: "https://accounts.google.com",
    aud: process.env.GOOGLE_CLIENT_ID,
    iat: now,
    exp: now + 600,
    ...claims,
  })}`;
  return `${body}.${sign("sha256", Buffer.from(body), keys().privateKey).toString("base64url")}`;
}

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const { host, pathname } = new URL(request.url);
  if (host === "api.sendgrid.com") {
    record({ to: "sendgrid", body: await request.json() });
    return existsSync(path.join(dir, "mail-down")) ? new Response("down", { status: 500 }) : new Response(null, { status: 202 });
  }
  if (host === "oauth2.googleapis.com" && pathname === "/token") {
    // The test puts the Google identity in the code it hands to the callback.
    const form = new URLSearchParams(await request.text());
    const claims = JSON.parse(Buffer.from(form.get("code"), "base64url").toString("utf8"));
    record({ to: "google-token", redirectUri: form.get("redirect_uri"), pkce: Boolean(form.get("code_verifier")) });
    return Response.json({ access_token: "fake", token_type: "Bearer", expires_in: 600, id_token: idToken(claims) });
  }
  if (host === "www.googleapis.com" && pathname === "/oauth2/v3/certs") {
    return Response.json({ keys: [{ ...keys().publicKey.export({ format: "jwk" }), kid: "fake", alg: "RS256", use: "sig" }] });
  }
  if (/google|sendgrid/.test(host)) throw new Error(`Unexpected request to ${host}`);
  return real(input, init);
};
