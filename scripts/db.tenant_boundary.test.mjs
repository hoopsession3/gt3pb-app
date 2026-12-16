// 0480 · ONE BUSINESS'S OWNER IS NOT ANOTHER'S — executed from its file against the whole schema (every migration before it,
// held 0474 left out as production has it), with two businesses: A (the founding tenant, as production is today) and B (made
// through 0305's own hatch, set local gt3.allow_second_tenant = 'on', as a second business would be).
//
// What it proves, each against the REAL migration and the roles PostgREST uses:
//   1. the gate: before 0480 the boundary audit finds the open tables and functions; after it, none — and 0480 is idempotent;
//   2. A keeps everything: for every affected table, every role of A reads, updates and deletes exactly the rows it did
//      before 0480; every wrapped function answers A's owner exactly as it did before (same success, same message);
//   3. B reaches nothing of A's: for every affected table B's owner, admin and crew read none of A's rows, change none,
//      delete none, and cannot file a row under A's parent; every wrapped function refuses B's owner on A's row (42501);
//   4. platform authority is only where declared: is_platform_admin() for A's admin, not B's; the founding business's
//      keyed tables, the ledger and the allow-list are A's alone;
//   5. anon and links are unchanged: anon reads what it read; vision_shared and the link machinery are byte-identical;
//   6. storage: B's crew reads and writes none of A's receipts, content or brand files; avatars stay a person's own;
//   7. 0305's guard still refuses a second business without the hatch.
//   node scripts/db.tenant_boundary.test.mjs
import { readFileSync } from "node:fs";
import { fullSchema } from "./fixtures/schema.full.mjs";
import { judge, inventoryOf, loadAllow, definerBounded } from "./tenant.boundary.audit.mjs";

let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}${got !== undefined ? ` → ${JSON.stringify(got)?.slice(0, 600)}` : ""}`); } };
const J = JSON.stringify;
const M0480 = readFileSync("supabase/migrations/0480_business_boundary.sql", "utf8");
const A = "00000000-0000-0000-0000-000000000001", B = "0b480000-0000-4000-8000-00000000000b";
const id = (s) => `0c480000-0000-4000-8000-${s.padStart(12, "0")}`;
const UA = { owner: id("a1"), admin: id("a2"), staff: id("a3"), member: id("a4") };
const UB = { owner: id("b1"), admin: id("b2"), staff: id("b3"), member: id("b4") };

const t0 = Date.now();
const db = await fullSchema({ skip: ["0474", "0480"] });
console.log(`the schema at ledger 0478 loaded (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
const q = async (s, p) => (await db.query(s, p)).rows;
const q1 = async (s, p) => (await q(s, p))[0];

/** Run sql as a caller (uid, or null for anon) in a transaction that is always rolled back. */
const as = async (uid, sql, p = []) => {
  await db.exec("begin");
  try {
    await db.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
      [uid ?? "", uid ? J({ sub: uid, role: "authenticated", aal: "aal1" }) : ""]);
    await db.exec(`set local role ${uid ? "authenticated" : "anon"}`);
    // several statements: an array, each run in turn (a later one sees what an earlier one wrote); the last one answers
    let r; for (const one of Array.isArray(sql) ? sql : [sql]) r = await db.query(one, p.length && one.includes("$") ? p : []);
    return { rows: r.rows, n: r.affectedRows ?? r.rows.length };
  } catch (e) { return { error: String(e.message || e), code: e.code }; }
  finally { await db.exec("rollback"); }
};

// ── 1. the gate, before ────────────────────────────────────────────────────────────────────────────────────────────────
const { allow } = loadAllow();
const before = judge(await inventoryOf(db), allow);
const KNOWN_18 = ["admin_emails", "agreement_hours", "customer_messages", "guest_daily", "initiative_goals", "kpi_snapshots", "note_addenda", "note_files",
  "offer_approvals", "offer_events", "operator_agreement_events", "os_workstreams", "site_copy", "spend_categories", "square_disputes", "square_refunds",
  "subscription_plans", "user_activity"];
const BEYOND = ["content_versions", "inspection_research_jobs", "markets", "merch_fulfillments", "product_86", "schema_migrations", "shop_order_items",
  "truck_position", "workstream_audits", "workstream_audit_superseded"];
const openTables = before.filter((f) => f.kind === "table").map((f) => f.name);
ok("before 0480 the audit finds the 18 tables behind the 25 known findings", KNOWN_18.every((t) => openTables.includes(t)), KNOWN_18.filter((t) => !openTables.includes(t)));
ok("…and the 10 beyond them, and nothing else", BEYOND.every((t) => openTables.includes(t)) && openTables.length === 28, openTables.filter((t) => !KNOWN_18.includes(t) && !BEYOND.includes(t)));
const openFns = before.filter((f) => f.kind === "function").map((f) => f.name);
ok("before 0480 the audit finds role-gated definer functions that never name the business (≥ 40)", openFns.length >= 40, openFns.length);
ok("before 0480 storage has no business boundary", before.some((f) => f.kind === "storage"));
console.log(`  (before 0480: ${openTables.length} tables, ${openFns.length} functions, ${before.filter((f) => f.kind === "storage").length} storage finding)`);

