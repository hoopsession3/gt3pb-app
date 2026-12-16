// lib/vercelOidc: a token is used only when its claims bind to gt3pb-app on the GT3 team, in this environment (and this
// deployment when Vercel names it), with a sane issuer, audience and lifetime. Made-up, unsigned tokens; no network.
import { loadTs } from "./search.read.mjs";
const V = loadTs("lib/vercelOidc.ts");
let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → ${JSON.stringify(got)}` : "")); } };

const NOW = 1_800_000_000;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const CLAIMS = { iss: "https://oidc.vercel.com/gt-3-pb", aud: "https://vercel.com/gt-3-pb", sub: "owner:gt-3-pb:project:gt3pb-app:environment:production",
  iat: NOW - 60, nbf: NOW - 60, exp: NOW + 7140, owner: "gt-3-pb", owner_id: "team_5q7q7djybH1FRHPVUGmEPdhS", project: "gt3pb-app",
  project_id: "prj_rB31OX5imDPpkfhUqButrvAQZHTy", deployment_id: "dpl_made_up_1", environment: "production" };
const jwt = (over = {}, hdr = {}) => [b64({ typ: "JWT", alg: "RS256", kid: "k", ...hdr }), b64({ ...CLAIMS, ...over }), "c2ln"].join(".");
const PROD = { VERCEL_ENV: "production", VERCEL_DEPLOYMENT_ID: "dpl_made_up_1" };
const ctx = (v) => { globalThis[Symbol.for("@vercel/request-context")] = v === undefined ? undefined : { get: () => ({ headers: v === null ? {} : { "x-vercel-oidc-token": v } }) }; };
const read = (env = PROD) => V.platformOidcToken(env, NOW);

ctx(jwt()); ok("a bound production token is used", read() === jwt());
ctx(jwt({ iss: "https://oidc.vercel.com" })); ok("global issuer mode is accepted", read() !== null);
const bad = {
  "another team": { owner_id: "team_other" }, "another project": { project_id: "prj_other" },
  "preview token in production": { environment: "preview", sub: "owner:gt-3-pb:project:gt3pb-app:environment:preview" },
  "sub/environment mismatch": { sub: "owner:gt-3-pb:project:gt3pb-app:environment:preview" },
  "wrong audience": { aud: "api://AzureADTokenExchange" }, "foreign issuer": { iss: "https://evil.example/gt-3-pb" },
  "issuer for another slug": { iss: "https://oidc.vercel.com/evil" }, "another deployment": { deployment_id: "dpl_other" },
  "expired": { exp: NOW - 1 }, "expiring within 30s": { exp: NOW + 20 }, "not yet valid": { nbf: NOW + 600 },
  "absurd lifetime": { iat: NOW - 60, exp: NOW + 30 * 86400 }, "no exp": { exp: undefined }, "string ids": { owner_id: ["team_5q7q7djybH1FRHPVUGmEPdhS"] },
};
for (const [name, over] of Object.entries(bad)) { ctx(jwt(over)); ok(`refused: ${name}`, read() === null); }
ctx(jwt({}, { alg: "none" })); ok("refused: alg none", read() === null);
ctx([b64({ alg: "RS256" }), b64(CLAIMS), ""].join(".")); ok("refused: empty signature", read() === null);
for (const g of ["garbage", "a.b", "a.b.c", "....", "eyJ.eyJ.x", "   ", ""]) { ctx(g); ok(`refused: garbled ${JSON.stringify(g)}`, read() === null); }
ctx(jwt()); ok("refused when VERCEL_ENV is unset (nothing to bind to)", read({}) === null);
ctx(jwt()); ok("deployment_id is not required when VERCEL_DEPLOYMENT_ID is unset", read({ VERCEL_ENV: "production" }) === jwt());
ctx("garbage"); ok("a bad context token does not fall back to the env token", read({ ...PROD, VERCEL_OIDC_TOKEN: jwt() }) === null);
ctx(null); ok("no context header → the env token, bound", read({ ...PROD, VERCEL_OIDC_TOKEN: jwt() }) === jwt());
ctx(undefined); ok("no context at all, no env → null", read() === null);
globalThis[Symbol.for("@vercel/request-context")] = { get: () => { throw new Error("boom " + jwt()); } }; ok("a throwing context → null, no throw", read() === null);
ok("bindingProblem never echoes the token", (() => { const t = jwt({ project_id: "prj_other" }); return !String(V.bindingProblem(t, PROD, NOW)).includes(t.slice(0, 20)); })());

console.log(`VERCEL OIDC BINDING (lib/vercelOidc): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
