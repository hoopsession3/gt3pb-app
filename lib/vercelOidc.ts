// THE DEPLOYMENT'S OWN IDENTITY, AS VERCEL HANDS IT IN (2026-12-16). Vercel gives every function invocation a short-lived
// OIDC token for its project: in the platform's request context (the "x-vercel-oidc-token" entry) and, where the project
// has OIDC on, as VERCEL_OIDC_TOKEN in the function's environment. The read order is @vercel/oidc's getVercelOidcTokenSync
// (context header, then env); this file is that read without the package's CLI-refresh machinery (CI #1009).
//
// PROVENANCE IS NOT TAKEN ON TRUST. The request context carries the request's headers as Vercel delivers them, and
// Vercel's documentation does not say a client-sent x-vercel-oidc-token is stripped. So a token is used only when its
// claims bind it to THIS team, THIS project, THIS environment (and, when Vercel says which, THIS deployment), with a sane
// issuer, audience and lifetime. The claims are decoded, not signature-checked here: the gateway verifies the signature,
// so a forged token carrying our claims is refused there, and a genuine token from another project/team/environment is
// refused here — before any prompt or tenant data could be sent under someone else's identity. Anything that does not
// bind returns null: no token, no request (fail closed; there is no fallback to the env token after a bad context token).
const REQUEST_CONTEXT = Symbol.for("@vercel/request-context");

/** gt3pb-app on the GT3 team. Not secrets: they are the identity the token must claim. */
export const EXPECTED_OWNER_ID = "team_5q7q7djybH1FRHPVUGmEPdhS";
export const EXPECTED_PROJECT_ID = "prj_rB31OX5imDPpkfhUqButrvAQZHTy";
const ISSUER = /^https:\/\/oidc\.vercel\.com(\/[a-z0-9-]+)?$/;
const MAX_LIFETIME_S = 12 * 3600 + 300;   // Vercel's longest function token (development) plus slack
const SKEW_S = 60;

type Ctx = { get?: () => { headers?: Record<string, string | undefined> } | undefined };
export type OidcEnv = {
  VERCEL_OIDC_TOKEN?: string;
  /** "production" | "preview" | "development"; the token's environment claim must equal it. Unset → nothing binds. */
  VERCEL_ENV?: string;
  /** When set (Vercel sets it on deployments), the token's deployment_id claim must equal it. */
  VERCEL_DEPLOYMENT_ID?: string;
};
export type Claims = Record<string, unknown>;

function b64urlJson(part: string): Claims | null {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) return null;
  try {
    const v = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Claims) : null;
  } catch { return null; }
}

/** Why a token does not bind to this workload, or null when it does. Decode-only; never throws; never echoes the token. */
export function bindingProblem(token: string, env: OidcEnv, nowS = Math.floor(Date.now() / 1000)): string | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[2]) return "not a signed JWT";
  const h = b64urlJson(parts[0]), c = b64urlJson(parts[1]);
  if (!h || !c) return "undecodable";
  if (h.alg !== "RS256") return "unexpected alg";
  const s = (k: string) => (typeof c[k] === "string" ? (c[k] as string) : "");
  const n = (k: string) => (typeof c[k] === "number" && Number.isFinite(c[k]) ? (c[k] as number) : NaN);
  if (!ISSUER.test(s("iss"))) return "issuer";
  if (s("owner_id") !== EXPECTED_OWNER_ID) return "owner";
  if (s("project_id") !== EXPECTED_PROJECT_ID) return "project";
  const owner = s("owner"), project = s("project"), envName = s("environment");
  if (!owner || !project || !envName) return "claims missing";
  const iss = s("iss");
  if (iss !== "https://oidc.vercel.com" && iss !== `https://oidc.vercel.com/${owner}`) return "issuer";
  if (s("aud") !== `https://vercel.com/${owner}`) return "audience";
  if (s("sub") !== `owner:${owner}:project:${project}:environment:${envName}`) return "subject";
  const want = env.VERCEL_ENV?.trim();
  if (!want || envName !== want) return "environment";
  const dep = env.VERCEL_DEPLOYMENT_ID?.trim();
  if (dep && s("deployment_id") !== dep) return "deployment";
  const exp = n("exp"), iat = n("iat"), nbf = Number.isNaN(n("nbf")) ? iat : n("nbf");
  if (!Number.isFinite(exp) || !Number.isFinite(iat)) return "times missing";
  if (exp <= nowS + 30) return "expired";
  if (nbf > nowS + SKEW_S || iat > nowS + SKEW_S) return "not yet valid";
  if (exp - iat > MAX_LIFETIME_S) return "lifetime";
  return null;
}

/** The platform's OIDC token for this invocation when it binds to this team/project/environment, or null. Never throws. */
export function platformOidcToken(
  env: OidcEnv = { VERCEL_OIDC_TOKEN: process.env.VERCEL_OIDC_TOKEN, VERCEL_ENV: process.env.VERCEL_ENV, VERCEL_DEPLOYMENT_ID: process.env.VERCEL_DEPLOYMENT_ID },
  nowS?: number,
): string | null {
  let fromContext: unknown;
  try { fromContext = ((globalThis as Record<symbol, unknown>)[REQUEST_CONTEXT] as Ctx | undefined)?.get?.()?.headers?.["x-vercel-oidc-token"]; } catch { fromContext = undefined; }
  // Same precedence as @vercel/oidc. A context value that is present but does not bind is refused outright.
  const raw = fromContext !== undefined && fromContext !== null ? fromContext : env.VERCEL_OIDC_TOKEN;
  if (typeof raw !== "string" || !raw.trim()) return null;
  const t = raw.trim();
  return bindingProblem(t, env, nowS) === null ? t : null;
}