// ── the world: business A's people and one row in every affected table, as production holds them ───────────────────────
for (const [k, u] of Object.entries(UA)) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `${k}.a@t.test`]);
  await q(`update public.profiles set role = $2, tenant_id = $3, referral_code = $4 where id = $1`, [u, k === "staff" ? "server" : k, A, `CODE-A-${k}`]);
}
/** One row, its NOT NULL columns filled by type unless given. Triggers off (as a restore would be): the seeds are rows, not behaviour. */
const seed = async (table, given = {}) => {
  const cols = await q(`select a.attname n, format_type(a.atttypid, a.atttypmod) t from pg_attribute a
      left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = ('public.' || $1)::regclass and a.attnum > 0 and not a.attisdropped and a.attnotnull and d.adbin is null`, [table]);
  const v = { ...given };
  for (const c of cols) if (!(c.n in v)) v[c.n] = /uuid/.test(c.t) ? id(String(Math.floor(Math.random() * 1e9))) : /int|numeric|double|real/.test(c.t) ? 1
    : /bool/.test(c.t) ? false : /timestamp/.test(c.t) ? new Date().toISOString() : /date/.test(c.t) ? "2026-12-01" : /json/.test(c.t) ? {} : /\[\]/.test(c.t) ? [] : "x";
  const keys = Object.keys(v);
  await db.exec("set session_replication_role = replica");
  try {
    return (await q(`insert into public.${table} (${keys.map((k) => `"${k}"`).join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) on conflict do nothing returning *`,
      keys.map((k) => (v[k] && typeof v[k] === "object" && !Array.isArray(v[k]) ? J(v[k]) : v[k]))))[0];
  } finally { await db.exec("set session_replication_role = origin"); }
};
const W = {};   // A's parent rows
W.note = await seed("meeting_notes", { title: "A's note", visibility: "team", created_by: UA.staff, tenant_id: A });
W.offer = await seed("offer_letters", { candidate_name: "Casey", candidate_email: "c@t.test", title: "Barista", base_cents: 100000, rate_per: "year", tenant_id: A });
W.agr = await seed("operator_agreements", { operator_name: "Olive", tenant_id: A });
W.content = await seed("content_items", { tenant_id: A });
W.order = await seed("shop_orders", { tenant_id: A });
W.product = await seed("products", { slug: "rise-0480", name: "RISE 0480", tenant_id: A });
W.initiative = await seed("initiatives", { title: "Grow", tenant_id: A });
W.goal = await seed("goals", { title: "Cups", target_value: 10, tenant_id: A });
W.event = await seed("events", { title: "Market", tenant_id: A });
W.stop = await seed("stops", { name: "Stop", tenant_id: A });
W.vendor = await seed("vendors", { tenant_id: A });
W.opp = await seed("opportunities", { vendor_id: W.vendor.id, tenant_id: A });
W.reserve = await seed("reserves", { tenant_id: A }).catch(() => null);
W.claim = W.reserve ? await seed("reserve_claims", { reserve_id: W.reserve.id, tenant_id: A }) : null;
W.batch = await seed("brew_batches", { tenant_id: A });
W.item = await seed("inventory_items", { name: "Cacao", market: "mkt-a", qty: 137, tenant_id: A });
W.lot = await seed("inventory_lots", { item_name: "Cacao", qty_received: 1, tenant_id: A });
W.expense = await seed("expenses", { amount_cents: 100, tenant_id: A });
W.jug = await seed("jug_ledger", { tenant_id: A });
W.loop = await seed("loop_txns", { returns: 1, tenant_id: A });
await seed("markets", { slug: "mkt-a", name: "Market A" });
await seed("delivery_waitlist", { email: "wait@a.test", tenant_id: A });
await seed("recipe_ingredient_map", { ingredient: "cacao", inventory_item_id: W.item.id, market: "mkt-a", tenant_id: A });
await seed("brew_vessels", { market: "mkt-a", capacity_gal: 10, tenant_id: A });
W.ws = await seed("os_workstreams", { name: "Ops", owner: "Ryan" });
// one row in every affected table
const ROWS = {
  agreement_hours: { agreement_id: W.agr.id, activity: "setup", hours: 2, tenant_id: A },
  customer_messages: { channel: "email", kind: "receipt", to_address: "c@t.test", body: "hi", status: "sent", order_id: W.order.id, tenant_id: A },
  square_disputes: { id: "dp-a", payment_id: "pay-a", amount_cents: 100, tenant_id: A },
  square_refunds: { id: "rf-a", payment_id: "pay-a", amount_cents: 100, status: "COMPLETED", tenant_id: A },
  note_addenda: { note_id: W.note.id, body: "more", created_by: UA.staff },
  note_files: { note_id: W.note.id, path: `${W.note.id}/f.pdf`, name: "f.pdf", created_by: UA.staff },
  offer_approvals: { offer_id: W.offer.id, approver_id: UA.owner },
  offer_events: { offer_id: W.offer.id, kind: "drafted" },
  operator_agreement_events: { agreement_id: W.agr.id, kind: "drafted" },
  content_versions: { content_id: W.content.id },
  merch_fulfillments: { order_id: W.order.id },
  shop_order_items: { order_id: W.order.id, title: "Tee" },
  product_86: { product_id: W.product.id, market: "mkt-a" },
  initiative_goals: { initiative_id: W.initiative.id, goal_id: W.goal.id },
  user_activity: { user_id: UA.member, seen_on: "2026-12-01" },
  admin_emails: { email: "boss@a.test" },
  guest_daily: { day: "2026-12-01", hits: 3 },
  kpi_snapshots: { metric: "cups", period: "2026-12-01", value: 5 },
  workstream_audits: { workstream_id: W.ws.id, week_of: "2026-11-30", total: 5 },
  workstream_audit_superseded: { id: id("5e1"), workstream_id: W.ws.id, week_of: "2026-11-23" },
  site_copy: { key: "hero", value: "Brewed for you" },
  spend_categories: { slug: "beans", label: "Beans" },
  subscription_plans: { key: "weekly", label: "Weekly" },
  inspection_research_jobs: { state: "SC", place: "Greenville" },
  truck_position: { id: 1, truck_lat: 1, truck_lng: 1 },
};
for (const [t, v] of Object.entries(ROWS)) await seed(t, v);
const TABLES = [...Object.keys(ROWS), "markets", "os_workstreams", "schema_migrations"];

