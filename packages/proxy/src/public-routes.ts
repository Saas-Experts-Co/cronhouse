/**
 * The only routes that work without a token. Everything else is refused by requireAuth in app.ts,
 * including routes added later. Google sign-in needs three steps in the browser: start, callback, complete.
 */
export const PUBLIC_ROUTES = [
  { method: "POST", path: "/v1/auth/login" },
  { method: "POST", path: "/v1/auth/forgot-password" },
  { method: "POST", path: "/v1/auth/reset-password" },
  { method: "GET", path: "/v1/auth/google" },
  { method: "GET", path: "/api/auth/callback/google" },
  { method: "GET", path: "/v1/auth/google/complete" },
] as const;

export function isPublic(method: string, path: string): boolean {
  return PUBLIC_ROUTES.some((r) => r.method === method && r.path === path);
}
