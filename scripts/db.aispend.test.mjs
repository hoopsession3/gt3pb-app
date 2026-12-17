// 0483 — AI SPEND IS HELD BEFORE IT IS SPENT (in Postgres, through the real doors and grants). The ledger's functions are
// the server's alone; owners read their own business's rows and nobody signed in writes them; a draft picture is the
// business's own, names its settled reservation, is never changed and never reaches a link; the identity watchdog says a
// silent check once; a second run of 0483 changes nothing.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { fullSchema } from "./fixtures/schema.full.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const M = readFileSync(join(ROOT, "supabase/migrations/0483_ai_spend_is_held_before_it_is_spent.sql"), "utf8");
let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → ${JSON.stringify(got)?.slice(0, 400)}` : "")); } };
const T1 = "00000000-0000-0000-0000-000000000001", T2 = "0c46e000-0000-4000-8000-0000000000d2";
const OWNER = "0c46e000-0000-4000-8000-0000000000d1", ADMIN = "0c46e000-0000-4000-8000-0000000000d3", CREW = "0c46e000-0000-4000-8000-0000000000d4", OTHER = "0c46e000-0000-4000-8000-0000000000d5";
const PNG = readFileSync(join(ROOT, "scripts/db.ims9pictures.test.mjs"), "utf8").match(/const PNG = "(data:image\/png;base64,[^"]+)"/)[1];
const TINY = readFileSync(join(ROOT, "scripts/db.ims9pictures.test.mjs"), "utf8").match(/const TINY = "(data:image\/png;base64,[^"]+)"/)[1];
const HASH = "a".repeat(64);

const db = await fullSchema({});
const q = async (s, p) => (await db.query(s, p)).rows, q1 = async (s, p) => (await q(s, p))[0];
await db.exec(`grant usage on schema public to anon, authenticated;`);
await db.exec(`create or replace function public.two_step_ok() returns boolean language sql stable as $$ select true $$;`);
await db.exec(`begin; set local gt3.allow_second_tenant = 'on'; insert into public.tenants (id, slug, name) values ('${T2}', 'other-business', 'Other business'); commit;`);
for (const [id, role, t] of [[OWNER, "owner", T1], [ADMIN, "admin", T1], [CREW, "server", T1], [OTHER, "owner", T2]]) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [id, `${role}-${id.slice(-2)}@example.test`]);
  await q(`update public.profiles set role = $2, tenant_id = $3 where id = $1`, [id, role, t]);
}
const as = async (uid, sql, p) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
  try { return (await db.query(sql, p)).rows; } catch (e) { return { error: e.message, code: e.code }; } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
};
const reserve = (tenant, worst, opp = "image-eval") => q1(`select public.ai_spend_reserve($1, $2, $3, $4, 'concept_image_edit', 'bfl/flux-kontext-pro', 'image_edit', $5) id`, [tenant, worst, String(tenant), opp, OWNER]);
const raises = async (sql, p) => { try { await q(sql, p); return null; } catch (e) { return e.code || e.message; } };

const plan = await q1(`select id from public.vision_plans where tenant_id = $1 order by phase limit 1`, [T1]);
const plan2 = await q1(`select id from public.vision_plans where tenant_id = $1 and id <> $2 order by phase limit 1`, [T1, plan.id]);
const src = (await q1(`insert into public.vision_plan_images (tenant_id, plan_id, kind, label, data_url) values ($1, $2, 'concept', 'GVL concept', $3) returning id`, [T1, plan.id, PNG])).id;

// ── the caps as seeded ───────────────────────────────────────────────────────────────────────────────────────────────
ok("the founding business's caps: total 500¢, gvl-correction 100¢, image-eval 400¢", JSON.stringify(await q(`select scope, cap_cents::int c from public.ai_spend_caps where tenant_id = $1 order by scope`, [T1]))
  === JSON.stringify([{ scope: "opportunity:gvl-correction", c: 100 }, { scope: "opportunity:image-eval", c: 400 }, { scope: "total", c: 500 }]));
for (const v of ["gvl-correction-2", "none", "evaluation"]) ok(`an opportunity with no cap row (${v}) can't be reserved (an allow-list)`, (await raises(`select public.ai_spend_reserve($1, 4, 'x', $2, 'c', 'm/x', 'image_edit', null)`, [T1, v])) === "PT403");
for (const v of ["GVL-correction", "gvl_correction", "gvl-correction."]) ok(`an opportunity that isn't lower-case letters, digits and hyphens (${v}) → PT422`, (await raises(`select public.ai_spend_reserve($1, 4, 'x', $2, 'c', 'm/x', 'image_edit', null)`, [T1, v])) === "PT422");
ok("a cap row can't be made for a non-normal tag", (await raises(`insert into public.ai_spend_caps (tenant_id, scope, cap_cents) values ($1, 'opportunity:GVL', 1)`, [T1])) === "23514");
ok("another business has no cap: it can reserve nothing (default deny)", (await raises(`select public.ai_spend_reserve($1, 4, 'x', 'evaluation', 'c', 'm/x', 'image_edit', null)`, [T2])) === "PT403");