// what a caller can do to every affected table: rows read, rows an UPDATE reaches, rows a DELETE reaches (all rolled back)
const KEYCOL = { square_disputes: "id", square_refunds: "id", guest_daily: "day", site_copy: "key", spend_categories: "slug", subscription_plans: "key", markets: "slug", admin_emails: "email",
  product_86: "product_id", initiative_goals: "initiative_id", truck_position: "id", schema_migrations: "version" };
const reach = async (uid) => {
  const out = {};
  for (const t of TABLES) {
    const k = KEYCOL[t] ?? "id";
    const r = await as(uid, `select count(*)::int n from public.${t}`);
    const u = await as(uid, `update public.${t} set ${k} = ${k}`);
    const d = await as(uid, `delete from public.${t}`);
    out[t] = [r.rows?.[0]?.n ?? `E:${r.code}`, u.error ? `E:${u.code}` : u.n, d.error ? `E:${d.code}` : d.n];
  }
  return out;
};
const ROLES_A = { anon: null, ...UA };
const beforeReach = {};
for (const [k, u] of Object.entries(ROLES_A)) beforeReach[k] = await reach(u);

// the wrapped functions, called as A's owner with A's rows — before 0480 (rolled back each time)
const CALLS = [
  ["admin_set_customer_tier", "select public.admin_set_customer_tier($1, 'vip')", [UA.member]],
  ["admin_set_customer_vip", "select public.admin_set_customer_vip($1, true)", [UA.member]],
  ["admin_set_display_name", "select public.admin_set_display_name($1, 'Sam')", [UA.member]],
  ["admin_set_driver", "select public.admin_set_driver($1, true)", [UA.member]],
  ["admin_set_member", "select public.admin_set_member($1, 5, 0, false)", [UA.member]],
  ["admin_set_role", "select public.admin_set_role($1, 'server')", [UA.member]],
  ["promote_to_crew", "select public.promote_to_crew($1, 'server', 'mkt-a', false)", [UA.member]],
  ["set_market_lead", "select public.set_market_lead($1, 'mkt-a')", [UA.staff]],
  ["set_member_market", "select public.set_member_market($1, 'mkt-a')", [UA.member]],
  ["award_manual_point", "select public.award_manual_point('CODE-A-member')", []],
  ["give_free_cup", "select public.give_free_cup('CODE-A-member', 'key-480-0001')", []],
  ["member_by_code", "select * from public.member_by_code('CODE-A-member')", []],
  ["member_card", "select public.member_card('CODE-A-member')", []],
  ["use_credit", "select public.use_credit('CODE-A-member', 1, 'key-480-0002')", []],
  ["admin_set_event_live", "select public.admin_set_event_live($1, true)", [W.event.id]],
  ["admin_set_live", "select public.admin_set_live($1, true)", [W.stop.id]],
  ["cancel_stop", "select public.cancel_stop($1, 'rain')", [W.stop.id]],
  ["resync_stop_from_vendor", "select * from public.resync_stop_from_vendor($1)", [W.stop.id]],
  ["void_stop_orders", "select public.void_stop_orders($1)", [W.stop.id]],
  ["advance_proposal", "select (public.advance_proposal($1, 'in_review', null)).status", [W.opp.id]],
  ["collect_reserve_claim", "select public.collect_reserve_claim($1)", [W.claim?.id ?? id("0")]],
  ["countersign_agreement", "select (public.countersign_agreement($1, 'Ryan')).status", [W.agr.id]],
  ["discard_agreement", "select public.discard_agreement($1, 'dup')", [W.agr.id]],
  ["sign_agreement", "select (public.sign_agreement($1, 'Olive')).status", [W.agr.id]],
  ["supersede_agreement", "select (public.supersede_agreement($1, 'v2')).status", [W.agr.id]],
  ["decide_on_offer", "select (public.decide_on_offer($1, 'approve', null)).status", [W.offer.id]],
  ["submit_offer_for_review", "select (public.submit_offer_for_review($1)).status", [W.offer.id]],
  ["discard_batch", "select public.discard_batch($1, 'spilt')", [W.batch.id]],
  ["ensure_batch_steps", "select count(*) from public.ensure_batch_steps($1)", [W.batch.id]],
  ["set_batch_step", "select public.set_batch_step($1, 1, true) is not null", [W.batch.id]],
  ["log_batch_consumption", "select public.log_batch_consumption($1, false)", [W.batch.id]],
  ["log_batch_use", "select (public.log_batch_use($1, 'Cacao', 1, $2, null)).qty", [W.batch.id, W.lot.id]],
  ["map_ingredient", "select (public.map_ingredient('cacao', $1, 1, null, null, null)).ingredient", [W.item.id]],
  ["void_expense", "select (public.void_expense($1, 'dup')).status", [W.expense.id]],
  ["void_jug_entry", "select (public.void_jug_entry($1, 'dup')).id", [W.jug.id]],
  ["void_loop_txn", "select (public.void_loop_txn($1, 'dup')).id", [W.loop.id]],
  ["merge_vendors", "select public.merge_vendors($1, '{}'::uuid[])", [W.vendor.id]],
  ["admin_set_offline", "select public.admin_set_offline()", []],
  ["admin_set_truck_pos", "select public.admin_set_truck_pos(34.8, -82.4)", []],
  ["set_market_live", "select (public.set_market_live('mkt-a', true)).slug", []],
  ["set_market_offer_disclaimer", "select (public.set_market_offer_disclaimer('mkt-a', 'Fine print')).slug", []],
  ["set_market_office_terms", "select (public.set_market_office_terms('mkt-a', 4500, 3, 'mon_0500_0800')).slug", []],
  ["set_market_opens_on", "select (public.set_market_opens_on('mkt-a', null)).slug", []],
  ["reset_inventory_count", "select public.reset_inventory_count('mkt-a', 'recount')", []],
  ["save_workstream_audit", "select public.save_workstream_audit($1, null, '{}'::jsonb, '{}'::jsonb, null) is not null", [W.ws.id]],
  ["tidy_stale_content", "select public.tidy_stale_content(14)", []],
  ["stale_content_count", "select public.stale_content_count()", []],
  ["report_sales", "select public.report_sales(7) ? 'error'", []],
  ["receive_lot", "select (public.receive_lot('mkt-a', 'Cacao', 5, null, null, null, $1)).qty_received", [W.expense.id]],
];
// the four 0480 restates with the business in their own predicates: their VALUES, before and after, for A's crew
const VALUE_CALLS = [
  ["resolve_ingredient", "select item_id, item_name, factor from public.resolve_ingredient('cacao', 'mkt-a')", []],
  ["market_brew_capacity", "select * from public.market_brew_capacity('mkt-a')", []],
  ["leave_waitlist", "select public.leave_waitlist('wait@a.test') n", []],
  ["field_ops_drift", "select chk, n from public.field_ops_drift() order by chk", []],
  ["receive_lot+ledger", ["select public.receive_lot('mkt-a', 'Cacao', 5)", "select sum(qty) total from public.inventory_ledger where item = 'Cacao' and market = 'mkt-a'"], []],
];
const values = async (u) => { const o = {}; for (const [f, sql, p] of VALUE_CALLS) { const r = await as(u, sql, p); o[f] = r.error ? `E:${r.code}` : J(r.rows); } return o; };
const shape = (r) => (r.error ? `E:${r.code}:${r.error.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").slice(0, 120)}` : "ok");
const CALLERS = { owner: UA.owner, staff: UA.staff, member: UA.member };
const beforeCalls = {};
for (const [k, u] of Object.entries(CALLERS)) { beforeCalls[k] = {}; for (const [f, sql, p] of CALLS) beforeCalls[k][f] = shape(await as(u, sql, p)); }
const beforeValues = await values(UA.staff);
const vlinkBefore = await q(`select proname, md5(prosrc) m from pg_proc where pronamespace = 'public'::regnamespace and proname like 'vision\\_share%' escape '\\' or proname = 'vision_shared' order by 1`);
const anonLinkBefore = shape(await as(null, `select public.vision_shared('no-such-token')`));

