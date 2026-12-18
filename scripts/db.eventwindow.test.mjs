// 0482 · LIVE IS THE SWITCH AND THE CALENDAR (2026-12-16; docs/incidents/2026-11-20-stale-live-event.md) — replayed in
// PGlite. What it holds:
//   1. before 0482 an order placed weeks after a one-day event is filed under it (the bug, production's rule);
//   2. after 0482: the window (authorized start → end of the last day, Eastern), undated never, the tiebreak, the business
//      boundary, a delayed Square webhook filed at the sale's own time, every Square writer held to the rule;
//   3. THE APP AND THE DATABASE NEVER DISAGREE: lib/eventLive (compiled) and SQL event_live_at / event_clock /
//      event_for_sale are run over the same table of cases;
//   4. with and without 0480 (the business boundary, held): 0480 then 0482, and 0482 then 0480, file the same way;
//   5. the rollback puts 0024/0219/0376's definitions back.
//   node scripts/db.eventwindow.test.mjs
import { readFileSync, existsSync } from "node:fs";
import { fullSchema } from "./fixtures/schema.full.mjs";
import { libLoader } from "./fixtures/chargeonce.mjs";

let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}${got !== undefined ? ` → ${JSON.stringify(got).slice(0, 500)}` : ""}`); } };
const R = (f) => readFileSync(f, "utf8");
const M0482 = R("supabase/migrations/0482_live_is_the_switch_and_the_calendar.sql");
const RB0482 = R("supabase/cleanup/0482_rollback.sql");
// 0480 is held on its own branch; once it lands here, the migration itself is read.
const M0480 = R(existsSync("supabase/migrations/0480_business_boundary.sql") ? "supabase/migrations/0480_business_boundary.sql" : "scripts/fixtures/held/0480_business_boundary.sql");
const EL = libLoader()("lib/eventLive.ts");
const T = "00000000-0000-0000-0000-000000000001";
const B2 = "00000000-0000-0000-0000-0000000000b2";

const ins = async (db, { title, day = null, plan_days = 1, start_time = null, live = true, tenant = T, id = null }) =>
  (await db.query(`insert into public.events (${id ? "id, " : ""}title, day, plan_days, start_time, is_live, tenant_id)
                   values (${id ? "$7, " : ""}$1, $2::date, $3, $4, $5, $6) returning id`,
    id ? [title, day, plan_days, start_time, live, tenant, id] : [title, day, plan_days, start_time, live, tenant])).rows[0].id;
const order = async (db, at = null) => (await db.query(
  `insert into public.orders (status, items, total_cents${at ? ", created_at" : ""}) values ('new', '{}'::text[], 500${at ? ", $1::timestamptz" : ""}) returning event_id`, at ? [at] : [])).rows[0].event_id;
// Off, and (after 0482) switched off long ago: a fixture's switch thrown off a second ago would otherwise still take a late
// webhook's sale (the 72-hour grace) in the cases that follow.
const offAll = (db) => db.exec(`update public.events set is_live = false where is_live;
  do $$ begin if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'live_ended_at')
  then update public.events set live_ended_at = now() - interval '30 days' where live_ended_at is not null; end if; end $$;`);
// Several switched on at once is what the tiebreak is for; 0024's unique index keeps it to one in practice.
const allowMany = (db) => db.exec(`drop index if exists public.events_one_live`);
const nowEt = async (db) => (await db.query(`select to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD') d, to_char(now() at time zone 'America/New_York', 'HH24:MI') t`)).rows[0];
const shiftDay = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// ── 1 · before 0482 ──
const db = await fullSchema({ before: "0479" });
const today = (await nowEt(db)).d;
const PRE = R("supabase/checks/0482_prepaste.sql"), POST = R("supabase/checks/0482_postpaste.sql");
const pre = (await db.query(PRE)).rows;
ok("0482 pre-paste check: every row t on a replay of production (0478)", pre.length >= 9 && pre.every((r) => r.as_expected === true), pre.filter((r) => r.as_expected !== true).map((r) => r.what));
const stale = await ins(db, { title: "C.O.R.E. Strong Pilates (fixture)", day: shiftDay(today, -26) });
ok("before 0482: an order placed 26 days after a one-day event whose switch is still on is filed under it — the bug", (await order(db)) === stale);
await offAll(db);

