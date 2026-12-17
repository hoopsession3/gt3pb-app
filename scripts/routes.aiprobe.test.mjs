// THE AUTOMATED AI CONNECTION CHECK, RUN (gw-images, 2026-12-16). app/api/ai-gateway/probe (the half-hourly production
// check's, with HEALTH_PROBE_SECRET) and app/api/ai-gateway/last (Settings › AI › AI connection, owners only), compiled
// from their TypeScript and called as Next calls them. Real: the routes, lib/aiGateway's gatewayStatus, lib/vercelOidc,
// lib/aiGatewayProbe, lib/webhookSignature. Stood in for: the database (ops_heartbeat row 2, in memory), alerts (recorded),
// who is signed in, and the gateway (a recording fetch). Every token and secret is made up.
import { routeLoader, NextResponseShim } from "./fixtures/moneyWorld.mjs";

let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → ${JSON.stringify(got)?.slice(0, 400)}` : "")); } };
const SECRET = "made-up-probe-secret-5d1e";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const NOW = Math.floor(Date.now() / 1000);
const jwt = (over = {}) => [b64({ typ: "JWT", alg: "RS256", kid: "made-up" }), b64({ iss: "https://oidc.vercel.com/gt-3-pb", aud: "https://vercel.com/gt-3-pb", sub: "owner:gt-3-pb:project:gt3pb-app:environment:production", iat: NOW - 60, nbf: NOW - 60, exp: NOW + 7000, owner: "gt-3-pb", owner_id: "team_5q7q7djybH1FRHPVUGmEPdhS", project: "gt3pb-app", project_id: "prj_rB31OX5imDPpkfhUqButrvAQZHTy", environment: "production", ...over }), "c2ln"].join(".");
const TOK = jwt();

let row = null, alerts = [], upserts = [];
const db = {
  from: (t) => ({
    upsert: async (r) => { upserts.push({ t, r }); if (t === "ops_heartbeat" && r.id === 2) row = { seen_at: r.seen_at, source: r.source }; return { error: null }; },
    select: () => ({ eq: (k, v) => ({ maybeSingle: async () => ({ data: t === "ops_heartbeat" && k === "id" && v === 2 ? row : null, error: null }) }) }),
  }),
};
const apiAuth = {
  userFromRequest: async (req) => (/^Bearer (owner|admin|member)$/.test(req.headers.get("authorization") || "") ? { id: "u", email: null } : null),
  ownerFromRequest: async (req) => req.headers.get("authorization") === "Bearer owner",
  adminFromRequest: async (req) => /^Bearer (owner|admin)$/.test(req.headers.get("authorization") || ""),
  tenantFromRequest: async () => "00000000-0000-0000-0000-000000000001",
};
const load = routeLoader({
  "next/server": { NextResponse: NextResponseShim },
  "@/lib/supabaseAdmin": { supabaseAdmin: db },
  "@/lib/apiAuth": apiAuth,
  "@/lib/serverAlerts": { raiseAlert: async (a) => { alerts.push(a); }, raiseAlertOnce: async (a) => { alerts.push(a); return true; } },
  "@/lib/errorIntake": { fileError: async () => {} },
});
const P = load("app/api/ai-gateway/probe/route.ts"), LAST = load("app/api/ai-gateway/last/route.ts"), F = load("lib/aiGatewayProbe.ts");
const realFetch = globalThis.fetch;
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function probe({ sent = SECRET, site = SECRET, env = "production", token = TOK, gw = json(200, { balance: "12.50" }) } = {}) {
  alerts = []; upserts = [];
  if (site === undefined) delete process.env.HEALTH_PROBE_SECRET; else process.env.HEALTH_PROBE_SECRET = site;
  process.env.VERCEL_ENV = env; delete process.env.VERCEL_DEPLOYMENT_ID;
  globalThis[Symbol.for("@vercel/request-context")] = { get: () => ({ headers: token ? { "x-vercel-oidc-token": token } : {} }) };
  const calls = []; globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return typeof gw === "function" ? gw() : gw.clone(); };
  let res; try { res = await P.GET(new Request("https://app.example.test/api/ai-gateway/probe", { headers: sent ? { "x-health-probe": sent } : {} })); } finally { globalThis.fetch = realFetch; }
  const text = await res.text(); let body = null; try { body = JSON.parse(text); } catch { /* */ }
  return { status: res.status, body, text, calls };
}

// ── the probe: fail closed on who asks ───────────────────────────────────────────────────────────────────────────────
{ const r = await probe({ sent: null }); ok("no probe header → 403, no gateway call, nothing kept", r.status === 403 && r.calls.length === 0 && upserts.length === 0); }
{ const r = await probe({ sent: "wrong" }); ok("a wrong secret → 403, nothing read or kept", r.status === 403 && r.calls.length === 0 && upserts.length === 0); }
{ const r = await probe({ site: undefined, sent: "anything" }); ok("no secret set on the site → 403 (fail closed, unlike /api/health)", r.status === 403 && r.calls.length === 0); }
{ const r = await probe({ site: "", sent: "" }); ok("an empty secret on both sides → 403", r.status === 403); }
{ const r = await probe({ env: "preview" }); ok("a preview deployment → answers, but asks no gateway and writes no production row", r.status === 200 && r.body.pass === null && r.calls.length === 0 && upserts.length === 0, r.body); }

// ── the probe: the check ─────────────────────────────────────────────────────────────────────────────────────────────
{ const r = await probe();
  ok("pass: one GET of /v1/credits with the platform's claim-bound token", r.calls.length === 1 && r.calls[0].url === "https://ai-gateway.vercel.sh/v1/credits" && r.calls[0].init.method === "GET" && new Headers(r.calls[0].init.headers).get("authorization") === `Bearer ${TOK}`);
  ok("…kept in ops_heartbeat row 2 as ai-gateway:pass with the time; no alert", row?.source === "ai-gateway:pass" && Date.parse(row.seen_at) > Date.now() - 60_000 && alerts.length === 0, row);
  ok("…the answer is { ok, pass, at } — no balance, no token", JSON.stringify(Object.keys(r.body).sort()) === JSON.stringify(["at", "ok", "pass"]) && r.body.pass === true && !r.text.includes("12.5") && !r.text.includes(TOK)); }
{ const r = await probe({ gw: json(401, { error: `bad token ${TOK}` }) });
  ok("the gateway refuses → pass false, kept as ai-gateway:fail, one alert raised (kind ai_gateway_identity)", r.body.pass === false && row.source === "ai-gateway:fail" && alerts.length === 1 && alerts[0].kind === "ai_gateway_identity" && /HTTP 401/.test(alerts[0].body), { b: r.body, alerts });
  ok("…and neither the answer nor the alert carries the token or the gateway's words", !r.text.includes(TOK) && !JSON.stringify(alerts).includes(TOK) && !/bad token/.test(JSON.stringify(alerts) + r.text)); }
{ const r = await probe({ token: jwt({ project_id: "prj_other" }) });
  ok("a token that doesn't bind to this project → no gateway call, fail kept, alert says no workload identity", r.calls.length === 0 && r.body.pass === false && row.source === "ai-gateway:fail" && /no workload identity/.test(alerts[0]?.body ?? ""), { calls: r.calls.length, alerts }); }
{ const r = await probe({ gw: () => { throw new TypeError("fetch failed"); } });
  ok("the gateway unreachable → fail kept and alerted, the probe still answers 200", r.status === 200 && r.body.pass === false && alerts.length === 1); }

// ── Settings › AI › AI connection (owners, read-only) ────────────────────────────────────────────────────────────────
const last = async (who) => { const res = await LAST.GET(new Request("https://app.example.test/api/ai-gateway/last", { headers: who ? { authorization: `Bearer ${who}` } : {} })); return { status: res.status, body: await res.json() }; };
ok("signed out → 401; crew (not an owner or admin) → 403", (await last(null)).status === 401 && (await last("member")).status === 403);
row = { seen_at: new Date().toISOString(), source: "ai-gateway:pass" };
{ const r = await last("owner"); const a = await last("admin"); ok("an owner or an admin: { checked, pass, at, stale } — yes and a time", a.status === 200 && r.status === 200 && r.body.checked === true && r.body.pass === true && r.body.stale === false && r.body.at === row.seen_at
  && JSON.stringify(Object.keys(r.body).sort()) === JSON.stringify(["at", "checked", "ok", "pass", "stale"]), r.body); }
row = { seen_at: new Date(Date.now() - 3 * 3_600_000).toISOString(), source: "ai-gateway:fail" };
{ const r = await last("owner"); ok("a failed check three hours ago → pass false, stale", r.body.pass === false && r.body.stale === true); }
row = null;
{ const r = await last("owner"); ok("never checked → checked false, pass null", r.body.checked === false && r.body.pass === null && r.body.at === null); }
ok("probeFact ignores a row it didn't write (another source) as not checked", F.probeFact({ seen_at: new Date().toISOString(), source: "health" }).checked === false);

console.log(`AI CONNECTION CHECK (app/api/ai-gateway/probe + last): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