// files, as Supabase grants them (the fixture stands storage up without its API grants)
await db.exec(`grant usage on schema storage to anon, authenticated; grant select, insert, update, delete on storage.objects to anon, authenticated;
  alter table storage.objects enable row level security;`);
for (const b of ["receipts", "content", "brand", "intake", "training", "shop", "note-files", "vip", "avatars"]) {
  await db.exec(`insert into storage.buckets (id, name) values ('${b}', '${b}') on conflict do nothing`);
}
await q(`insert into storage.objects (bucket_id, name) values ('receipts', 'r/1.pdf'), ('content', 'c/1.png'), ('brand', 'b/1.png'), ('intake', 'i/1.pdf'),
  ('training', 't/1.png'), ('note-files', $1 || '/f.pdf'), ('vip', $2 || '/me.jpg'), ('avatars', $3 || '/me.jpg')`, [W.note.id, UA.member, UB.member]);
const seen = async (u) => (await as(u, `select bucket_id from storage.objects order by 1`)).rows?.map((r) => r.bucket_id) ?? ["ERROR"];
const storageBefore = { staff: await seen(UA.staff), owner: await seen(UA.owner) };

// ── apply 0480, twice ───────────────────────────────────────────────────────────────────────────────────────────────────
await db.exec(M0480);
ok("0480 applies on production's shape and records itself", (await q1(`select applied_count from public.schema_migrations where version = '0480_business_boundary'`))?.applied_count === 1);
await db.exec(M0480);
ok("a second paste changes nothing (ledger counts it, 48 wrappers still)", (await q1(`select applied_count from public.schema_migrations where version = '0480_business_boundary'`))?.applied_count === 2
  && Number((await q1(`select count(*) n from pg_proc where proname like '%\\_pre0480' escape '\\'`)).n) === 48);
const after = judge(await inventoryOf(db), allow);
ok("after 0480 the boundary audit is clean (every reachable door bounded or declared)", after.length === 0, after);
ok("every kept original is callable by nobody but its wrapper",
  Number((await q1(`select count(*) n from pg_proc where proname like '%\\_pre0480' escape '\\' and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('service_role', oid, 'execute'))`)).n) === 0);