// ── 0482's pre-check: the replay holds production's three definitions (read 2026-12-16), and a changed one stops it ──
const PROD_MD5 = { active_event_id: "e4421c15abbe50d2e78a47828270b92c", stamp_order_event: "e7baa1fc144a47c5d8807df22e0c1dab", pass_watchdog: "74294e0559fc622707185cb2cda8a871" };
const md5s = Object.fromEntries((await db.query(`select proname, md5(btrim(regexp_replace(regexp_replace(prosrc, '--[^\\n]*', '', 'g'), '\\s+', ' ', 'g'))) m from pg_proc
  where pronamespace = 'public'::regnamespace and proname in ('active_event_id', 'stamp_order_event', 'pass_watchdog')`)).rows.map((r) => [r.proname, r.m]));
ok("pre-check: the replay's three definitions are production's, fingerprint for fingerprint", JSON.stringify(md5s) === JSON.stringify(Object.fromEntries(Object.keys(PROD_MD5).sort().map((k) => [k, PROD_MD5[k]]))), md5s);
{
  const d0 = await fullSchema({ before: "0479" });
  await d0.exec(`create or replace function public.active_event_id() returns uuid language sql stable security definer set search_path = public as $$ select null::uuid $$;`);
  const stopped = await d0.exec(M0482).then(() => null, (e) => String(e.message));
  await d0.exec("rollback").catch(() => {});   // the paste's own transaction, stopped
  ok("pre-check: a changed active_event_id stops 0482 before anything is applied", /not the definition this was written against/.test(stopped ?? "")
    && (await d0.query(`select to_regprocedure('public.event_for_sale(uuid,timestamptz)') r`)).rows[0].r === null, stopped);
}

// ── 2 · 0482 ──
await db.exec(M0482);
{
  const post = (await db.query(POST)).rows.filter((r) => !/historical alert/.test(r.what));   // that row is production's own alert
  ok("0482 post-paste check: every row t", post.length >= 10 && post.every((r) => r.as_expected === true), post.filter((r) => r.as_expected !== true).map((r) => r.what));
}
const again482 = await db.exec(M0482).then(() => "ok", (e) => String(e.message));
ok("0482 pasted twice: the second paste changes nothing and does not stop", again482 === "ok", again482);
ok("0482 is on the ledger", (await db.query(`select 1 from public.schema_migrations where version like '0482%'`)).rows.length === 1);
await db.query(`update public.events set is_live = true where id = $1`, [stale]);
ok("the same order now: filed under no event", (await order(db)) === null);
ok("…and the switch itself is untouched", (await db.query(`select is_live from public.events where id = $1`, [stale])).rows[0].is_live === true);
await offAll(db);

// 2a · THE APP AND THE DATABASE: one table of cases, both answers
const CLOCKS = ["10", "10:30", "9:05 am", "6pm", "6:30 PM", "12am", "12pm", "18:30", "0:00", "23:59", "24:00", "13pm", "Noon", "", null, " 7:15pm ", "7.15", "10:60",
  // the review's (2026-12-17): every whitespace JavaScript's \s knows, inside and around; wide digits; seconds
  "\t10", "\n6pm", "\u00a06pm", "6:30\u202fPM", "6:30\u00a0PM", "10\t", "\u3000 10", "１０", "10 pm", "10:00:00", "6 PM ", "6\t\tpm", "\ufeff7am", "7\u2009am", "\r\n9:15\v"];
const sqlClock = async (v) => (await db.query(`select to_char(public.event_clock($1), 'HH24:MI') c`, [v])).rows[0].c;
const clockDiff = [];
for (const c of CLOCKS) { const a = EL.eventClock(c), b = await sqlClock(c); if (a !== b) clockDiff.push({ c, app: a, db: b }); }
ok("event_clock: the app and the database read every start time the same", clockDiff.length === 0, clockDiff);

