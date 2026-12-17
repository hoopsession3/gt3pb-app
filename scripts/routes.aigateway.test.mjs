// /api/ai-gateway/status, RUN (2026-12-16). The route compiled from its own TypeScript and called with a Request, as Next
// calls it. Real: the route, lib/aiGateway (gatewayStatus, oidcTokenVia, spendPaused), lib/rateLimit, lib/apiRoute's
// wrapper and lib/signInUnchecked. Stood in for: lib/apiAuth (who is calling, and whether is_owner() / current_tenant()
// say yes), the database (rate_limit_hit only), the error intake, Vercel's request context (the platform's token, or none —
// read by the real lib/vercelOidc) and the gateway itself (a recording fetch). Nothing here touches the network; every token is made up.
//
// What it holds the route to: default deny (401 signed out, 403 not an owner (an admin who is not an owner included), 401 no tenant, 503 a sign-in that
// couldn't be checked, 429 over the limit) with no gateway call on any refusal; one GET of /v1/credits with the request's
// platform's OIDC token (never one the client sent) when allowed; an answer of exactly five fields that never carries the token or a balance; and no route
// anywhere under app/ that can reach paid inference.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { routeLoader, NextResponseShim } from "./fixtures/moneyWorld.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → got ${JSON.stringify(got)?.slice(0, 600)}` : "")); } };

// Made-up tokens shaped as Vercel issues them (unsigned stand-ins: the gateway, stood in, checks no signature). lib/vercelOidc
// now uses a token only when its claims bind to gt3pb-app on the GT3 team in this environment.
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const NOW = Math.floor(Date.now() / 1000);
const jwt = (over = {}) => [b64({ typ: "JWT", alg: "RS256", kid: "made-up" }), b64({ iss: "https://oidc.vercel.com/gt-3-pb", aud: "https://vercel.com/gt-3-pb", sub: "owner:gt-3-pb:project:gt3pb-app:environment:preview", iat: NOW - 60, nbf: NOW - 60, exp: NOW + 7000, owner: "gt-3-pb", owner_id: "team_5q7q7djybH1FRHPVUGmEPdhS", project: "gt3pb-app", project_id: "prj_rB31OX5imDPpkfhUqButrvAQZHTy", environment: "preview", made_up: "platform-7f3a", ...over }), "c2ln"].join(".");
const OIDC = jwt(), FORGED = "made-up-client-forged-token-91c2";
const FOREIGN = jwt({ owner: "evil", owner_id: "team_evil", project: "x", project_id: "prj_evil", aud: "https://vercel.com/evil", iss: "https://oidc.vercel.com/evil", sub: "owner:evil:project:x:environment:preview", made_up: "foreign-1b2c" });
const SECRETS = [OIDC, FORGED];
const ADMIN = "made-up-session-owner", MEMBER = "made-up-session-member", NOTENANT = "made-up-session-owner-no-tenant", BLIP = "made-up-session-blip";
const ADMINONLY = "made-up-session-admin-not-owner";   // is_admin() yes, is_owner() no: refused

// ── the stand-ins ─────────────────────────────────────────────────────────────────────────────────────────────────────
let asked, limitOver, filed, platform, oidcCalls;
const bearer = (req) => { const a = req.headers.get("authorization") || ""; return a.startsWith("Bearer ") ? a.slice(7) : ""; };
let SignInUnchecked;
const apiAuth = {
  userFromRequest: async (req) => {
    asked.push("user");
    const t = bearer(req);
    if (t === BLIP) throw new SignInUnchecked("the auth service did not answer");
    return [ADMIN, MEMBER, NOTENANT, ADMINONLY].includes(t) ? { id: `u-${t}`, email: null } : null;
  },
  adminFromRequest: async (req) => { asked.push("admin"); return [ADMIN, NOTENANT, ADMINONLY].includes(bearer(req)); },
  ownerFromRequest: async (req) => { asked.push("owner"); return [ADMIN, NOTENANT].includes(bearer(req)); },
  tenantFromRequest: async (req) => { asked.push("tenant"); return bearer(req) === ADMIN ? "00000000-0000-0000-0000-000000000001" : null; },
};
const db = { rpc: async (fn, a) => { asked.push(`rpc:${fn}:${a?.p_bucket}`); return fn === "rate_limit_hit" ? { data: !limitOver, error: null } : { data: null, error: { message: "no" } }; } };
const shims = {
  "next/server": { NextResponse: NextResponseShim },
  "@/lib/apiAuth": apiAuth,
  "@/lib/supabaseAdmin": { supabaseAdmin: db },
  "@/lib/errorIntake": { fileError: async (e) => { filed.push(e); } },
};
const load = routeLoader(shims);
({ SignInUnchecked } = load("lib/signInUnchecked.ts"));
const R = load("app/api/ai-gateway/status/route.ts");