ok("every wrapper keeps its grants: signed in yes, signed out no (as before)",
  Number((await q1(`select count(*) n from pg_proc p where p.oid in (select to_regprocedure('public.' || replace(proname, '_pre0480', '') || '(' || oidvectortypes(proargtypes) || ')') from pg_proc where proname like '%\\_pre0480' escape '\\')
    and has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute') and p.prosecdef and array_to_string(p.proconfig, ',') like '%search_path%'`)).n) === 48);
ok("children were filed under their parent's business", (await q1(`select count(*) n from public.note_addenda where tenant_id = $1`, [A]))?.n > 0
  && Number((await q1(`select count(*) n from public.user_activity where tenant_id is distinct from $1`, [A])).n) === 0);

// ── 2. A keeps everything ───────────────────────────────────────────────────────────────────────────────────────────────
for (const [k, u] of Object.entries(ROLES_A)) {
  const now = await reach(u);
  // 0480's own ledger row is the one row expected to be new (read by the crew as before)
  const adj = (t, v) => (t === "schema_migrations" && typeof v[0] === "number" && v[0] > 0 ? [v[0] - 1, v[1], v[2]] : v);
  const diff = TABLES.filter((t) => J(adj(t, now[t])) !== J(beforeReach[k][t])).map((t) => ({ t, before: beforeReach[k][t], after: now[t] }));
  ok(`A's ${k}: reads, updates and deletes exactly what it did before 0480, on all ${TABLES.length} tables`, diff.length === 0, diff);
}
{
  for (const [k, u] of Object.entries(CALLERS)) {
    const changed = [];
    for (const [f, sql, p] of CALLS) { const now = shape(await as(u, sql, p)); if (now !== beforeCalls[k][f]) changed.push({ f, before: beforeCalls[k][f], after: now }); }
    ok(`A's ${k}: all ${CALLS.length} wrapped or restated functions answer exactly as before 0480 (same result, same message)`, changed.length === 0, changed);
  }
  ok("…and most of them actually ran for the owner (not a refusal for both)", Object.values(beforeCalls.owner).filter((s) => s === "ok").length >= 30, Object.entries(beforeCalls.owner).filter(([, s]) => s !== "ok"));
  ok("…the crew still hears 'not authorized' from the platform switches, not 'another business'",
    ["admin_set_offline", "admin_set_truck_pos", "admin_set_live"].every((f) => /not authorized/.test(beforeCalls.staff[f])), ["admin_set_offline", "admin_set_truck_pos", "admin_set_live"].map((f) => beforeCalls.staff[f]));
  const v = await values(UA.staff);
  ok("A's crew: resolve_ingredient, market_brew_capacity, leave_waitlist and receive_lot return the same values as before", J(v) === J(beforeValues), { before: beforeValues, after: v });
  ok("…and A's first receipt opens the ledger at the hand count (137 + 5 = 142)", /"total":"?142/.test(beforeValues["receive_lot+ledger"]), beforeValues["receive_lot+ledger"]);
}
{
  const r = await as(UA.staff, `insert into public.note_addenda (note_id, body, created_by) values ($1, 'later', $2) returning tenant_id`, [W.note.id, UA.staff]);
  ok("A's crew still adds to A's note, filed under A", r.rows?.[0]?.tenant_id === A, r);
}

// ── B: a second business, through 0305's own hatch ─────────────────────────────────────────────────────────────────────
ok("0305's guard still refuses a second business without the hatch",
  !!(await db.query(`insert into public.tenants (id, slug, name) values ($1, 'b', 'B')`, [B]).then(() => null, (e) => e.message)));
await db.exec(`begin; set local gt3.allow_second_tenant = 'on'; insert into public.tenants (id, slug, name) values ('${B}', 'second', 'Second Business'); commit;`);
for (const [k, u] of Object.entries(UB)) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [u, `${k}.b@t.test`]);
  await q(`update public.profiles set role = $2, tenant_id = $3, referral_code = $4 where id = $1`, [u, k === "staff" ? "server" : k, B, `CODE-B-${k}`]);
}
const bNote = await seed("meeting_notes", { title: "B's note", visibility: "team", created_by: UB.staff, tenant_id: B });