// ── who may use the doors ────────────────────────────────────────────────────────────────────────────────────────────
for (const [who, uid] of [["an owner", OWNER], ["an admin", ADMIN], ["crew", CREW]]) {
  const r = await as(uid, `select public.ai_spend_reserve($1, 4, 'x', 'evaluation', 'c', 'm/x', 'image_edit', null)`, [T1]);
  ok(`${who} signed in can't call ai_spend_reserve (the server's alone)`, r.code === "42501", r);
  const s = await as(uid, `select public.ai_spend_settle($1, gen_random_uuid(), 0)`, [T1]);
  ok(`${who} can't call ai_spend_settle`, s.code === "42501", s);
}
ok("nobody signed in can insert a reservation or change a cap", (await as(OWNER, `insert into public.ai_spend_reservations (reserved_cents, entity, opportunity, capability, model, operation) values (1, 'a', 'b', 'c', 'd/e', 'f')`)).code === "42501"
  && (await as(OWNER, `update public.ai_spend_caps set cap_cents = 10000`)).code === "42501");

// ── the ledger ───────────────────────────────────────────────────────────────────────────────────────────────────────
const r1 = await reserve(T1, 4, "gvl-correction");
ok("a reservation: held, at its worst case, attributed", JSON.stringify(await q1(`select status, reserved_cents::int r, entity, opportunity, capability, model, operation from public.ai_spend_reservations where id = $1`, [r1.id]))
  === JSON.stringify({ status: "held", r: 4, entity: T1, opportunity: "gvl-correction", capability: "concept_image_edit", model: "bfl/flux-kontext-pro", operation: "image_edit" }));
ok("a second while it is held → PT409 (one in flight)", (await raises(`select public.ai_spend_reserve($1, 4, 'x', 'evaluation', 'c', 'm/x', 'image_edit', null)`, [T1])) === "PT409");
ok("another business isn't blocked by this one's hold (its own refusal is the missing cap)", (await raises(`select public.ai_spend_reserve($1, 4, 'x', 'evaluation', 'c', 'm/x', 'image_edit', null)`, [T2])) === "PT403");
ok("settling for another business finds nothing (PT404)", (await raises(`select public.ai_spend_settle($1, $2, 4)`, [T2, r1.id])) === "PT404");
ok("settle → settled, closed, over_reserved false at cost", (await q1(`select public.ai_spend_settle($1, $2, 4) o`, [T1, r1.id])).o === false
  && (await q1(`select status, closed_at is not null c from public.ai_spend_reservations where id = $1`, [r1.id])).c === true);