const CASES = [];
for (const dOff of [-27, -2, -1, 0, 1, 3]) for (const plan of [1, 2, 3]) for (const st of [null, "00:00", "10", "6pm", "Noon"]) for (const live of [true, false]) CASES.push({ day: shiftDay(today, dOff), plan_days: plan, start_time: st, is_live: live });
CASES.push({ day: null, plan_days: 1, start_time: null, is_live: true }, { day: null, plan_days: 1, start_time: "10", is_live: true });
const INSTANTS = [
  "now()", "now() - interval '3 hours'", "now() + interval '3 hours'", "now() - interval '1 day'", "now() - interval '20 days'",
  `('${today} 09:59'::timestamp at time zone 'America/New_York')`, `('${today} 10:00'::timestamp at time zone 'America/New_York')`,
  `('${today} 23:59:59'::timestamp at time zone 'America/New_York')`, `('${shiftDay(today, 1)} 00:00'::timestamp at time zone 'America/New_York')`,
];
const liveDiff = [];
for (const at of INSTANTS) {
  const atMs = Number((await db.query(`select (extract(epoch from ${at}) * 1000)::bigint ms`)).rows[0].ms);
  for (const c of CASES) {
    const dbv = (await db.query(`select public.event_live_at($1, $2::date, $3, $4, ${at}) v`, [c.is_live, c.day, c.plan_days, c.start_time])).rows[0].v;
    const app = EL.eventIsLiveNow(c, atMs);
    if (dbv !== app) liveDiff.push({ ...c, at, db: dbv, app });
  }
}
ok(`event_live_at: the app and the database agree on ${CASES.length * INSTANTS.length} event × instant cases`, liveDiff.length === 0, liveDiff.slice(0, 4));

// 2a′ · THE DAYS THE CLOCKS CHANGE (the review, 2026-12-17: the app read Eastern's offset at the wrong instant — an hour out
// on 16 cases). Every spring-forward and fall-back day 2026–2030, and the days either side: each start time's opening
// instant and each plan's closing instant, app and database, to the millisecond; then event_live_at a minute either side
// of each. A time that happens twice or never is read as standard time, as Postgres does.
const sundays = (y, m, nth) => { const d = new Date(Date.UTC(y, m, 1)); while (d.getUTCDay() !== 0) d.setUTCDate(d.getUTCDate() + 1); d.setUTCDate(d.getUTCDate() + 7 * (nth - 1)); return d.toISOString().slice(0, 10); };
const DST_DAYS = [];
for (let y = 2026; y <= 2030; y++) for (const d of [sundays(y, 2, 2), sundays(y, 10, 1)]) DST_DAYS.push(shiftDay(d, -1), d, shiftDay(d, 1));
const DST_CLOCKS = [null, "00:00", "0:59", "1:00", "1:30", "1:59", "2:00", "2:30", "2:59", "3:00", "3:30", "4am", "6am", "6:59", "7:00", "10", "6pm", "23:00", "23:59"];
const dstDiff = [], dstLive = [];
let dstN = 0;
for (const day of DST_DAYS) for (const st of DST_CLOCKS) for (const pd of [1, 2]) {
  const r = (await db.query(`select (extract(epoch from (($1::date + coalesce(public.event_clock($2), time '00:00')) at time zone 'America/New_York')) * 1000)::bigint o,
                                    (extract(epoch from ((($1::date + $3::int)::timestamp) at time zone 'America/New_York')) * 1000)::bigint c`, [day, st, pd])).rows[0];
  const w = EL.eventWindow({ day, plan_days: pd, start_time: st, is_live: true });
  dstN++;
  if (Number(r.o) !== w.opensMs || Number(r.c) !== w.closesMs) dstDiff.push({ day, st, pd, db: [new Date(Number(r.o)).toISOString(), new Date(Number(r.c)).toISOString()], app: [new Date(w.opensMs).toISOString(), new Date(w.closesMs).toISOString()] });
  for (const atMs of [w.opensMs - 60000, w.opensMs, w.closesMs - 60000, w.closesMs]) {
    const dbv = (await db.query(`select public.event_live_at(true, $1::date, $2, $3, to_timestamp($4::double precision / 1000)) v`, [day, pd, st, atMs])).rows[0].v;
    if (dbv !== EL.eventIsLiveNow({ day, plan_days: pd, start_time: st, is_live: true }, atMs)) dstLive.push({ day, st, pd, at: new Date(atMs).toISOString(), db: dbv });
  }
}
ok(`DST: the app and the database open and close ${dstN} windows on the clock-change days 2026–2030 at the same instant`, dstDiff.length === 0, dstDiff.slice(0, 4));
ok(`DST: …and agree on live a minute either side of each (${dstN * 4} cases)`, dstLive.length === 0, dstLive.slice(0, 4));
ok("DST: 6am on the spring-forward day is 10:00Z; 1:30 on the fall-back day is read as standard time, 06:30Z (Postgres's choice)",
  EL.eventWindow({ day: "2026-03-08", start_time: "6am", is_live: true }).opensMs === Date.parse("2026-03-08T10:00:00Z")
  && EL.eventWindow({ day: "2026-11-01", start_time: "1:30", is_live: true }).opensMs === Date.parse("2026-11-01T06:30:00Z")
  && EL.eventWindow({ day: "2026-03-08", start_time: "2:30", is_live: true }).opensMs === Date.parse("2026-03-08T07:30:00Z"));