// ── 3. B reaches nothing of A's ─────────────────────────────────────────────────────────────────────────────────────────
for (const [k, u] of Object.entries(UB)) {
  const r = await reach(u);
  const leaks = TABLES.filter((t) => r[t].some((x) => typeof x === "number" && x > 0)).map((t) => ({ t, got: r[t] }));
  ok(`B's ${k}: reads, updates and deletes none of A's rows, on all ${TABLES.length} tables`, leaks.length === 0, leaks);
}
{
  const tries = [
    ["note_addenda", `insert into public.note_addenda (note_id, body, created_by) values ($1, 'x', $2)`, [W.note.id, UB.owner]],
    ["note_files", `insert into public.note_files (note_id, path, name, created_by) values ($1, 'p', 'n', $2)`, [W.note.id, UB.owner]],
    ["offer_events", `insert into public.offer_events (offer_id, kind) values ($1, 'edited')`, [W.offer.id]],
    ["agreement_hours", `insert into public.agreement_hours (agreement_id, activity, hours) values ($1, 'x', 1)`, [W.agr.id]],
    ["initiative_goals", `insert into public.initiative_goals (initiative_id, goal_id) values ($1, $2)`, [W.initiative.id, W.goal.id]],
    ["site_copy", `insert into public.site_copy (key, value) values ('b-hero', 'x')`, []],
    ["subscription_plans", `insert into public.subscription_plans (key, label) values ('b-plan', 'x')`, []],
    ["spend_categories", `insert into public.spend_categories (slug, label) values ('b-cat', 'x')`, []],
    ["kpi_snapshots", `insert into public.kpi_snapshots (metric, period, value) values ('m', '2026-12-02', 1)`, []],
    ["os_workstreams", `insert into public.os_workstreams (name, owner) values ('b-ws', 'x')`, []],
  ];
  const got = [];
  for (const [t, sql, p] of tries) { const r = await as(UB.owner, sql, p); if (!r.error) got.push(t); }
  ok("B's owner cannot file a row under A's parent, nor write the founding business's keyed tables", got.length === 0, got);
  const own = await as(UB.staff, `insert into public.note_addenda (note_id, body, created_by) values ($1, 'mine', $2) returning tenant_id`, [bNote.id, UB.staff]);
  ok("…while B's crew adds to B's own note, filed under B", own.rows?.[0]?.tenant_id === B, own);
  const moved = await as(UB.staff, `update public.note_addenda set note_id = $1 where note_id = $2`, [W.note.id, bNote.id]);
  ok("…and cannot move B's row under A's note", !!moved.error || moved.n === 0, moved);
}
{
  const leaks = [];
  for (const [f, sql, p] of CALLS) {
    const r = await as(UB.owner, sql, p);
    if (!(r.code === "42501" && /another business/.test(r.error ?? ""))) leaks.push({ f, got: shape(r) });
  }
  ok(`B's owner: all ${CALLS.length} wrapped functions refuse A's rows (42501, another business)`, leaks.length === 0, leaks);
}

// ── 3b. the reviewer's receive_lot attack, and the three that answered from every business ───────────────────────────
{
  const atk = await as(UB.staff, `select (public.receive_lot('mkt-a', 'Cacao', 3, null, null, null, $1)).*`, [W.expense.id]);
  ok("receive_lot: B's crew cannot receive onto A's shelf, read A's hand count, or link A's purchase (42501)", atk.code === "42501" && /another business/.test(atk.error), atk);
  // and a row of B's under the same shelf name no longer hides A's opening balance (the 'any ledger rows' check)
  await db.exec(`set session_replication_role = replica; insert into public.inventory_ledger (item, market, tenant_id, qty, kind, note) values ('Cacao', 'mkt-a', '${B}', 1, 'restock', 'B'); set session_replication_role = origin;`);
  const aRecv = await as(UA.staff, ["select public.receive_lot('mkt-a', 'Cacao', 5)", `select sum(qty) total from public.inventory_ledger where item = 'Cacao' and market = 'mkt-a' and tenant_id = $1`], [A]);
  ok("receive_lot: with B's row on the same shelf name, A's receipt still opens at A's hand count (A's ledger 142, not 5)", Number(aRecv.rows?.[0]?.total) === 142, aRecv);
  const rB = await as(UB.staff, `select count(*)::int n from public.resolve_ingredient('cacao', 'mkt-a')`);
  ok("resolve_ingredient: B's crew gets none of A's shelf items", rB.rows?.[0]?.n === 0, rB);
  const cB = await as(UB.staff, `select vessels from public.market_brew_capacity('mkt-a')`);
  ok("market_brew_capacity: B's crew counts none of A's vessels", cB.rows?.[0]?.vessels === 0, cB);
  const wB = await as(UB.staff, `select public.leave_waitlist('wait@a.test') n`);
  ok("leave_waitlist: B's crew clears none of A's waitlist", wB.rows?.[0]?.n === 0 && Number((await q1(`select count(*) n from public.delivery_waitlist where email = 'wait@a.test'`)).n) === 1, wB);
}

// ── 3c. the audit itself: a function that MENTIONS the business but never uses it fails ─────────────────────────────────
{
  const unused = `declare tid uuid := public.effective_tenant(); begin if not public.is_admin() then raise exception 'no'; end if;
    update public.expenses set status = 'paid' where id = p_id; end`;
  const used = `declare tid uuid := public.effective_tenant(); begin update public.expenses set status = 'paid' where id = p_id and tenant_id = tid; end`;
  const fetched = `declare o public.expenses; tid uuid := public.effective_tenant(); begin select * into o from public.expenses where id = p_id and tenant_id = tid for update;
    update public.expenses set status = 'paid' where id = o.id; end`;
  ok("audit rule: tid := effective_tenant() never used, update by id → not bounded", definerBounded(unused).ok === false, definerBounded(unused));
  ok("audit rule: the business in the update's own predicate → bounded", definerBounded(used).ok === true);
  ok("audit rule: update keyed off a row fetched under the business → bounded", definerBounded(fetched).ok === true);
  // the re-review's three: one scoped read then any row by id; the business under an OR; the guard only inside a string
  const FAKES = {
    zz_unused_tid: unused,
    zz_scoped_then_any: `declare tid uuid := public.effective_tenant(); a public.expenses; b public.expenses; begin
      select * into a from public.expenses where id = p_id and tenant_id = tid;
      select * into b from public.expenses where id = p_other; end`,
    zz_or_predicate: `declare tid uuid := public.effective_tenant(); n int; begin
      select count(*) into n from public.expenses where id = p_id or tenant_id = tid;
      update public.expenses set status = 'paid' where id = p_id; end`,
    zz_string_guard: `begin raise notice 'checked in_founding_business() and business_row_ok(x)';
      if false then raise exception 'not in_founding_business()'; end if;
      update public.expenses set status = 'paid' where id = p_id; end`,
  };
  for (const [n, body] of Object.entries(FAKES)) ok(`audit rule: ${n} → not bounded`, definerBounded(body).ok === false, definerBounded(body));
  for (const [n, body] of Object.entries(FAKES)) {
    await db.exec(`create function public.${n}(p_id uuid, p_other uuid default null) returns void language plpgsql security definer set search_path = public as $z$ ${body} $z$;
      revoke all on function public.${n}(uuid, uuid) from public, anon, authenticated; grant execute on function public.${n}(uuid, uuid) to authenticated;`);
  }
  const f = judge(await inventoryOf(db), allow);
  for (const n of Object.keys(FAKES)) ok(`audit: a fake migration with ${n} FAILS the full audit`, f.some((x) => x.kind === "function" && x.name === `${n}(p_id uuid, p_other uuid)`), f.filter((x) => x.kind === "function"));
  ok("audit: and nothing else in the schema fails it", f.filter((x) => !Object.keys(FAKES).some((n) => x.name.startsWith(n + "("))).length === 0, f);
  for (const n of Object.keys(FAKES)) await db.exec(`drop function public.${n}(uuid, uuid)`);
}

