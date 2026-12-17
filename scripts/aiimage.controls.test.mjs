// AI IMAGE EDITING — THE EXPENDITURE CONTROLS, PROVED (gw-images, 2026-12-16). lib/aiGateway's imageEdit and the owner-only
// route app/api/ai-gateway/image-edit, against the REAL ledger: every migration loaded into Postgres (PGlite), 0483's
// ai_spend_reserve / settle / release / sweep called through lib/aiSpendLedger exactly as the server calls them. Stood in
// for: the gateway (a recording fetch — no network, no spend), who is signed in (lib/apiAuth), and alerts (recorded).
// Every token is made up.
//
// What it holds the code to:
//   cap reached → refused before dispatch (the $5 total and the $1 gvl-correction sub-cap, and no cap at all);
//   two requests at once → exactly one dispatch; a retry or another model → its own reservation;
//   a gateway 5xx, a timeout or a network failure after sending → settled at the worst case; a 4xx → released;
//   a report above the hold → recorded AT the hold (the per-call cap), the report kept and flagged, raised as an alert;
//   an unapproved opportunity (no cap row: a variant of gvl-correction, 'none') → refused before dispatch;
//   paused (AI_SPEND_PAUSED not exactly "false") → refused before anything is read, reserved or sent;
//   the route: owners and admins only, the allow-list, concept pictures only, the result a NEW draft (never a published picture).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { fullSchema } from "./fixtures/schema.full.mjs";
import { routeLoader, NextResponseShim } from "./fixtures/moneyWorld.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → ${JSON.stringify(got)?.slice(0, 400)}` : "")); } };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e; } };
const T1 = "00000000-0000-0000-0000-000000000001";
const OWNER = "0c46e000-0000-4000-8000-0000000000c1";

// a real 96×64 PNG (scripts/db.ims9pictures.test.mjs's), the gateway's answer and the stored source
const PNG = readFileSync(join(ROOT, "scripts/db.ims9pictures.test.mjs"), "utf8").match(/const PNG = "(data:image\/png;base64,[^"]+)"/)[1];
const PNG_B64 = PNG.slice(PNG.indexOf(",") + 1);

// ── the real ledger, in Postgres ─────────────────────────────────────────────────────────────────────────────────
const db = await fullSchema({});
const q = async (s, p) => (await db.query(s, p)).rows, q1 = async (s, p) => (await q(s, p))[0];
await q(`insert into auth.users (id, email) values ($1, 'owner-c1@example.test')`, [OWNER]);
await q(`update public.profiles set role = 'owner', tenant_id = $2 where id = $1`, [OWNER, T1]);
const plan = await q1(`select id from public.vision_plans where tenant_id = $1 order by phase limit 1`, [T1]);
const concept = (await q1(`insert into public.vision_plan_images (tenant_id, plan_id, kind, label, data_url) values ($1, $2, 'concept', 'GVL concept 1', $3) returning id`, [T1, plan.id, PNG])).id;
const photo = (await q1(`insert into public.vision_plan_images (tenant_id, plan_id, kind, label, data_url) values ($1, $2, 'photo', 'The partner''s room', $3) returning id`, [T1, plan.id, PNG])).id;