// 2b · the window, by orders the trigger files
const hourAgo = (await db.query(`select to_char((now() - interval '1 hour') at time zone 'America/New_York', 'HH24:MI') t`)).rows[0].t;
const hourOn = (await db.query(`select to_char((now() + interval '1 hour') at time zone 'America/New_York', 'HH24:MI') t`)).rows[0].t;
const sameDayAhead = (await db.query(`select ((now() + interval '1 hour') at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date v`)).rows[0].v;
const sameDayBehind = (await db.query(`select ((now() - interval '1 hour') at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date v`)).rows[0].v;
if (sameDayBehind) {
  const started = await ins(db, { title: "Started an hour ago (fixture)", day: today, start_time: hourAgo });
  ok("today, its start an hour behind: an order is filed under it", (await order(db)) === started);
  await offAll(db);
}
if (sameDayAhead) {
  await ins(db, { title: "Starts in an hour (fixture)", day: today, start_time: hourOn });
  ok("1 · today, switched on, its authorized start an hour ahead: an order is filed under NOTHING yet", (await order(db)) === null);
  await offAll(db);
}
await ins(db, { title: "Tomorrow (fixture)", day: shiftDay(today, 1) });
ok("1 · a future event switched on early attracts nothing", (await order(db)) === null);
await offAll(db);
const day2 = await ins(db, { title: "Two days, on day 2 (fixture)", day: shiftDay(today, -1), plan_days: 2 });
ok("day 2 of a two-day event takes the order", (await order(db)) === day2);
await offAll(db);
await ins(db, { title: "Two days, over (fixture)", day: shiftDay(today, -2), plan_days: 2 });
ok("the day after a two-day event's last day: nothing", (await order(db)) === null);
await offAll(db);
await ins(db, { title: "Undated (fixture)" });
ok("2 · an undated event switched on is never live — an order is filed under nothing", (await order(db)) === null);
await offAll(db);