ok("a settled row can't be settled or released again", (await raises(`select public.ai_spend_settle($1, $2, 1)`, [T1, r1.id])) === "PT404" && (await raises(`select public.ai_spend_release($1, $2, 'x')`, [T1, r1.id])) === "PT404");
const r2 = await reserve(T1, 4); await q(`select public.ai_spend_release($1, $2, 'http_400')`, [T1, r2.id]);
ok("release → released, counted as nothing", (await q1(`select status, actual_cents from public.ai_spend_reservations where id = $1`, [r2.id])).status === "released");
const r3 = await reserve(T1, 4); const over = (await q1(`select public.ai_spend_settle($1, $2, 1e9) o`, [T1, r3.id])).o;
const r3row = await q1(`select actual_cents::float8 a, reported_cents::float8 rep from public.ai_spend_reservations where id = $1`, [r3.id]);
ok("a report above the hold → counted AT the hold (4¢), the report kept (clamped to 1,000,000), flagged over_reserved", over === true && r3row.a === 4 && r3row.rep === 1000000, r3row);
const r3b = await reserve(T1, 4); ok("a NaN cost is refused (PT422)", (await raises(`select public.ai_spend_settle($1, $2, 'NaN'::numeric)`, [T1, r3b.id])) === "PT422");
await q(`select public.ai_spend_release($1, $2, 'test')`, [T1, r3b.id]);
ok("NaN or Infinity can't be reserved", (await raises(`select public.ai_spend_reserve($1, 'NaN'::numeric, 'x', 'image-eval', 'c', 'm/x', 'o', null)`, [T1])) === "PT422" && (await raises(`select public.ai_spend_reserve($1, 'Infinity'::numeric, 'x', 'image-eval', 'c', 'm/x', 'o', null)`, [T1])) === "PT422");
ok("bad tags or amounts are refused (PT422)", (await raises(`select public.ai_spend_reserve($1, 0, 'x', 'image-eval', 'c', 'm/x', 'o', null)`, [T1])) === "PT422"
  && (await raises(`select public.ai_spend_reserve($1, 4, 'x', 'has space', 'c', 'm/x', 'o', null)`, [T1])) === "PT422");

// ── owners read their own; nobody else ───────────────────────────────────────────────────────────────────────────────
const n = async (uid, t) => { const r = await as(uid, `select count(*)::int n from public.${t}`); return r.error ? r : r[0].n; };
ok("an owner and an admin read their business's reservations and caps", (await n(OWNER, "ai_spend_reservations")) === 4 && (await n(OWNER, "ai_spend_caps")) === 3 && (await n(ADMIN, "ai_spend_reservations")) === 4);
ok("crew, and another business's owner, read none", (await n(CREW, "ai_spend_reservations")) === 0 && (await n(OTHER, "ai_spend_reservations")) === 0 && (await n(OTHER, "ai_spend_caps")) === 0);

// ── drafts ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const draft = (over = {}) => {
  const row = { tenant_id: T1, plan_id: plan.id, source_image_id: src, label: "AI concept edit", data_url: PNG, model: "bfl/flux-kontext-pro", prompt_sha256: HASH, reservation_id: r1.id, ...over };
  const k = Object.keys(row);
  return raises(`insert into public.vision_plan_image_drafts (${k.join(", ")}) values (${k.map((_, i) => `$${i + 1}`).join(", ")})`, k.map((x) => row[x]));
};
ok("a draft from a settled reservation, its own plan's concept picture → kept", (await draft()) === null);
ok("…its kind is concept and its provenance conceptual, always", JSON.stringify(await q1(`select kind, provenance from public.vision_plan_image_drafts limit 1`)) === JSON.stringify({ kind: "concept", provenance: "conceptual" }));
ok("a draft naming a reservation that was released, or never settled → refused", (await draft({ reservation_id: r2.id })) === "PT422");
ok("a source picture from another plan → refused", (await draft({ plan_id: plan2.id })) === "PT404");
ok("another business's draft on this business's plan → refused", (await draft({ tenant_id: T2 })) !== null);
ok("provenance other than conceptual, or kind photo → refused", (await draft({ provenance: "photograph" })) === "23514" && (await draft({ kind: "photo" })) === "23514");
ok("a picture too small to be real (0478's header rule) → refused", (await draft({ data_url: TINY })) === "PT422");
ok("a bad prompt hash → refused", (await draft({ prompt_sha256: "nope" })) === "23514");
ok("a draft is never changed (add a new one instead)", (await raises(`update public.vision_plan_image_drafts set label = 'x'`)) === "PT403");
ok("signed in, nobody adds a draft (the server does)", (await as(OWNER, `insert into public.vision_plan_image_drafts (plan_id, label, data_url, model, prompt_sha256, reservation_id) values ($1, 'x', $2, 'm/x', $3, $4)`, [plan.id, PNG, HASH, r1.id])).code === "42501");
ok("an owner or admin reads a draft; crew and another business can't see one", (await n(OWNER, "vision_plan_image_drafts")) === 1 && (await n(ADMIN, "vision_plan_image_drafts")) === 1 && (await n(CREW, "vision_plan_image_drafts")) === 0 && (await n(OTHER, "vision_plan_image_drafts")) === 0);
ok("a draft is not one of the plan's pictures: vision_plan_images is unchanged (one, the source)", (await q1(`select count(*)::int n from public.vision_plan_images where plan_id = $1`, [plan.id])).n === 1);
ok("nothing a link sends reads the drafts table (0478's payload names vision_plan_images only)",
  !/vision_plan_image_drafts/.test((await q1(`select string_agg(pg_get_functiondef(p.oid), ' ') d from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname like 'vision_share%'`)).d));