/** supabase-js's rpc, over PGlite: named arguments, { data, error } with Postgres's code. */
async function rpc(fn, args) {
  const names = Object.keys(args);
  try {
    const r = await db.query(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as v`, names.map((n) => args[n]));
    return { data: r.rows[0]?.v ?? null, error: null };
  } catch (e) { return { data: null, error: { code: e.code, message: e.message } }; }
}
const rpcDb = { rpc };
const holds = () => q(`select id, status, reserved_cents::float8 r, actual_cents::float8 a, reported_cents::float8 rep, over_reserved o, opportunity, model, reason from public.ai_spend_reservations order by created_at, id`);
const reset = async () => { await q(`delete from public.vision_plan_image_drafts`); await q(`delete from public.ai_spend_reservations`); };
const spend = async (opportunity, cents, model = "bfl/flux-kontext-pro") => q(`insert into public.ai_spend_reservations (tenant_id, status, reserved_cents, actual_cents, entity, opportunity, capability, model, operation, closed_at)
  values ($1::uuid, 'settled', $2, $2, $3, $4, 'concept_image_edit', $5, 'image_edit', now())`, [T1, cents, T1, opportunity, model]);

// ── lib/aiGateway with the database ledger ───────────────────────────────────────────────────────────────────────
const shims = {
  "next/server": { NextResponse: NextResponseShim },
};
let alerts = [];
const apiAuth = {
  userFromRequest: async (req) => (/^Bearer (owner|admin|member)$/.test(req.headers.get("authorization") || "") ? { id: OWNER, email: null } : null),
  ownerFromRequest: async (req) => req.headers.get("authorization") === "Bearer owner",
  adminFromRequest: async (req) => /^Bearer (owner|admin)$/.test(req.headers.get("authorization") || ""),
  tenantFromRequest: async () => T1,
};
// supabaseAdmin as the route uses it: rpc, and from(table).select().eq().maybeSingle() / .insert().select().single()
function fromTable(table) {
  const where = []; let cols = "*", row = null;
  const b = {
    select(c) { cols = c; return b; },
    eq(k, v) { where.push([k, v]); return b; },
    insert(r) { row = r; return b; },
    async maybeSingle() {
      try {
        const r = await q(`select ${cols} from public.${table} where ${where.map(([k], i) => `${k} = $${i + 1}`).join(" and ")} limit 1`, where.map(([, v]) => v));
        return { data: r[0] ?? null, error: null };
      } catch (e) { return { data: null, error: { code: e.code, message: e.message } }; }
    },
    async single() {
      const keys = Object.keys(row);
      try {
        const r = await q(`insert into public.${table} (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning ${cols}`, keys.map((k) => row[k]));
        inserted.push({ table, row }); return { data: r[0], error: null };
      } catch (e) { return { data: null, error: { code: e.code, message: e.message } }; }
    },
  };
  return b;
}
let inserted = [];
const admin = { rpc, from: (t) => fromTable(t) };
Object.assign(shims, {
  "@/lib/apiAuth": apiAuth,
  "@/lib/supabaseAdmin": { supabaseAdmin: admin },
  "@/lib/serverAlerts": { raiseAlert: async (a) => { alerts.push(a); }, raiseAlertOnce: async (a) => { alerts.push(a); return true; } },
  "@/lib/errorIntake": { fileError: async () => {} },
});
const load = routeLoader(shims);
shims["../errorMessage"] = load("lib/errorMessage.ts");   // lib/designStudio/inference reaches up a folder; this loader follows ./ and @/ only
const G = load("lib/aiGateway.ts");
const L = load("lib/aiSpendLedger.ts");
const R = load("app/api/ai-gateway/image-edit/route.ts");
const I = load("lib/designStudio/inference.ts"), GP = load("lib/designStudio/gatewayProvider.ts");

// the platform's claim-bound workload identity (lib/vercelOidc), made up and unsigned
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const NOW = Math.floor(Date.now() / 1000);
const TOK = [b64({ typ: "JWT", alg: "RS256", kid: "made-up" }), b64({ iss: "https://oidc.vercel.com/gt-3-pb", aud: "https://vercel.com/gt-3-pb", sub: "owner:gt-3-pb:project:gt3pb-app:environment:production", iat: NOW - 60, nbf: NOW - 60, exp: NOW + 7000, owner: "gt-3-pb", owner_id: "team_5q7q7djybH1FRHPVUGmEPdhS", project: "gt3pb-app", project_id: "prj_rB31OX5imDPpkfhUqButrvAQZHTy", environment: "production" }), "c2ln"].join(".");
const LIVE = { AI_SPEND_PAUSED: "false", VERCEL_ENV: "production", VERCEL_OIDC_TOKEN: TOK };
const TAGS = { entity: T1, opportunity: "gvl-correction", capability: "concept_image_edit" };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const picture = (usage) => json(200, { data: [{ b64_json: PNG_B64 }], ...(usage ? { usage } : {}) });
function gateway(answer, { delayMs = 0 } = {}) {
  const calls = [];
  const f = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body), auth: init.headers.authorization }); if (delayMs) await new Promise((r) => setTimeout(r, delayMs)); return typeof answer === "function" ? answer(calls.length) : answer.clone(); };
  f.calls = calls; return f;
}
const edit = (model, f, { opportunity = "gvl-correction", env = LIVE } = {}) =>
  G.imageEdit({ model, instruction: "Make the counter walnut, keep everything else", source: PNG, tags: { ...TAGS, opportunity } }, { reserver: L.dbReserver(rpcDb, T1, OWNER), fetch: f, env });

// ── 1. paused: refused before anything ──────────────────────────────────────────────────────────────────────────────
for (const v of [undefined, "", "true", "False", " false"]) {
  await reset(); const f = gateway(picture());
  const e = await rejects(edit("bfl/flux-kontext-pro", f, { env: { ...LIVE, AI_SPEND_PAUSED: v } }));
  ok(`paused (${JSON.stringify(v ?? "unset")}) → PausedError, no reservation row, no request`, e instanceof G.PausedError && f.calls.length === 0 && (await holds()).length === 0); }

// ── 2. caps: refused before dispatch ────────────────────────────────────────────────────────────────────────────────
{ await reset(); await q(`update public.ai_spend_caps set cap_cents = 500 where scope = 'opportunity:image-eval'`);   // the TOTAL decides here
  await spend("image-eval", 455);
  const f = gateway(picture());
  const e = await rejects(edit("openai/gpt-image-2", f, { opportunity: "image-eval" }));
  ok("the $5 cap: 455¢ spent + a 50¢ hold (gpt-image-2 holds the per-call cap) → refused (cap), nothing sent, nothing held", e instanceof G.NoReservationError && /ai_spend_cap/.test(e.message) && f.calls.length === 0 && (await holds()).length === 1, { e: e?.message, n: f.calls.length });
  const ok4 = await edit("bfl/flux-kontext-pro", f, { opportunity: "image-eval" });
  ok("…while a 4¢ edit still fits (459 ≤ 500) and is sent once", ok4.actualCents === 4 && f.calls.length === 1);
  await spend("image-eval", 38);
  ok("…and at 497¢ even 4¢ more would pass the cap: refused, no request", /ai_spend_cap/.test((await rejects(edit("bfl/flux-kontext-pro", f, { opportunity: "image-eval" })))?.message ?? "") && f.calls.length === 1);
  await q(`update public.ai_spend_caps set cap_cents = 400 where scope = 'opportunity:image-eval'`); }
{ await reset(); await spend("image-eval", 380);
  const f = gateway(picture());
  ok("the image-eval sub-cap ($4): 380¢ + a 50¢ hold → refused although the total has room", /ai_spend_cap/.test((await rejects(edit("openai/gpt-image-2", f, { opportunity: "image-eval" })))?.message ?? "") && f.calls.length === 0); }
// THE REVIEW'S BYPASS (2026-12-17): a variant of an approved tag, another tag, or none is NOT an opportunity with room — no cap row, no spend.
for (const v of ["gvl-correction-2", "gvl-correction.", "none", "evaluation", "GVL-correction", "gvl_correction"]) {
  await reset(); await spend("gvl-correction", 97);
  const f = gateway(picture());
  const e = await rejects(edit("bfl/flux-kontext-pro", f, { opportunity: v }));
  ok(`an unapproved opportunity ${JSON.stringify(v)} → refused (no cap row / not a tag), nothing sent or held`, e instanceof G.NoReservationError && /ai_spend_no_cap|PT422|short id|ai_spend_unavailable/.test(e.message) && f.calls.length === 0 && (await holds()).length === 1, e?.message); }
{ await reset(); await spend("gvl-correction", 97);
  const f = gateway(picture());
  const e = await rejects(edit("bfl/flux-kontext-pro", f));
  ok("the $1 gvl-correction sub-cap: 97¢ spent + 4¢ → refused although the $5 total has room", e instanceof G.NoReservationError && /ai_spend_cap/.test(e.message) && f.calls.length === 0, e?.message);
  const other = await edit("bfl/flux-kontext-pro", f, { opportunity: "image-eval" });
  ok("…another opportunity is held only to the total", other.actualCents === 4 && f.calls.length === 1);
  const held = await q1(`select coalesce(sum(case status when 'held' then reserved_cents when 'settled' then actual_cents end), 0)::float8 n from public.ai_spend_reservations where opportunity = 'gvl-correction'`);
  ok("…and gvl-correction never passes 100¢", held.n <= 100, held); }
{ await reset(); await q(`update public.ai_spend_caps set scope = 'opportunity:parked' where scope = 'total'`);
  const f = gateway(picture());
  const e = await rejects(edit("bfl/flux-kontext-pro", f, { opportunity: "image-eval" }));
  ok("no total cap set → refused (default deny), nothing sent", /ai_spend_no_cap/.test(e?.message ?? "") && f.calls.length === 0, e?.message);
  await q(`update public.ai_spend_caps set scope = 'total' where scope = 'opportunity:parked'`); }
{ await reset(); const f = gateway(picture());
  ok("a worst case above 500¢ can't be held at all (the ledger refuses it)", /PT422|worst case/.test((await rpc("ai_spend_reserve", { p_tenant: T1, p_worst_cents: 501, p_entity: T1, p_opportunity: "image-eval", p_capability: "c", p_model: "m/x", p_operation: "image_edit", p_by: OWNER })).error?.code ?? "") && f.calls.length === 0); }

// ── 2b. the per-call cap (governed's capped ledger, through the studio's gateway provider) ────────────────────────────
{ await reset(); const f = gateway(picture());
  const viaStudio = (model, capCents) => I.governed(GP.gatewayProvider({ imageEdit: G.imageEdit, spendPaused: G.spendPaused, env: LIVE, fetch: f }), L.dbReserver(rpcDb, T1, OWNER),
    { capability: "concept_render", tags: { entity: T1, opportunity: "image-eval", capability: "concept_render", operation: "image_edit" }, input: { revisionHash: "ab".repeat(32), camera: null, sourceRefs: [], prompt: "Make the counter walnut", sourceDataUrl: PNG, model } }, { capCents });
  const r = await viaStudio("openai/gpt-image-2", 10);
  ok("a call whose hold (50¢) is over the per-call cap (10¢) → refused before the ledger is asked, nothing sent", !r.ok && r.code === "no_reservation" && /over the 10¢ cap/.test(r.reason) && f.calls.length === 0 && (await holds()).length === 0, r);
  const r2 = await viaStudio("bfl/flux-kontext-pro", 10);
  ok("…under it, the studio's door makes ONE hold (the gateway's own worst case, 4¢) and one request", r2.ok && f.calls.length === 1 && (await holds()).length === 1 && (await holds())[0].r === 4 && r2.output.promptHash.length === 64, r2);
  const r3 = await I.governed(GP.gatewayProvider({ spendPaused: G.spendPaused, env: LIVE, fetch: f }), L.dbReserver(rpcDb, T1, OWNER),
    { capability: "concept_render", tags: { entity: T1, opportunity: "image-eval", capability: "concept_render", operation: "image_edit" }, input: { revisionHash: "ab".repeat(32), camera: null, sourceRefs: [], prompt: "x" } });
  ok("…a concept picture without imageEdit handed in, or without a source, is refused as before (PR #152's rule), nothing sent", !r3.ok && f.calls.length === 1, r3); }

// ── 3. one in flight: two at once → one dispatch ─────────────────────────────────────────────────────────────────────
{ await reset(); const f = gateway(picture(), { delayMs: 30 });
  const [a, b] = await Promise.allSettled([edit("bfl/flux-kontext-pro", f, { opportunity: "image-eval" }), edit("bfl/flux-kontext-pro", f, { opportunity: "image-eval" })]);
  const refused = [a, b].filter((x) => x.status === "rejected");
  ok("two edits at once → exactly ONE request to the gateway", f.calls.length === 1, f.calls.length);
  ok("…the other refused before dispatch as in flight", refused.length === 1 && /ai_spend_in_flight/.test(refused[0].reason?.message ?? ""), refused.map((x) => x.reason?.message));
  ok("…and the ledger holds one settled row, no hold left", JSON.stringify((await holds()).map((h) => h.status)) === JSON.stringify(["settled"])); }
{ await reset(); const r1 = await rpc("ai_spend_reserve", { p_tenant: T1, p_worst_cents: 4, p_entity: T1, p_opportunity: "image-eval", p_capability: "c", p_model: "m/x", p_operation: "image_edit", p_by: OWNER });
  let viaIndex = null; try { await q(`insert into public.ai_spend_reservations (tenant_id, reserved_cents, entity, opportunity, capability, model, operation) values ($1::uuid, 4, $2, 'e', 'c', 'm/x', 'image_edit')`, [T1, T1]); } catch (e) { viaIndex = e.code; }
  ok("one in flight is the database's rule too: a second held row breaks the unique index (23505), whoever writes it", !r1.error && viaIndex === "23505", { r1: r1.error, viaIndex }); }

// ── 4. retries and fallbacks: each its own reservation ───────────────────────────────────────────────────────────────
{ await reset(); const f = gateway((n) => (n === 1 ? json(503, { type: "upstream" }) : picture()));
  const e = await rejects(edit("bfl/flux-kontext-pro", f, { opportunity: "image-eval" }));
  const again = await edit("bfl/flux-kontext-pro", f, { opportunity: "image-eval" });
  const other = await edit("openai/gpt-image-2", gateway(picture({ input_tokens: 2000, output_tokens: 1100 })), { opportunity: "image-eval" });
  const h = await holds();
  ok("no automatic retry: a 503 is one request, and the error says so", e?.status === 503 && f.calls.length === 2);
  ok("a retry is a NEW reservation (a different id), and a fallback to another model is a third", h.length === 3 && new Set([again.reservationId, other.reservationId]).size === 2 && h.every((x) => x.status === "settled"), h);
  ok("…each attributed to its model", h.map((x) => x.model).join() === "bfl/flux-kontext-pro,bfl/flux-kontext-pro,openai/gpt-image-2"); }

// ── 5. failures after dispatch: settled at the worst case; a refusal: released ───────────────────────────────────────
for (const [name, f, want] of [
  ["a gateway 500", gateway(json(500, { type: "internal" })), "http"],
  ["a gateway 502", gateway(json(502, {})), "http"],
  ["a timeout after sending", Object.assign(async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); }, { calls: [] }), "timeout"],
  ["a gateway 408 (its own timeout)", gateway(json(408, {})), "http"],
  ["a network failure after sending", Object.assign(async () => { throw new TypeError("fetch failed"); }, { calls: [] }), "network"],
]) {
  await reset();
  const e = await rejects(edit("openai/gpt-image-2", f, { opportunity: "image-eval" }));
  const h = await holds();
  ok(`${name} → settled at the worst case (50¢), never released`, e?.code === want && h.length === 1 && h[0].status === "settled" && h[0].a === 50 && h[0].r === 50, { code: e?.code, h }); }
{ await reset(); const e = await rejects(edit("openai/gpt-image-2", gateway(json(400, { type: "invalid_request" })), { opportunity: "image-eval" }));
  const h = await holds();
  ok("a 4xx (refused before any work) → released, nothing counted", e?.status === 400 && h.length === 1 && h[0].status === "released" && h[0].a === null, h); }
{ await reset(); const e = await rejects(edit("bfl/flux-kontext-pro", gateway(json(200, { data: [] })), { opportunity: "image-eval" }));
  const h = await holds();
  ok("a 200 without a picture → still settled (it answered, so it may have charged)", e instanceof G.SchemaError && h[0]?.status === "settled" && h[0].a === 4, h); }

// ── 6. a report above the hold: recorded at the hold, flagged, raised ──────────────────────────────────────────────────────────────────────
{ await reset();
  const r = await edit("openai/gpt-image-2", gateway(picture({ input_tokens: 20000, output_tokens: 20000 })), { opportunity: "image-eval" });
  const h = await holds();
  ok("a report above the hold (80¢ against 50¢) → RECORDED at the hold (50¢), the report kept (80¢)", Math.abs(r.reportedCents - 80) < 1e-9 && r.actualCents === 50 && h[0].a === 50 && h[0].rep === 80 && h[0].r === 50, { r, h });
  ok("…flagged: overReserved in the result and over_reserved in the ledger", r.overReserved === true && h[0].o === true);
  await reset();
  const big = await edit("openai/gpt-image-2", gateway(picture({ input_tokens: 1e7, output_tokens: 1e6 })), { opportunity: "image-eval" });
  ok("the review's case: a provider reporting 10M/1M tokens is recorded at 50¢, never 10,000¢", big.actualCents === 50 && (await holds())[0].a === 50 && (await holds())[0].o === true);
  await reset();
  const split = await edit("openai/gpt-image-2", gateway(picture({ input_tokens: 2500, input_tokens_details: { text_tokens: 1000, image_tokens: 1500 }, output_tokens: 1056 })), { opportunity: "image-eval" });
  ok("image-input tokens are priced as images (input_tokens_details): 1000 text at $5/M + 1500 image at $10/M + 1056 out at $30/M = 5.168¢", Math.abs(split.actualCents - 5.168) < 1e-9, split.actualCents);
  await reset();
  const nosplit = await edit("openai/gpt-image-2", gateway(picture({ input_tokens: 2500, output_tokens: 1056 })), { opportunity: "image-eval" });
  ok("…with no split given, every input token is priced at the dearer image rate (5.668¢)", Math.abs(nosplit.actualCents - 5.668) < 1e-9, nosplit.actualCents);
  await reset();
  const neg = await edit("openai/gpt-image-2", gateway(picture({ input_tokens: -5, output_tokens: "NaN" })), { opportunity: "image-eval" });
  ok("negative or non-number usage → the worst case (50¢)", neg.actualCents === 50);
  await reset();
  const r2 = await edit("openai/gpt-image-2", gateway(picture({ input_tokens: 1500, output_tokens: 1056 })), { opportunity: "image-eval" });
  ok("usage within the hold → settled at usage (4.668¢), not flagged", Math.abs(r2.actualCents - (1500 * 1000 + 1056 * 3000) / 1e6) < 1e-9 && r2.overReserved === false); }

// ── 7. an abandoned hold is counted, not forgotten ───────────────────────────────────────────────────────────────────
{ await reset(); await rpc("ai_spend_reserve", { p_tenant: T1, p_worst_cents: 50, p_entity: T1, p_opportunity: "image-eval", p_capability: "c", p_model: "openai/gpt-image-2", p_operation: "image_edit", p_by: OWNER });
  await q(`update public.ai_spend_reservations set created_at = now() - interval '20 minutes'`);
  const n = (await rpc("ai_spend_sweep", {})).data; const h = await holds();
  ok("a hold older than 15 minutes (its function died) → swept: settled at its worst case", n === 1 && h[0].status === "settled" && h[0].a === 50, { n, h });
  // THE SWEEP NEVER SETTLES A CALL STILL RUNNING (the review): its window is longer than any call can live.
  const M = readFileSync(join(ROOT, "supabase/migrations/0483_ai_spend_is_held_before_it_is_spent.sql"), "utf8");
  const sweepMin = Number(M.match(/status = 'held' and created_at < now\(\) - interval '(\d+) minutes'/)?.[1]);
  const RS = readFileSync(join(ROOT, "app/api/ai-gateway/image-edit/route.ts"), "utf8"), GS = readFileSync(join(ROOT, "lib/aiGateway.ts"), "utf8");
  const maxDuration = Number(RS.match(/export const maxDuration = (\d+);/)?.[1]);
  const editTimeout = Number(GS.match(/AbortSignal\.timeout\(d\.timeoutMs \?\? (\d[\d_]*)\)/g)?.map((m) => m.match(/(\d[\d_]*)\)$/)[1].replace(/_/g, "")).sort((a, b) => b - a)[0]);
  ok("the sweep window (15 min) is longer than the route's maxDuration and the gateway's own timeout", sweepMin * 60 > maxDuration && maxDuration * 1000 > editTimeout && sweepMin === 15 && maxDuration === 150, { sweepMin, maxDuration, editTimeout }); }

// ── 8. the route ─────────────────────────────────────────────────────────────────────────────────────────────────────
const realFetch = globalThis.fetch;
async function post(who, body, { paused = "false", gw = picture() } = {}) {
  alerts = []; inserted = []; await q(`delete from public.rate_limit_hits`);   // each case is its own minute
  process.env.AI_SPEND_PAUSED = paused; process.env.VERCEL_ENV = "production"; delete process.env.VERCEL_DEPLOYMENT_ID; delete process.env.AI_GATEWAY_API_KEY;
  globalThis[Symbol.for("@vercel/request-context")] = { get: () => ({ headers: { "x-vercel-oidc-token": TOK } }) };
  const f = gateway(gw); globalThis.fetch = f;
  const headers = { "content-type": "application/json", ...(who ? { authorization: `Bearer ${who}` } : {}) };
  let res; try { res = await R.POST(new Request("https://app.example.test/api/ai-gateway/image-edit", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) })); }
  finally { globalThis.fetch = realFetch; }
  const text = await res.text(); let b = null; try { b = JSON.parse(text); } catch { /* */ }
  return { status: res.status, body: b, text, fetches: f.calls };
}
const GOOD = { imageId: concept, instruction: "Make the counter walnut, keep everything else", model: "bfl/flux-kontext-pro", opportunity: "gvl-correction" };
await reset();
ok("signed out → 401, nothing sent", (await post(null, GOOD)).status === 401);
{ const r = await post("member", GOOD); ok("a crew member (not an owner or admin) → 403, nothing sent or held", r.status === 403 && r.fetches.length === 0 && (await holds()).length === 0); }
{ await reset(); const r = await post("admin", GOOD); ok("an admin of the business may edit (owner/admin)", r.status === 200 && r.fetches.length === 1, r.body); await reset(); }
{ const r = await post("owner", "not json", { paused: "true" });
  ok("paused → 423 before the body is even read; nothing held or sent", r.status === 423 && r.body?.code === "paused" && r.fetches.length === 0 && (await holds()).length === 0, r.body); }
{ const r = await post("owner", { ...GOOD, model: "openai/dall-e-3" }); ok("a model off the allow-list → 400, nothing held", r.status === 400 && (await holds()).length === 0); }
{ const r = await post("owner", { ...GOOD, imageId: photo }); ok("a partner's PHOTO is never sent (no ZDR route) → 422, nothing held or sent", r.status === 422 && r.fetches.length === 0 && (await holds()).length === 0, r.body); }
{ const r = await post("owner", { ...GOOD, opportunity: "" }); ok("an opportunity tag is required → 400", r.status === 400); }
{ await reset(); const r = await post("owner", { ...GOOD, opportunity: "gvl-correction-2" });
  ok("the route: an unapproved opportunity (a variant of gvl-correction) → 403, nothing sent or held", r.status === 403 && r.body?.code === "opportunity" && r.fetches.length === 0 && (await holds()).length === 0, r.body); }
{ await reset(); const r = await post("owner", { ...GOOD, opportunity: "  GVL-Correction " });
  ok("the route normalises the tag: ' GVL-Correction ' is gvl-correction, held to ITS $1 sub-cap", r.status === 200 && (await holds())[0]?.opportunity === "gvl-correction", r.body); await reset(); }
{ const r = await post("owner", GOOD);
  const d = await q1(`select plan_id, source_image_id, kind, provenance, model, prompt_sha256, source_sha256, reservation_id, created_by from public.vision_plan_image_drafts where id = $1`, [r.body?.draftId]);
  const h = await holds();
  ok("an owner's edit → 200, one request, a NEW draft", r.status === 200 && r.body?.ok === true && r.fetches.length === 1 && !!d, r.body);
  ok("…the request carries the attribution tags (business, opportunity, capability, model, operation) and asks no ZDR it can't have",
    JSON.stringify(r.fetches[0].body.providerOptions.gateway.tags) === JSON.stringify([`entity:${T1}`, "opportunity:gvl-correction", "capability:concept_render", "model:bfl/flux-kontext-pro", "operation:image_edit"]) && r.fetches[0].body.providerOptions.gateway.zeroDataRetention === false);
  ok("…authorised with the platform's claim-bound token", r.fetches[0].auth === `Bearer ${TOK}`);
  ok("…the draft: concept, provenance conceptual, linked to its source, model, the instruction's SHA-256, the source's SHA-256 and its reservation",
    d.kind === "concept" && d.provenance === "conceptual" && d.source_image_id === concept && d.plan_id === plan.id && d.model === "bfl/flux-kontext-pro"
    && d.prompt_sha256 === createHash("sha256").update(GOOD.instruction).digest("hex") && d.source_sha256 === createHash("sha256").update(PNG).digest("hex") && d.reservation_id === h[0]?.id && d.created_by === OWNER, { d, h });
  ok("…never an overwrite and never published: the source picture is unchanged, no picture added to the plan, no link touched",
    (await q1(`select data_url from public.vision_plan_images where id = $1`, [concept])).data_url === PNG && (await q1(`select count(*)::int n from public.vision_plan_images where plan_id = $1`, [plan.id])).n === 2
    && inserted.every((i) => i.table === "vision_plan_image_drafts") && r.body.published === false);
  ok("…the answer is the draft's id and what it cost — no picture bytes, no token", !r.text.includes(PNG_B64.slice(0, 40)) && !r.text.includes(TOK) && r.body.costCents === 4 && r.body.reservedCents === 4); }
{ await reset(); await spend("gvl-correction", 97);
  const r = await post("owner", GOOD); ok("the route at the $1 sub-cap → 402, nothing sent", r.status === 402 && r.body?.code === "cap" && r.fetches.length === 0, r.body); }
{ await reset();
  await rpc("ai_spend_reserve", { p_tenant: T1, p_worst_cents: 4, p_entity: T1, p_opportunity: "image-eval", p_capability: "c", p_model: "m/x", p_operation: "image_edit", p_by: OWNER });
  const r = await post("owner", GOOD); ok("the route with another edit in flight → 409, nothing sent", r.status === 409 && r.body?.code === "in_flight" && r.fetches.length === 0, r.body); }
{ await reset(); const r = await post("owner", { ...GOOD, model: "openai/gpt-image-2" }, { gw: picture({ input_tokens: 20000, output_tokens: 20000 }) });
  ok("the route, actual > reserved → kept, flagged in the answer, and an alert raised", r.status === 200 && r.body.overReserved === true && alerts.some((a) => a.kind === "ai_spend_over_reserved"), { b: r.body, alerts }); }
{ await reset(); const r = await post("owner", GOOD, { gw: json(500, {}) });
  const h = await holds(); ok("the route, a gateway 500 → 502, settled at the worst case, no draft", r.status === 502 && h[0]?.status === "settled" && h[0].a === 4 && inserted.length === 0, { s: r.status, h }); }

console.log(`AI IMAGE EDITING — SPEND CONTROLS (lib/aiGateway + 0483's ledger + the image-edit route): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