// 2c · 4 · the tiebreak (two switched on — the unique index dropped for this case only)
await allowMany(db);
const early = await ins(db, { title: "Started at 00:00 (fixture)", day: today, start_time: null });
const later = await ins(db, { title: "Started yesterday, 2 days (fixture)", day: shiftDay(today, -1), plan_days: 2, start_time: "6pm" });
ok("4 · two qualify: the latest start wins (today 00:00 beats yesterday 6pm)", (await order(db)) === early);
const tieA = await ins(db, { title: "Tie A (fixture)", day: today, start_time: "00:00", id: "00000000-0000-4000-8000-00000000000a" });
const tieF = await ins(db, { title: "Tie F (fixture)", day: today, start_time: "0:00", id: "00000000-0000-4000-8000-00000000000f" });
await db.query(`update public.events set is_live = false where id = $1`, [early]);
ok("4 · the same start: the greatest id wins", (await order(db)) === tieF);
const rows = (await db.query(`select id, is_live, to_char(day, 'YYYY-MM-DD') as day, plan_days, start_time, tenant_id from public.events where is_live`)).rows;
ok("4 · the app's eventForSale picks the same event as event_for_sale", EL.eventForSale(rows, Date.now(), T)?.id === tieF && later && tieA, EL.eventForSale(rows, Date.now(), T)?.id);
await offAll(db);

// 2d · 5 · the business boundary
// A second business is refused by 0305's guard unless opened on purpose — opened here, for this fixture only.
await db.exec(`set gt3.allow_second_tenant = 'on'`);
await db.query(`insert into public.tenants (id, slug, name) values ($1, 'second-fixture', 'Second business (fixture)') on conflict do nothing`, [B2]);
await db.exec(`reset gt3.allow_second_tenant`);
const other = await ins(db, { title: "Another business's event (fixture)", day: today, tenant: B2 });
ok("5 · an order of this business is never filed under another business's live event", (await order(db)) === null);
ok("5 · …and the app's twin agrees", EL.eventForSale([{ id: other, is_live: true, day: today, plan_days: 1, start_time: null, tenant_id: B2 }], Date.now(), T) === null);
const mine = await ins(db, { title: "Ours (fixture)", day: today });
const wrong = await db.query(`insert into public.orders (status, items, total_cents, event_id) values ('new', '{}'::text[], 500, $1)`, [other]).then(() => "written", (e) => e.code);
ok("5 · an order naming another business's event is refused (42501)", wrong === "42501", wrong);
ok("5 · our own live event is filed", (await order(db)) === mine);
await offAll(db);
await db.exec(`create index if not exists events_one_live on public.events (is_live) where is_live = true`).catch(() => {});