// ── 4. platform authority only where declared ───────────────────────────────────────────────────────────────────────────
// Platform authority is an explicit grant (the owner's decision): never inherited from any business role.
// is_platform_admin() is an invoker SQL function that names auth.uid(), so its caller needs USAGE on schema auth — which
// Supabase grants anon and authenticated by default; the fixture stands auth up without it.
await db.exec(`grant usage on schema auth to anon, authenticated`);
{
  const pa = async (u) => (await as(u, `select public.is_platform_admin() v`)).rows?.[0]?.v;
  ok("platform: A's owner and admin (founding business) do NOT hold platform authority without a grant", (await pa(UA.owner)) === false && (await pa(UA.admin)) === false);
  ok("platform: 0480 granted nobody", Number((await q1(`select count(*) n from public.platform_admins`)).n) === 0);
  ok("platform: is_platform_owner() is gone — one platform authority, granted", !(await q1(`select to_regprocedure('public.is_platform_owner()') f`)).f);
  const self = await as(UA.owner, `insert into public.platform_admins (user_id, granted_by, note) values ($1, 'me', 'self')`, [UA.owner]);
  ok("platform: an owner cannot grant themselves (no API write path)", !!self.error, self);
  const selfB = await as(UB.admin, `insert into public.platform_admins (user_id, granted_by, note) values ($1, 'me', 'self')`, [UB.admin]);
  ok("platform: nor can another business's admin", !!selfB.error, selfB);
  ok("platform: anon cannot even ask", !!(await as(null, `select public.is_platform_admin()`)).error);
  // the owner grants one person, as the header says (the database owner, in the SQL editor)
  await q(`insert into public.platform_admins (user_id, granted_by, note) values ($1, 'owner, SQL editor', 'test grant')`, [UB.staff]);
  ok("platform: a granted person holds it (with their second step)", (await pa(UB.staff)) === true);
  ok("platform: and sees only their own grant; others see none", (await as(UB.staff, `select count(*)::int n from public.platform_admins`)).rows?.[0]?.n === 1
    && (await as(UA.owner, `select count(*)::int n from public.platform_admins`)).rows?.[0]?.n === 0);
  const upd = await as(UB.staff, `update public.platform_admins set note = 'x' where user_id = $1`, [UB.staff]);
  const del = await as(UB.staff, `delete from public.platform_admins where user_id = $1`, [UB.staff]);
  ok("platform: a granted person cannot change or drop their grant through the API", (!!upd.error || upd.n === 0) && (!!del.error || del.n === 0), { upd, del });
  const r = await reach(UB.staff);
  ok("platform: the grant opens only what is declared to need it (nothing yet) — B's granted crew still reaches none of A's rows",
    !TABLES.some((t) => r[t].some((x) => typeof x === "number" && x > 0)), TABLES.filter((t) => r[t].some((x) => typeof x === "number" && x > 0)));
  const sw = await as(UB.staff, `select public.admin_set_offline()`);
  ok("platform: …nor the founding business's truck switches", !!sw.error, sw);
  await q(`delete from public.platform_admins`);
}
ok("is_admin() still says B's admin is an admin — of B", (await as(UB.admin, `select public.is_admin() v`)).rows?.[0]?.v === true);
ok("A's owner reads the owner allow-list; B's owner does not", (await as(UA.owner, `select count(*)::int n from public.admin_emails`)).rows?.[0]?.n >= 1
  && (await as(UB.owner, `select count(*)::int n from public.admin_emails`)).rows?.[0]?.n === 0);
ok("A's crew reads the migration ledger; B's crew does not", (await as(UA.staff, `select count(*)::int n from public.schema_migrations`)).rows?.[0]?.n > 400
  && (await as(UB.staff, `select count(*)::int n from public.schema_migrations`)).rows?.[0]?.n === 0);

