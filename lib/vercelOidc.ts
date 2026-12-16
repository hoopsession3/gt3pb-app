// THE DEPLOYMENT'S OWN IDENTITY, AS VERCEL HANDS IT IN (2026-12-16). Vercel gives every function invocation a short-lived
// OIDC token for its project: in the platform's request context (the "x-vercel-oidc-token" entry Vercel itself puts there)
// and, where the project has OIDC on, as VERCEL_OIDC_TOKEN in the function's environment. That is all @vercel/oidc's
// getVercelOidcToken does at run time on Vercel; this file is that read and nothing else, so the app carries none of the
// package's local-refresh machinery (it spawns the Vercel CLI — @vercel/cli-exec → execa → cross-spawn — and brought a
// critical cross-spawn advisory into the production audit, CI #1009).
//
// Where it comes from: only Vercel's request context, which the platform fills, and the function's own environment — this
// never reads the incoming Request. That context carries the request's headers as Vercel delivers them, so whether a
// client could ever pass its own x-vercel-oidc-token through rests on the platform, not on this file. If one did, the
// gateway verifies the token's signature: a forged one is refused, and a real one from another project acts only as that
// project (billed to it). Off Vercel there is usually none: null, and the status read says "not authenticated".
const REQUEST_CONTEXT = Symbol.for("@vercel/request-context");

type Ctx = { get?: () => { headers?: Record<string, string | undefined> } | undefined };

/** The platform's OIDC token for this invocation, or null. Never throws. */
export function platformOidcToken(env: { VERCEL_OIDC_TOKEN?: string } = { VERCEL_OIDC_TOKEN: process.env.VERCEL_OIDC_TOKEN }): string | null {
  let fromContext: string | undefined;
  try { fromContext = ((globalThis as Record<symbol, unknown>)[REQUEST_CONTEXT] as Ctx | undefined)?.get?.()?.headers?.["x-vercel-oidc-token"]; } catch { fromContext = undefined; }
  const t = fromContext ?? env.VERCEL_OIDC_TOKEN;
  return typeof t === "string" && t.trim() ? t.trim() : null;
}