// 2e · 3 · Square: a delayed webhook, at the sale's own time; every writer held to the rule
await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if; end $$;`);
const yest = await ins(db, { title: "Yesterday's market (fixture)", day: shiftDay(today, -1) });
const paidYesterday = (await db.query(`select (('${shiftDay(today, -1)} 14:00')::timestamp at time zone 'America/New_York') t`)).rows[0].t;
const delayed = (await db.query(`select public.record_square_sale('sq-delayed', 1200, $1) e`, [paidYesterday])).rows[0].e;
ok("3 · a webhook arriving today for a sale made at yesterday's event (switch still on) files it under that event — the sale's time, not receipt", delayed === yest, delayed);
const now1 = (await db.query(`select public.record_square_sale('sq-now', 800, now()) e`)).rows[0].e;
ok("3 · the same switch, a sale made today (past its last day): filed under nothing", now1 === null);
const again = (await db.query(`select public.record_square_sale('sq-delayed', 1500, now()) e`)).rows[0].e;
const row = (await db.query(`select event_id, amount_cents from public.event_sales where square_payment_id = 'sq-delayed'`)).rows[0];
ok("3 · Square's later word about the same payment changes only its amount (R10b)", again === yest && row.event_id === yest && row.amount_cents === 1500, row);
await db.query(`insert into public.event_sales (square_payment_id, source, amount_cents, event_id) values ('sq-old-app', 'square', 500, $1)`, [yest]);
ok("6 · an old app writing a Square row naming the bare switch's event is held to the rule (outside its window: filed under nothing)",
  (await db.query(`select event_id from public.event_sales where square_payment_id = 'sq-old-app'`)).rows[0].event_id === null);
{
  const todays = await ins(db, { title: "On now (fixture)", day: today, live: false });
  await db.query(`update public.events set is_live = false where is_live`);
  await db.query(`update public.events set is_live = true where id = $1`, [todays]);
  await db.query(`insert into public.event_sales (square_payment_id, source, amount_cents, event_id) values ('sq-named-live', 'square', 300, $1)`, [todays]);
  await db.query(`insert into public.event_sales (square_payment_id, source, amount_cents) values ('sq-unnamed', 'square', 300)`);
  const got = Object.fromEntries((await db.query(`select square_payment_id, event_id from public.event_sales where square_payment_id in ('sq-named-live', 'sq-unnamed')`)).rows.map((r) => [r.square_payment_id, r.event_id]));
  ok("6 · a Square row naming the event live now keeps it; one naming none is filed by the rule now", got["sq-named-live"] === todays && got["sq-unnamed"] === todays, got);
  await db.query(`update public.events set is_live = false where id = $1`, [todays]);
  await db.query(`update public.events set is_live = true where id = $1`, [yest]);
}
await db.query(`insert into public.event_sales (source, amount_cents, event_id) values ('manual', 900, $1)`, [yest]);
ok("a manual takings row (lib/wrap addTakings) keeps the event the owner named", (await db.query(`select event_id from public.event_sales where source = 'manual'`)).rows[0].event_id === yest);
const future = (await db.query(`select public.record_square_sale('sq-future', 100, now() + interval '2 days') e`)).rows[0].e;
ok("3 · a payment time in the future (a skewed clock) is read as now", future === null);
await offAll(db);

// 2e′ · 2 · A SALE MADE WHILE LIVE, HEARD OF AFTER END EVENT (the review, 2026-12-17)
{
  await offAll(db);
  const ending = await ins(db, { title: "Ending now (fixture)", day: today });
  ok("2 · switched on: no end recorded", (await db.query(`select live_ended_at from public.events where id = $1`, [ending])).rows[0].live_ended_at === null);
  const before = (await db.query(`select public.record_square_sale('sq-before-end', 400, now() - interval '1 minute') e`)).rows[0].e;
  ok("2 · a sale while live: filed under the event", before === ending, before);
  await db.query(`update public.events set is_live = false where id = $1`, [ending]);   // End event (admin_set_event_live writes the same column)
  const ended = (await db.query(`select live_ended_at from public.events where id = $1`, [ending])).rows[0].live_ended_at;
  ok("2 · End event records when the switch went off", ended instanceof Date);
  // Off a moment from now (the same transaction's now() would make the sale below "after"): the sale, a minute ago, is before.
  await db.query(`update public.events set live_ended_at = now() + interval '1 second' where id = $1`, [ending]);
  const late = (await db.query(`select public.record_square_sale('sq-late', 450, now() - interval '1 minute') e`)).rows[0].e;
  ok("2 · a sale made a minute before End event, its webhook arriving after: filed under the event", late === ending, late);
  const replay = (await db.query(`select public.record_square_sale('sq-late', 475, now()) e`)).rows[0].e;
  ok("2 · Square's replay of it later: the same event, the new amount", replay === ending
    && (await db.query(`select amount_cents from public.event_sales where square_payment_id = 'sq-late'`)).rows[0].amount_cents === 475, replay);
  await db.query(`update public.events set live_ended_at = now() - interval '1 minute' where id = $1`, [ending]);
  const after = (await db.query(`select public.record_square_sale('sq-after-end', 500, now()) e`)).rows[0].e;
  ok("2 · a sale made after End event: filed under nothing", after === null, after);
  // The bound: a window long enough to hold both instants (five days, from four days ago).
  await db.query(`update public.events set day = $2::date, plan_days = 6 where id = $1`, [ending, shiftDay(today, -4)]);
  await db.query(`update public.events set live_ended_at = now() - interval '71 hours' where id = $1`, [ending]);
  const inGrace = (await db.query(`select public.record_square_sale('sq-71h', 100, now() - interval '72 hours') e`)).rows[0].e;
  await db.query(`update public.events set live_ended_at = now() - interval '73 hours' where id = $1`, [ending]);
  const pastGrace = (await db.query(`select public.record_square_sale('sq-73h', 100, now() - interval '74 hours') e`)).rows[0].e;
  const replayPast = (await db.query(`select public.record_square_sale('sq-71h', 120, now()) e`)).rows[0].e;
  ok("2 · the grace is 72 hours: switched off 71 hours ago takes the late sale; 73 hours ago, a first word files under nothing; a replay keeps what was filed",
    inGrace === ending && pastGrace === null && replayPast === ending, { inGrace, pastGrace, replayPast });
  // The app's twin, over the same cases (now read from the database).
  const nowMs = Number((await db.query(`select (extract(epoch from now()) * 1000)::bigint n`)).rows[0].n);
  const H = 3_600_000, graceDiff = [];
  let graceN = 0;
  for (const live of [true, false]) for (const endH of [null, -1 / 60, 0.02, -71, -73, -100]) for (const atH of [-1 / 60, -72, -74, -96, 0.5]) {
    const iso = (h) => (h == null ? null : new Date(nowMs + h * H).toISOString());
    const e = { id: ending, is_live: live, day: shiftDay(today, -4), plan_days: 6, start_time: null, tenant_id: T, live_ended_at: iso(endH) };
    const dbv = (await db.query(`select public.event_takes_sale($1, $2::timestamptz, $3::date, $4, $5, to_timestamp($6::double precision / 1000)) v`, [e.is_live, e.live_ended_at, e.day, e.plan_days, e.start_time, nowMs + atH * H])).rows[0].v;
    graceN++;
    if (dbv !== EL.eventTakesSale(e, nowMs + atH * H, nowMs)) graceDiff.push({ live, endH, atH, db: dbv });
  }
  ok(`2 · event_takes_sale: the app and the database agree on ${graceN} switch × off × sale-time cases`, graceDiff.length === 0, graceDiff.slice(0, 4));
  await db.query(`update public.events set is_live = true where id = $1`, [ending]);
  ok("2 · switched back on: the end mark is cleared", (await db.query(`select live_ended_at from public.events where id = $1`, [ending])).rows[0].live_ended_at === null);
  // 5 · an order naming an event: of this business AND inside its window (the review's item 5); never moved to another.
  const ahead = await ins(db, { title: "Next week (fixture)", day: shiftDay(today, 7), live: false });
  const named = async (ev) => (await db.query(`insert into public.orders (status, items, total_cents, event_id) values ('new', '{}'::text[], 500, $1) returning event_id`, [ev])).rows[0].event_id;
  ok("5 · an order naming a future event of this business: filed under no event", (await named(ahead)) === null);
  ok("5 · an order naming the event live now: kept", (await named(ending)) === ending);
  // 4 · an event with no business is nobody's, in both twins.
  await offAll(db);
  const orphan = await ins(db, { title: "No business (fixture)", day: today });
  await db.query(`update public.events set tenant_id = null where id = $1`, [orphan]);
  ok("4 · an event with no business: event_for_sale never chooses it, nor does the app", (await db.query(`select public.event_for_sale($1, now()) e`, [T])).rows[0].e === null
    && (await db.query(`select public.event_for_sale(null, now()) e`)).rows[0].e === null
    && EL.eventForSale([{ id: orphan, is_live: true, day: today, plan_days: 1, start_time: null, tenant_id: null }], Date.now(), T) === null
    && EL.eventForSale([{ id: orphan, is_live: true, day: today, plan_days: 1, start_time: null, tenant_id: null }], Date.now()) === null);
  await offAll(db);
}

// 2f · the watchdog and the grants
ok("pass_watchdog asks event_for_sale", (await db.query(`select prosrc like '%event_for_sale%' v from pg_proc where proname = 'pass_watchdog'`)).rows[0].v === true);
const grants = (await db.query(`select has_function_privilege('authenticated', 'public.record_square_sale(text,int,timestamptz)', 'execute') a,
  has_function_privilege('anon', 'public.event_for_sale(uuid,timestamptz)', 'execute') b, has_function_privilege('authenticated', 'public.active_event_id()', 'execute') c,
  has_function_privilege('service_role', 'public.record_square_sale(text,int,timestamptz)', 'execute') d`)).rows[0];
ok("the webhook's write and the filing rule are the service role's alone (0381)", !grants.a && !grants.b && !grants.c && grants.d, grants);

// ── 5 · rollback ──
{
  const on = await ins(db, { title: "Still on at rollback (fixture)", day: today });
  const stopped = await db.exec(RB0482).then(() => null, (e) => e.message);
  await db.exec("rollback").catch(() => {});
  ok("rollback: refused while an event is switched on (End event first, or revert the app) — and nothing changed",
    /an event is switched on/.test(stopped ?? "") && (await db.query(`select to_regprocedure('public.event_for_sale(uuid,timestamptz)') r`)).rows[0].r !== null, stopped);
  await db.query(`update public.events set is_live = false where id = $1`, [on]);
}
await db.exec(RB0482);
ok("rollback: active_event_id is 0024's again, event_for_sale gone, 0482 off the ledger",
  (await db.query(`select prosrc like '%is_live = true limit 1%' v from pg_proc where proname = 'active_event_id'`)).rows[0].v === true
  && (await db.query(`select to_regprocedure('public.event_for_sale(uuid,timestamptz)') r`)).rows[0].r === null
  && (await db.query(`select 1 from public.schema_migrations where version like '0482%'`)).rows.length === 0);
ok("rollback: the Square trigger is gone (an old app writes as before)", (await db.query(`select 1 from pg_trigger where tgname = 'event_sales_square_rule'`)).rows.length === 0);
ok("rollback: the switch's off trigger and its column are gone", (await db.query(`select 1 from pg_trigger where tgname = 'events_live_ended_at'`)).rows.length === 0
  && (await db.query(`select count(*)::int n from information_schema.columns where table_name = 'events' and column_name = 'live_ended_at'`)).rows[0].n === 0);

// ── 4 · with and without 0480, both orders ──
async function filing(db2) {
  const t = (await nowEt(db2)).d;
  const out = {};
  const s = await ins(db2, { title: "stale", day: shiftDay(t, -26) }); out.stale = await order(db2); await offAll(db2);
  const n = await ins(db2, { title: "now", day: t }); out.now = (await order(db2)) === n; await offAll(db2);
  await ins(db2, { title: "undated" }); out.undated = await order(db2); await offAll(db2);
  out.watchdog = (await db2.query(`select prosrc like '%event_for_sale%' v from pg_proc where proname = 'pass_watchdog'`)).rows[0].v;
  void s;
  return out;
}
const want = JSON.stringify({ stale: null, now: true, undated: null, watchdog: true });
for (const [name, first, second] of [["0480 then 0482", M0480, M0482], ["0482 then 0480", M0482, M0480]]) {
  const d2 = await fullSchema({ before: "0479" });
  let err = null;
  try { await d2.exec(first); await d2.exec(second); } catch (e) { err = String(e.message || e).split("\n")[0]; }
  ok(`4/5 · ${name}: both apply`, err === null, err);
  if (err) continue;
  ok(`4/5 · ${name}: both on the ledger`, (await d2.query(`select count(*)::int n from public.schema_migrations where version like '0480%' or version like '0482%'`)).rows[0].n === 2);
  const got = JSON.stringify(await filing(d2));
  ok(`4/5 · ${name}: orders are filed by the rule — stale and undated under nothing, today's under it — and the watchdog asks it`, got === want, got);
  const wrapped = (await d2.query(`select count(*)::int n from pg_proc where proname = 'admin_set_event_live_pre0480'`)).rows[0].n;
  ok(`4/5 · ${name}: 0480's wrapper on admin_set_event_live is in place (0482 leaves it alone)`, wrapped === 1, wrapped);
}

console.log(`DB EVENT WINDOW (0482): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