// ── 4b. TRUNCATE, TRIGGER, REFERENCES: never the API roles' ──────────────────────────────────────────────────────────
{
  const n = Number((await q1(`select count(*) n from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','f')
    and (has_table_privilege('anon', c.oid, 'truncate') or has_table_privilege('authenticated', c.oid, 'truncate') or has_table_privilege('anon', c.oid, 'trigger')
      or has_table_privilege('authenticated', c.oid, 'trigger') or has_table_privilege('anon', c.oid, 'references') or has_table_privilege('authenticated', c.oid, 'references'))`)).n);
  ok("no relation in public lets anon or authenticated TRUNCATE, TRIGGER or REFERENCE it", n === 0, n);
  const tA = await as(UA.owner, `truncate public.site_copy`), tB = await as(UB.owner, `truncate public.customer_messages`), tN = await as(null, `truncate public.square_refunds`);
  ok("TRUNCATE is refused to A's owner, B's owner and anon (42501)", [tA, tB, tN].every((r) => r.code === "42501"), [tA, tB, tN]);
  ok("…and A's rows are all still there", Number((await q1(`select count(*) n from public.site_copy`)).n) >= 1 && Number((await q1(`select count(*) n from public.customer_messages`)).n) >= 1);
  await db.exec(`create table public.zz_later (id int primary key); alter table public.zz_later enable row level security;`);
  ok("a table made later does not hand TRUNCATE to the API roles (default privileges)",
    (await q1(`select has_table_privilege('authenticated', 'public.zz_later', 'truncate') a, has_table_privilege('anon', 'public.zz_later', 'truncate') b`)).a === false);
  await db.exec(`drop table public.zz_later`);
}

// ── 4c. field_ops_drift: the caller's business, signed in only ───────────────────────────────────────────────────────────
{
  const anon = await as(null, `select * from public.field_ops_drift()`);
  ok("field_ops_drift: refused signed out", anon.code === "42501", anon);
  const a = (await as(UA.staff, `select n from public.field_ops_drift() where chk = 'field_ops missing'`)).rows?.[0]?.n;
  const b = (await as(UB.staff, `select n from public.field_ops_drift() where chk = 'field_ops missing'`)).rows?.[0]?.n;
  ok("field_ops_drift: A's crew counts A's drift; B's crew counts none of it", Number(a) >= 1 && Number(b) === 0, { a, b });
}

// ── 5. anon and links unchanged ─────────────────────────────────────────────────────────────────────────────────────────
{
  const now = await reach(null);
  ok("anon: exactly what it read and wrote before (after B exists too)", TABLES.every((t) => J(now[t]) === J(beforeReach.anon[t])), TABLES.filter((t) => J(now[t]) !== J(beforeReach.anon[t])));
  ok("anon still reads the storefront's site copy", (await as(null, `select value from public.site_copy where key = 'hero'`)).rows?.[0]?.value === "Brewed for you");
  ok("anon still reads market_live", (await as(null, `select count(*)::int n from public.market_live`)).rows?.[0]?.n >= 1);
  const vlinkAfter = await q(`select proname, md5(prosrc) m from pg_proc where pronamespace = 'public'::regnamespace and proname like 'vision\\_share%' escape '\\' or proname = 'vision_shared' order by 1`);
  ok("links: vision_shared and every vision_share_* function are byte-identical", J(vlinkAfter) === J(vlinkBefore) && vlinkBefore.length > 5, { before: vlinkBefore.length, after: vlinkAfter.length });
  ok("links: a signed-out link call answers as before", shape(await as(null, `select public.vision_shared('no-such-token')`)) === anonLinkBefore);
}

// ── 6. storage ─────────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const aStaff = await seen(UA.staff), bStaff = await seen(UB.staff), bOwner = await seen(UB.owner), bMember = await seen(UB.member), aOwner = await seen(UA.owner);
  ok("storage: A's crew and owner read exactly the files they read before 0480", J(aStaff) === J(storageBefore.staff) && J(aOwner) === J(storageBefore.owner) && aStaff.includes("receipts"),
    { aStaff, before: storageBefore });
  ok("storage: B's crew and owner read none of A's files", !bStaff.some((b) => b !== "avatars") && !bOwner.some((b) => b !== "avatars"), { bStaff, bOwner });
  ok("storage: B's member still reads their own avatar", bMember.includes("avatars"), bMember);
  const up = await as(UB.staff, `insert into storage.objects (bucket_id, name) values ('receipts', 'r/b.pdf')`);
  ok("storage: B's crew cannot put a file in the founding business's receipts", !!up.error, up);
  const upA = await as(UA.staff, `insert into storage.objects (bucket_id, name) values ('receipts', 'r/a2.pdf')`);
  ok("storage: A's crew still can", !upA.error, upA);
}

// ── control: the harness sees a leak when there is one ─────────────────────────────────────────────────────────────────
// Take one boundary away (in a transaction, rolled back): B's admin now reaches A's site copy — so the zeros above are the
// boundary's doing, not a harness that cannot see.
{
  await db.exec("begin");
  await db.exec(`drop policy "business boundary" on public.site_copy`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`, [UB.admin, J({ sub: UB.admin, role: "authenticated" })]);
  await db.exec("set local role authenticated");
  const n = (await db.query(`update public.site_copy set value = value`)).affectedRows;
  await db.exec("rollback");
  ok("control: without its boundary, B's admin would change A's site copy (as before 0480)", n >= 1, n);
}

console.log(`TENANT BOUNDARY (0480): ${pass} passed, ${fail} failed`);
await db.close();
process.exit(fail ? 1 : 0);