ok("…and the owner's delete works", (await as(OWNER, `delete from public.vision_plan_image_drafts returning id`)).length === 1);

// ── the sweep and the watchdog ───────────────────────────────────────────────────────────────────────────────────────
const r4 = await reserve(T1, 4); await q(`update public.ai_spend_reservations set created_at = now() - interval '16 minutes' where id = $1`, [r4.id]);
ok("ai_spend_sweep settles an abandoned hold at its worst case", (await q1(`select public.ai_spend_sweep() n`)).n === 1
  && JSON.stringify(await q1(`select status, actual_cents::int a from public.ai_spend_reservations where id = $1`, [r4.id])) === JSON.stringify({ status: "settled", a: 4 }));
ok("both jobs are scheduled", (await q(`select jobname from cron.job where jobname in ('ai-spend-sweep', 'ai-gateway-watchdog') order by 1`)).map((r) => r.jobname).join() === "ai-gateway-watchdog,ai-spend-sweep");
const stale = async () => (await q1(`select count(*)::int n from public.alerts where kind = 'ai_gateway_stale'`)).n;
await q(`delete from public.ops_heartbeat where id = 2`);
await q(`select public.ai_gateway_watchdog()`); await q(`select public.ai_gateway_watchdog()`);
ok("no check ever reported → ONE alert, however often the watchdog runs", (await stale()) === 1);
await q(`insert into public.ops_heartbeat (id, seen_at, source) values (2, now(), 'ai-gateway:pass')`);
await q(`update public.alerts set ack_at = now() where kind = 'ai_gateway_stale'`);
await q(`select public.ai_gateway_watchdog()`);
ok("a fresh check → no new alert", (await stale()) === 1);
await q(`update public.ops_heartbeat set seen_at = now() - interval '3 hours' where id = 2`);
await q(`update public.alerts set created_at = now() - interval '4 hours' where kind = 'ai_gateway_stale'`);   // the last alert was before that last stamp
await q(`select public.ai_gateway_watchdog()`); await q(`select public.ai_gateway_watchdog()`);
ok("a check silent for 3 hours → one new alert", (await stale()) === 2);
ok("the watchdog and sweep can't be called signed in", (await as(OWNER, `select public.ai_gateway_watchdog()`)).code === "42501" && (await as(OWNER, `select public.ai_spend_sweep()`)).code === "42501");

// ── a second run changes nothing ─────────────────────────────────────────────────────────────────────────────────────
const before = await q1(`select (select count(*) from public.ai_spend_reservations)::int r, (select count(*) from public.ai_spend_caps)::int c, (select count(*) from cron.job where jobname like 'ai-%')::int j`);
let rerun = null; try { await db.exec(M); } catch (e) { rerun = e.message; }
const after = await q1(`select (select count(*) from public.ai_spend_reservations)::int r, (select count(*) from public.ai_spend_caps)::int c, (select count(*) from cron.job where jobname like 'ai-%')::int j`);
ok("0483 runs twice; the second run changes no row, cap or job", rerun === null && JSON.stringify(before) === JSON.stringify(after), { rerun, before, after });

console.log(`0483 — AI SPEND IS HELD BEFORE IT IS SPENT (in Postgres): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