function gateway(answer) {
  const calls = [];
  const f = async (url, init) => { calls.push({ url: String(url), init }); return typeof answer === "function" ? answer() : answer.clone(); };
  f.calls = calls;
  return f;
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;
const logs = [];
const realErr = console.error, realLog = console.log, realWarn = console.warn;
async function call({ session, oidc, forged, paused, gw = json(200, { balance: "12.50", total_used: "3.10" }), url = "https://app.example.test/api/ai-gateway/status" } = {}) {
  asked = []; filed = []; oidcCalls = [];
  platform = oidc;
  // Vercel's request context as the platform fills it: the invocation's token, or none. The real lib/vercelOidc reads it;
  // it is never handed the incoming Request — whatever the client put in its headers can't reach it.
  globalThis[Symbol.for("@vercel/request-context")] = { get: () => { oidcCalls.push(1); return { headers: platform === undefined ? {} : { "x-vercel-oidc-token": platform } }; } };
  const headers = new Headers();
  if (session) headers.set("authorization", `Bearer ${session}`);
  if (forged !== undefined) headers.set("x-vercel-oidc-token", forged);   // what a client could send: must be ignored
  delete process.env.VERCEL_OIDC_TOKEN;
  process.env.VERCEL_ENV = "preview"; delete process.env.VERCEL_DEPLOYMENT_ID;
  if (paused === undefined) delete process.env.AI_SPEND_PAUSED; else process.env.AI_SPEND_PAUSED = paused;
  const f = gateway(gw);
  globalThis.fetch = f;
  console.error = (...a) => logs.push(a.join(" ")); console.log = console.error; console.warn = console.error;
  let res;
  try { res = await R.GET(new Request(url, { headers })); } finally { globalThis.fetch = realFetch; console.error = realErr; console.log = realLog; console.warn = realWarn; }
  const text = await res.text();
  let body = null; try { body = JSON.parse(text); } catch { /* not JSON */ }
  return { res, status: res.status, text, body, fetches: f.calls };
}
const leaks = (s) => SECRETS.some((t) => String(s).includes(t));
const privateCache = (r) => /private/.test(r.res.headers.get("cache-control") || "") && /no-store/.test(r.res.headers.get("cache-control") || "");

// ── 1. default deny: every refusal before the gateway is asked ───────────────────────────────────────────────────────
{ const r = await call({ oidc: OIDC });
  ok("signed out → 401, no gateway call, no role asked", r.status === 401 && r.fetches.length === 0 && !asked.includes("owner") && !asked.includes("admin"), { s: r.status, asked });
  ok("signed out: private, never cached", privateCache(r)); }
{ const r = await call({ session: "made-up-forged-session", oidc: OIDC });
  ok("a session the auth service refused → 401, no gateway call", r.status === 401 && r.fetches.length === 0); }
{ const r = await call({ session: MEMBER, oidc: OIDC, paused: "false" });
  ok("signed in, not an owner → 403, no gateway call, no limit spent", r.status === 403 && r.fetches.length === 0 && !asked.some((a) => a.startsWith("rpc:")), { s: r.status, asked });
  ok("the 403 says nothing about the gateway's state", r.body && !("authenticated" in r.body) && !("spendPaused" in r.body) && !leaks(r.text)); }
{ const r = await call({ session: ADMINONLY, oidc: OIDC });
  ok("an admin who is not an owner → 403, no gateway call, no limit spent, token never read", r.status === 403 && r.fetches.length === 0 && !asked.some((x) => x.startsWith("rpc:")) && oidcCalls.length === 0 && asked.includes("owner"), { s: r.status, asked });
  ok("…the owner gate is is_owner(), not is_admin()", !asked.includes("admin")); }
{ const r = await call({ session: NOTENANT, oidc: OIDC });
  ok("an owner with no tenant on the session → 401, no gateway call", r.status === 401 && r.fetches.length === 0, { s: r.status }); }
{ const r = await call({ session: BLIP, oidc: OIDC });
  ok("a sign-in that couldn't be checked → 503 (the route wrapper), no gateway call, nothing filed", r.status === 503 && r.fetches.length === 0 && filed.length === 0 && r.body?.signInUnchecked === true, { s: r.status, b: r.body }); }
{ limitOver = true;
  const r = await call({ session: ADMIN, oidc: OIDC });
  limitOver = false;
  ok("over the limit → 429, no gateway call", r.status === 429 && r.fetches.length === 0 && privateCache(r), { s: r.status });
  ok("the caller's own limit is asked first, by their id", asked.find((a) => a.startsWith("rpc:")) === "rpc:rate_limit_hit:aigw-status:u:u-made-up-session-owner", asked); }
{ const r = await call({ session: ADMIN, oidc: OIDC });
  ok("the order: who → owner → tenant → limits, then the gateway", asked.slice(0, 3).join() === "user,owner,tenant" && asked.filter((a) => a.startsWith("rpc:")).length === 2 && r.fetches.length === 1, asked); }

// ── 2. allowed: one non-billable read with the request's own token ──────────────────────────────────────────────────
{ const r = await call({ session: ADMIN, oidc: OIDC, paused: "false" });
  const c = r.fetches[0];
  ok("200 for an owner of the tenant", r.status === 200 && r.body?.ok === true, { s: r.status, b: r.body });
  ok("exactly one request: GET https://ai-gateway.vercel.sh/v1/credits", r.fetches.length === 1 && c.url === "https://ai-gateway.vercel.sh/v1/credits" && c.init.method === "GET" && c.init.body === undefined, r.fetches.map((x) => [x.url, x.init.method]));
  ok("authorised with the platform's token from Vercel's request context, read once", new Headers(c.init.headers).get("authorization") === `Bearer ${OIDC}` && oidcCalls.length === 1, oidcCalls);
  ok("the answer is exactly { ok, authenticated, status, workloadIdentity, spendPaused, hasCredits }", JSON.stringify(Object.keys(r.body).sort()) === JSON.stringify(["authenticated", "hasCredits", "ok", "spendPaused", "status", "workloadIdentity"]), Object.keys(r.body ?? {}));
  ok("authenticated, 200, vercel-oidc, spend on, has credits", r.body.authenticated === true && r.body.status === 200 && r.body.workloadIdentity === "vercel-oidc" && r.body.spendPaused === false && r.body.hasCredits === true, r.body);
  ok("no token in the answer", !leaks(r.text));
  ok("no balance in the answer (the gateway said 12.50 and 3.10)", !/12\.5|3\.1/.test(r.text), r.text);
  ok("private, never cached", privateCache(r)); }
{ const r = await call({ session: ADMIN, oidc: OIDC, forged: FORGED });
  const auth = new Headers(r.fetches[0]?.init.headers).get("authorization");
  ok("a client-sent x-vercel-oidc-token header is ignored: the platform's token is used, the forged one never", r.fetches.length === 1 && auth === `Bearer ${OIDC}` && !r.fetches.some((f) => JSON.stringify(f.init).includes(FORGED)), auth);
  ok("…and the forged token appears in no answer and no log", !r.text.includes(FORGED) && !logs.some((l) => l.includes(FORGED))); }
{ const r = await call({ session: ADMIN, forged: FORGED });
  ok("no platform token + a client-sent header → no request at all, workloadIdentity none (the header is not a fallback)", r.status === 200 && r.fetches.length === 0 && r.body.authenticated === false && r.body.workloadIdentity === "none", { f: r.fetches.length, b: r.body }); }
{ const r = await call({ session: ADMIN });
  ok("no token in the request context → authenticated false, workloadIdentity none, status 0, and no request made", r.status === 200 && r.fetches.length === 0 && r.body.authenticated === false && r.body.workloadIdentity === "none" && r.body.status === 0 && r.body.hasCredits === null && filed.length === 0, r.body);
  ok("…and nothing is filed or logged about it", filed.length === 0 && !logs.some((l) => /oidc/i.test(l))); }
// Provenance not taken on trust: even if the platform's context carried a client's header, a token that does not bind is not used.
{ const r = await call({ session: ADMIN, oidc: FORGED });
  ok("a garbled token in the context (as if a client's header reached it) → no request, workloadIdentity none", r.status === 200 && r.fetches.length === 0 && r.body.workloadIdentity === "none" && !r.text.includes(FORGED), r.body); }
{ const r = await call({ session: ADMIN, oidc: FOREIGN });
  ok("a genuine-looking token for another team/project in the context → no request (not billed to, or logged under, them)", r.fetches.length === 0 && r.body.workloadIdentity === "none" && !r.text.includes(FOREIGN)); }
{ const r = await call({ session: ADMIN, oidc: jwt({ environment: "production", sub: "owner:gt-3-pb:project:gt3pb-app:environment:production" }) });
  ok("our project's production token on a preview deployment → refused (environment binding)", r.fetches.length === 0 && r.body.workloadIdentity === "none"); }
{ const r = await call({ session: ADMIN, oidc: jwt({ exp: NOW - 10 }) });
  ok("an expired token → no request", r.fetches.length === 0 && r.body.workloadIdentity === "none"); }
{ const r = await call({ session: ADMIN, oidc: "   " });
  ok("a blank token in the context is no token", r.fetches.length === 0 && r.body.workloadIdentity === "none"); }
{ const r = await call({ session: MEMBER, oidc: OIDC });
  ok("the token isn't even fetched for a caller who is refused", r.status === 403 && oidcCalls.length === 0); }

// ── 3. the kill switch is reported, and doesn't stop a status read ─────────────────────────────────────────────────
for (const [v, want] of [[undefined, true], ["", true], ["true", true], ["0", true], ["no", true], [" FALSE ", true], ["False", true], ["FALSE", true], [" false", true], ["false", false]]) {
  const r = await call({ session: ADMIN, oidc: OIDC, paused: v });
  ok(`AI_SPEND_PAUSED ${JSON.stringify(v ?? "unset")} → spendPaused ${want}, and the read still happens`, r.body?.spendPaused === want && r.fetches.length === 1, r.body);
}

// ── 4. the gateway refusing, failing or answering oddly: still no token, no balance, no throw ───────────────────────
{ const r = await call({ session: ADMIN, oidc: OIDC, gw: json(401, { error: { message: `bad token ${OIDC}` } }) });
  ok("a 401 from the gateway → authenticated false, status 401, workloadIdentity vercel-oidc", r.status === 200 && r.body.authenticated === false && r.body.status === 401 && r.body.workloadIdentity === "vercel-oidc" && r.body.hasCredits === null, r.body);
  ok("…and the gateway's own words (which echoed the token) never reach the answer", !leaks(r.text) && !/bad token/.test(r.text)); }
{ const r = await call({ session: ADMIN, oidc: OIDC, gw: () => { throw new TypeError(`fetch failed for ${OIDC}`); } });
  ok("a network failure → authenticated false, status 0, a 200 answer (nothing thrown, nothing filed)", r.status === 200 && r.body.authenticated === false && r.body.status === 0 && filed.length === 0, { s: r.status, b: r.body, filed });
  ok("…and the error's text (which carried the token) is neither answered nor logged", !leaks(r.text) && !logs.some(leaks)); }
{ const r = await call({ session: ADMIN, oidc: OIDC, gw: json(200, { balance: "0" }) });
  ok("a zero balance → hasCredits false", r.body.authenticated === true && r.body.hasCredits === false, r.body); }
{ const r = await call({ session: ADMIN, oidc: OIDC, gw: json(200, { something: "else", token: OIDC }) });
  ok("no balance in the gateway's answer → hasCredits null; nothing else of it is passed on", r.body.hasCredits === null && !leaks(r.text) && !/something/.test(r.text), r.body); }
{ const r = await call({ session: ADMIN, oidc: OIDC, gw: new Response("<html>oops</html>", { status: 200 }) });
  ok("a 200 that isn't JSON → authenticated, hasCredits null", r.body.authenticated === true && r.body.hasCredits === null); }

// ── 5. no model, no prompt: the route reads nothing the caller sends but who they are ─────────────────────────────
{ const r = await call({ session: ADMIN, oidc: OIDC, url: "https://app.example.test/api/ai-gateway/status?model=anthropic/claude-sonnet-5&prompt=hello" });
  ok("a model and a prompt in the query change nothing: the same single credits read, no body", r.fetches.length === 1 && r.fetches[0].url.endsWith("/v1/credits") && r.fetches[0].init.body === undefined); }
ok("the route exports GET alone (no POST, no PUT): nothing to send a prompt to", typeof R.GET === "function" && ["POST", "PUT", "PATCH", "DELETE"].every((m) => !(m in R)), Object.keys(R));
const SRC = readFileSync(join(ROOT, "app/api/ai-gateway/status/route.ts"), "utf8");
const CODE = SRC.replace(/\/\/.*$/gm, "");
ok("the route reads no body, no query, no form", !/\b(req|request)\.(json|text|formData|arrayBuffer|blob)\s*\(|searchParams|nextUrl/.test(CODE));
ok("the route imports only gatewayStatus, oidcTokenVia and spendPaused from lib/aiGateway", /import \{ gatewayStatus, oidcTokenVia, spendPaused \} from "@\/lib\/aiGateway";/.test(SRC) && !/chatJson|imageEdit|imageGenerate/.test(CODE));
ok("the route gates on ownerFromRequest (is_owner()), never adminFromRequest", /ownerFromRequest\(req\)/.test(CODE) && !/adminFromRequest/.test(CODE));
ok("the route takes the token from lib/vercelOidc's platformOidcToken, and @vercel/oidc is gone (its CLI-refresh dependencies brought a critical advisory, CI #1009)", /import \{ platformOidcToken \} from "@\/lib\/vercelOidc";/.test(SRC) && /oidcTokenVia\(\(\) => platformOidcToken\(\) \?\? ""\)/.test(CODE)
  && !/@vercel\/oidc|@vercel\/cli-exec|"execa"|"cross-spawn"/.test(readFileSync(join(ROOT, "package.json"), "utf8")) && !/node_modules\/@vercel\/oidc"/.test(readFileSync(join(ROOT, "package-lock.json"), "utf8")));
ok("the route's code never names x-vercel-oidc-token, reads no request header itself and no VERCEL_OIDC_TOKEN", !/x-vercel-oidc-token/i.test(CODE) && !/headers\.get\s*\(|req\.headers|request\.headers/.test(CODE) && !/VERCEL_OIDC_TOKEN/.test(CODE));
const GW = readFileSync(join(ROOT, "lib/aiGateway.ts"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
ok("lib/aiGateway's code never names x-vercel-oidc-token and never reads process.env.VERCEL_OIDC_TOKEN", !/x-vercel-oidc-token/i.test(GW) && !/process\.env\.VERCEL_OIDC_TOKEN/.test(GW));
ok("the route's header says paid inference needs its own approved release with a database-backed reservation ledger", /Paid inference requires a separate,\s*\n?\/\/\s*approved release with a database-backed reservation ledger/.test(SRC));

// ── 6. what reaches paid inference: exactly one owner-only route, through the database ledger ───────────────────────
// (gw-images, 2026-12-16) The image-edit route is the one door to paid inference; chatJson and imageGenerate stay
// unreachable. Every importer of lib/aiGateway is named here, and only the image-edit route may call imageEdit.
function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx|js|mjs)$/.test(n)) out.push(p);
  }
  return out;
}
const appFiles = walk(join(ROOT, "app")).concat(walk(join(ROOT, "lib")).filter((p) => !p.endsWith("lib/aiGateway.ts")), walk(join(ROOT, "components")));
const importers = appFiles.filter((p) => /from\s+["'](?:@\/lib\/|\.\.?\/(?:\.\.\/)*(?:lib\/)?)aiGateway["']/.test(readFileSync(p, "utf8"))).map((p) => p.slice(ROOT.length + 1));
ok("lib/aiGateway's importers are exactly: the image-edit, probe and status routes, and lib/aiSpendLedger (its types)",
  JSON.stringify(importers) === JSON.stringify(["app/api/ai-gateway/image-edit/route.ts", "app/api/ai-gateway/probe/route.ts", "app/api/ai-gateway/status/route.ts", "lib/aiSpendLedger.ts"]), importers);
ok("lib/aiSpendLedger imports only types from lib/aiGateway", /import type \{[^}]*\} from "\.\/aiGateway";/.test(readFileSync(join(ROOT, "lib/aiSpendLedger.ts"), "utf8")));
const paid = appFiles.filter((p) => { const t = readFileSync(p, "utf8").replace(/\/\/.*$/gm, ""); return /\b(chatJson|imageEdit|imageGenerate)\s*\(/.test(t) || /ai-gateway\.vercel\.sh\/v1\/(chat|images|embeddings|completions)/.test(t); }).map((p) => p.slice(ROOT.length + 1));
ok("the only call of a paid gateway function is the studio's gateway provider calling what it is handed (imageEdit / chat)", JSON.stringify(paid) === JSON.stringify(["lib/designStudio/gatewayProvider.ts"])
  && !/from\s+["'][^"']*aiGateway["']/.test(readFileSync(join(ROOT, "lib/designStudio/gatewayProvider.ts"), "utf8")), paid);
ok("…and the one route that hands it a paid function is the image-edit route, which hands it imageEdit alone (never chatJson or imageGenerate)",
  appFiles.filter((p) => /gatewayProvider\(\{[^}]*\b(imageEdit|chat)\b/.test(readFileSync(p, "utf8"))).map((p) => p.slice(ROOT.length + 1)).join() === "app/api/ai-gateway/image-edit/route.ts"
  && !/\b(chatJson|imageGenerate)\b/.test(readFileSync(join(ROOT, "app/api/ai-gateway/image-edit/route.ts"), "utf8").replace(/\/\/.*$/gm, "")));
{ const IE = readFileSync(join(ROOT, "app/api/ai-gateway/image-edit/route.ts"), "utf8").replace(/\/\/.*$/gm, "");
  ok("the image-edit route gates on adminFromRequest (owner or admin), checks the kill switch before reading the body, and reserves through the database ledger (dbReserver)",
    /adminFromRequest\(req\)/.test(IE) && IE.indexOf("spendPaused(") < IE.indexOf("req.json()") && /dbReserver\(supabaseAdmin, tenant, me\.id\)/.test(IE) && /governed\(/.test(IE));
  ok("…and it never writes a published picture or a link: no vision_plan_images insert/update, no vision_shares",
    !/from\("vision_plan_images"\)\s*\.(insert|update|upsert|delete)/.test(IE) && !/vision_shares|vision_share_publish/.test(IE)); }

// ── 7. oidcTokenVia on its own ───────────────────────────────────────────────────────────────────────────────────
const G = load("lib/aiGateway.ts");
ok("oidcTokenVia: the getter's token trimmed; a throw, a blank or a non-string is null", (await G.oidcTokenVia(async () => " a ")) === "a" && (await G.oidcTokenVia(() => "b")) === "b"
  && (await G.oidcTokenVia(async () => { throw new Error(`no ${OIDC}`); })) === null && (await G.oidcTokenVia(async () => "  ")) === null && (await G.oidcTokenVia(async () => undefined)) === null);
ok("oidcTokenVia takes no request: its only argument is the getter", G.oidcTokenVia.length === 1);

// ── 8. lib/vercelOidc on its own: the platform's token, never the caller's ─────────────────────────────────────────────
const V = load("lib/vercelOidc.ts"), VS = readFileSync(join(ROOT, "lib/vercelOidc.ts"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const ctx = (h) => { globalThis[Symbol.for("@vercel/request-context")] = h === null ? undefined : { get: () => ({ headers: h }) }; };
const ENVTOK = jwt({ made_up: "env-tok" });
ctx({ "x-vercel-oidc-token": ` ${OIDC} ` });
ok("platformOidcToken: the request context's token, trimmed, ahead of the environment's", V.platformOidcToken({ VERCEL_OIDC_TOKEN: ENVTOK, VERCEL_ENV: "preview" }) === OIDC);
ctx({}); ok("…the function's VERCEL_OIDC_TOKEN when the context has none", V.platformOidcToken({ VERCEL_OIDC_TOKEN: ENVTOK, VERCEL_ENV: "preview" }) === ENVTOK);
ctx(null); ok("…null with neither, or a blank one", V.platformOidcToken({}) === null && V.platformOidcToken({ VERCEL_OIDC_TOKEN: "  " }) === null);
globalThis[Symbol.for("@vercel/request-context")] = { get: () => { throw new Error("boom"); } };
ok("…and a context that throws is no token, not an error", V.platformOidcToken({}) === null);
globalThis[Symbol.for("@vercel/request-context")] = undefined;
ok("lib/vercelOidc takes no Request and reads no request header: only the platform's context and its own environment", !/\bRequest\b|headers\.get\s*\(|req\.|request\./.test(VS) && V.platformOidcToken.length <= 1);

ok("nothing logged carried a token", !logs.some(leaks));
console.log(`AI GATEWAY STATUS ROUTE (app/api/ai-gateway/status, stand-in gateway): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
