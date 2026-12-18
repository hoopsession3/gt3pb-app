// 0485 — A DEAL IS WORKED IN ONE PLACE (in Postgres, through the real doors and grants). The stages widen and the old words
// still land; a proposal's steps move an account forward only; a deal's facts, the offering library and the operating
// models are the owner's and admins' (crew, signed-out people and another business see none of it, and can't point at
// it); an offering holds references, never a price; approving a model is an owner's act; and on a customer's link an
// approved model carries its customer words and ONLY the rows and figures marked disclosable — labour, costs, margins and
// assumptions never — under the publication contract (published revision; the live gate only takes away). Stand-in
// names only ("Partner A").
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { fullSchema } from "./fixtures/schema.full.mjs";
import { loadTs } from "./search.read.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const M = readFileSync(join(ROOT, "supabase/migrations/0485_a_deal_is_worked_in_one_place.sql"), "utf8");
const DP = loadTs("lib/dealProposal.ts");
let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → ${JSON.stringify(got)?.slice(0, 500)}` : "")); } };
const T1 = "00000000-0000-0000-0000-000000000001", T2 = "0d4e1000-0000-4000-8000-0000000000b2";
const OWNER = "0d4e1000-0000-4000-8000-0000000000a1", ADMIN = "0d4e1000-0000-4000-8000-0000000000a2", CREW = "0d4e1000-0000-4000-8000-0000000000a3", OTHER = "0d4e1000-0000-4000-8000-0000000000a4";

const db = await fullSchema({});
const q = async (s, p) => (await db.query(s, p)).rows, q1 = async (s, p) => (await q(s, p))[0];
await db.exec(`grant usage on schema auth, public to anon, authenticated, service_role;`);   // as Supabase grants it (auth.uid() as the caller)
await db.exec(`create or replace function public.two_step_ok() returns boolean language sql stable as $$ select true $$;`);
await db.exec(`begin; set local gt3.allow_second_tenant = 'on'; insert into public.tenants (id, slug, name) values ('${T2}', 'other-business-dp', 'Other business') on conflict do nothing; commit;`);
for (const [id, role, t] of [[OWNER, "owner", T1], [ADMIN, "admin", T1], [CREW, "server", T1], [OTHER, "owner", T2]]) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [id, `${role}-${id.slice(-2)}@example.test`]);
  await q(`update public.profiles set role = $2, tenant_id = $3 where id = $1`, [id, role, t]);
}
const as = async (uid, sql, p) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
  try { return (await db.query(sql, p)).rows; } catch (e) { return { error: e.message, code: e.code }; } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
};
const anon = async (sql, p) => { await db.exec(`set role anon;`); try { return (await db.query(sql, p)).rows; } catch (e) { return { error: e.message, code: e.code }; } finally { await db.exec(`reset role;`); } };
const door = async (t) => { await db.exec(`set role anon;`); try { return (await db.query(`select public.vision_shared($1) v`, [t])).rows[0].v; } catch (e) { return { code: e.code, error: e.message }; } finally { await db.exec(`reset role;`); } };
const review = async (uid, share, draft) => { const r = await as(uid, `select public.vision_share_review($1, $2::jsonb) v`, [share, draft == null ? null : JSON.stringify(draft)]); return r.error ? r : r[0].v; };
const publish = async (uid, share, draft) => { const r = await review(uid, share, draft); if (r.error) return r; const p = await as(uid, `select public.vision_share_publish($1, $2::jsonb, $3, $4::text[]) v`, [share, JSON.stringify(draft ?? {}), r.fingerprint, r.material]); return p.error ? p : p[0].v; };

// ── the migration ran (fullSchema applies every file), and runs again changing nothing ─────────────────────────────────

{ const before = (await q1(`select count(*)::int n from pg_policies where tablename in ('deal_facts','offerings','offering_items','deal_models','deal_model_offerings')`)).n;
  let err = null; try { await db.exec(M); } catch (e) { err = e.message; }
  const after = (await q1(`select count(*)::int n from pg_policies where tablename in ('deal_facts','offerings','offering_items','deal_models','deal_model_offerings')`)).n;
  ok("a second run of 0485 changes nothing", err === null && before === after && before === 10, { err, before, after });
  ok("…and keeps one wrapped payload and one wrapped live function", (await q1(`select count(*)::int n from pg_proc where proname in ('vision_share_payload_0478','vision_share_live_0478')`)).n === 2); }

// ── the stages ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const vendor = (await q1(`insert into public.vendors (name, vendor_type, tenant_id) values ('Partner A', 'cafe', $1) returning id`, [T1])).id;
const opp = async (stage) => (await q1(`insert into public.opportunities (vendor_id, stage, tenant_id) values ($1, $2, $3) returning id, stage`, [vendor, stage, T1]));
{ const w = await opp("warm"), s = await opp("sampled"), p = await opp("pilot");
  ok("a retired word lands where 0485 moved its rows: warm → engagement, sampled → discovery, pilot → launch", w.stage === "engagement" && s.stage === "discovery" && p.stage === "launch", [w.stage, s.stage, p.stage]);
  await q(`update public.opportunities set stage = 'warm' where id = $1`, [p.id]);
  ok("…on an update too", (await q1(`select stage from public.opportunities where id = $1`, [p.id])).stage === "engagement");
  let refused = false; try { await opp("talking"); } catch { refused = true; }
  ok("a word on neither list is refused", refused);
  const all = ["lead", "engagement", "discovery", "solution", "proposal_sent", "negotiation", "agreement", "launch", "live", "expand", "lost"];
  let okAll = true; for (const st of all) { try { const r = await opp(st); okAll = okAll && r.stage === st; } catch { okAll = false; } }
  ok("every stage of the deal's way is allowed, as itself", okAll);
  ok("lib/dealStages names the same eleven, in the check's order", JSON.stringify(loadTs("lib/dealStages.ts").STAGE_KEYS) === JSON.stringify(all)); }

// ── a proposal's steps move the account forward only ──────────────────────────────────────────────────────────────────
{ const d = await opp("discovery"), l = await opp("launch");
  const step = (uid, id, to) => as(uid, `select (public.advance_proposal($1, $2, null)).status s`, [id, to]);
  await step(OWNER, d.id, "sent");
  ok("sent: discovery → proposal submitted", (await q1(`select stage from public.opportunities where id = $1`, [d.id])).stage === "proposal_sent");
  await step(OWNER, d.id, "negotiating");
  ok("negotiating → negotiation", (await q1(`select stage from public.opportunities where id = $1`, [d.id])).stage === "negotiation");
  await step(OWNER, d.id, "won");
  ok("won → agreement (launch and live come after)", (await q1(`select stage from public.opportunities where id = $1`, [d.id])).stage === "agreement");
  await step(OWNER, l.id, "sent");
  ok("a proposal never moves an account backward (launch stays launch on 'sent')", (await q1(`select stage from public.opportunities where id = $1`, [l.id])).stage === "launch");
  const TS = loadTs("lib/dealStages.ts");
  ok("lib/dealStages stageAfterProposal says the same", TS.stageAfterProposal("discovery", "sent") === "proposal_sent" && TS.stageAfterProposal("launch", "sent") === "launch" && TS.stageAfterProposal("negotiation", "won") === "agreement"); }

// ── a deal's facts: the owner's and admins', the business's ──────────────────────────────────────────────────────────
const O = (await opp("discovery")).id;
{ const r = await as(OWNER, `insert into public.deal_facts (opportunity_id, kind, title, provenance, topic) values ($1, 'requirement', 'Partner A needs a commissary for prep', 'confirmed', 'commissary') returning id, tenant_id`, [O]);
  ok("an owner adds a fact; it is the business's", !r.error && r[0].tenant_id === T1, r);
  ok("an admin reads it", (await as(ADMIN, `select count(*)::int n from public.deal_facts where opportunity_id = $1`, [O]))[0]?.n === 1);
  ok("crew read none of it", (await as(CREW, `select count(*)::int n from public.deal_facts`))[0]?.n === 0);
  const cw = await as(CREW, `insert into public.deal_facts (opportunity_id, kind, title) values ($1, 'question', 'x')`, [O]);
  ok("…and can't write one", !!cw.error, cw);
  const an = await anon(`select count(*)::int n from public.deal_facts`);
  ok("signed-out people can't read the table at all", !!an.error, an);
  ok("another business's owner sees none of it", (await as(OTHER, `select count(*)::int n from public.deal_facts`))[0]?.n === 0);
  const point = await as(OTHER, `insert into public.deal_facts (opportunity_id, kind, title) values ($1, 'question', 'Is this mine?')`, [O]);
  ok("…and can't hang a fact on this business's opportunity", !!point.error, point);
  const doc = await as(OWNER, `insert into public.deal_facts (opportunity_id, kind, title, url) values ($1, 'document', 'Floor plan', 'javascript:alert(1)')`, [O]);
  ok("a document's link is http(s) only", !!doc.error, doc);
  const prov = await as(OWNER, `insert into public.deal_facts (opportunity_id, kind, title, provenance) values ($1, 'decision', 'x', 'rumour')`, [O]);
  ok("provenance is one of the four", !!prov.error, prov); }

// ── the offering library: references, never a price ────────────────────────────────────────────────────────────────────
ok("offering_items has no price, cost or recipe column", (await q1(`select count(*)::int n from information_schema.columns where table_name = 'offering_items' and (column_name ~ 'price|cost|recipe|method|amount')`)).n === 0);
const prod = await q1(`select id, name, price_cents from public.products where tenant_id = $1 and price_cents > 0 order by sort limit 1`, [T1]);
const food = (await q1(`insert into public.food_items (name, category, status, target_price_cents, price_source, tenant_id) values ('A stand-in bowl', 'bowl', 'concept', 1400, 'a stand-in target', $1) returning id`, [T1])).id;
const off = (await as(OWNER, `insert into public.offerings (name, family, blurb, status) values ('Morning fuel', 'performance_beverage', 'A drink and a bowl before the workout.', 'ready') returning id`))[0].id;
{ const a = await as(OWNER, `insert into public.offering_items (offering_id, ref_kind, product_id) values ($1, 'product', $2) returning id`, [off, prod.id]);
  const b = await as(OWNER, `insert into public.offering_items (offering_id, ref_kind, food_item_id, sort) values ($1, 'food', $2, 1) returning id`, [off, food]);
  ok("an offering is composed of a drink and a bowl, by reference", !a.error && !b.error, [a, b]);
  const bad = await as(OWNER, `insert into public.offering_items (offering_id, ref_kind, product_id) values ($1, 'food', $2)`, [off, prod.id]);
  ok("an item's reference must match its kind", !!bad.error, bad);
  const two = await as(OWNER, `insert into public.offering_items (offering_id, ref_kind, product_id, food_item_id) values ($1, 'product', $2, $3)`, [off, prod.id, food]);
  ok("…and is exactly one", !!two.error, two);
  const theirs = await as(OTHER, `insert into public.offerings (name, family) values ('Theirs', 'bowl') returning id`);
  const cross = await as(OTHER, `insert into public.offering_items (offering_id, ref_kind, product_id) values ($1, 'product', $2)`, [theirs[0]?.id, prod.id]);
  ok("another business can't put this business's drink in its offering", !theirs.error && !!cross.error, cross); }

// ── operating models: built on plans; approving is an owner's act ─────────────────────────────────────────────────────
const plan = await q1(`select id, program_id, name from public.vision_plans where tenant_id = $1 order by phase, sort limit 1`, [T1]);
await q(`update public.vision_plans set shareable = true, deal = 'rev_share' where id = $1`, [plan.id]);
const SECRET = { rate: 2345, rent: 987600, ingredients: 4321, margin: 61.7 };
const model = {
  label: "Long-term café (internal: our floor 90/day)", kind: "cafe", public_title: "Option 1 — A café in your space", summary: "GT3 runs the bar inside Partner A's lobby, open weekday mornings.",
  hours: [{ id: "h1", days: "Mon–Fri", opens: "06:30", closes: "13:00" }],
  staffing: [{ id: "s1", role: "Barista", count: 2, hours_per_week: 32, rate_cents: SECRET.rate, disclose: false }],
  equipment: [{ id: "e1", label: "Nitro tap", qty: 1, cents: 180000, how: "buy", disclose: false }, { id: "e2", label: "Under-counter fridge", qty: 1, cents: null, how: "partner", disclose: true }],
  prep: [{ id: "p1", label: "Broth made at the commissary", where: "Commissary", disclose: true }],
  expenses: [{ id: "x1", label: "Space rent", cents: SECRET.rent, per: "month", disclose: false }],
  terms: [{ id: "t1", label: "Revenue share", words: "12% of net sales to Partner A, paid monthly.", disclose: true, p: "proposed" },
          { id: "t2", label: "Our floor", words: "We walk away below 8 a day.", disclose: false, p: "assumption" }],
  assumptions: { units_per_day: { v: 80, p: "assumption" } },
  projection: { revenue_week: 400000, ingredients_week: SECRET.ingredients, margin_pct: SECRET.margin, labor_week: 150080, startup_cents: 180000 },
  disclose: ["revenue_week"],
};
const ins = (uid, m, status = "draft") => as(uid, `insert into public.deal_models (opportunity_id, plan_id, label, public_title, kind, summary, hours, staffing, equipment, prep, expenses, terms, assumptions, projection, disclose, status)
  values ($1, $2, $3, $16, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13::jsonb, $14::text[], $15) returning *`,
  [O, plan.id, m.label, m.kind, m.summary, JSON.stringify(m.hours), JSON.stringify(m.staffing), JSON.stringify(m.equipment), JSON.stringify(m.prep), JSON.stringify(m.expenses), JSON.stringify(m.terms), JSON.stringify(m.assumptions), JSON.stringify(m.projection), m.disclose, status, m.public_title ?? null]);
let MID;
{ const adm = await ins(ADMIN, model, "approved");
  ok("an admin can't approve a model for a customer (an owner's act)", !!adm.error && /owner/i.test(adm.error), adm);
  const untitled = await ins(OWNER, { ...model, public_title: null }, "approved");
  ok("approving needs the name the customer sees", !!untitled.error && /name the customer/.test(untitled.error), untitled);
  const r = await ins(OWNER, model);
  ok("an owner saves a model on a plan", !r.error, r);
  MID = r[0].id;
  const rows = await as(OWNER, `update public.deal_models set staffing = '[{"role":"no id"}]'::jsonb where id = $1`, [MID]);
  ok("a model's rows each carry an id (the live gate keys on it)", !!rows.error, rows);
  const dup = await as(OWNER, `insert into public.deal_models (opportunity_id, plan_id, label) values ($1, $2, 'Again')`, [O, plan.id]);
  ok("one model per plan", !!dup.error, dup);
  await as(OWNER, `insert into public.deal_model_offerings (model_id, offering_id, mix_pct) values ($1, $2, 100)`, [MID, off]);
  const ap = await as(OWNER, `update public.deal_models set status = 'approved', approved_by = $2 where id = $1 returning approved_by, approved_at`, [MID, ADMIN]);
  ok("an owner approves it; who and when are stamped, never claimed", !ap.error && ap[0].approved_by === OWNER && ap[0].approved_at, ap); }

// ── the link ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const draft = { label: "Partner A", program_ids: [plan.program_id], plan_ids: [plan.id], need_plans: [], layout_ids: [], money_plans: [], research_plans: [], show_asks: false, days: 30 };
const models = async () => (await q(`select * from public.deal_models where tenant_id = $1`, [T1])).map((m) => ({ ...m, disclose: m.disclose ?? [] }));
const made = await publish(OWNER, null, draft);
{ const byAdmin = await publish(ADMIN, null, draft);
  ok("an admin can't publish a link carrying a proposal (an owner's act, as the screen says)", !!byAdmin.error && /owner/i.test(byAdmin.error), byAdmin); }
ok("a link with an approved model publishes (reviewed, fingerprinted)", made && made.token && !made.error, made);
const tok = made.token;
{ const sent = await door(tok);
  const pr = sent.plans?.find((p) => p.id === plan.id)?.proposal;
  ok("the plan on the link carries the model's proposal, called by its public title", !!pr && pr.label === "Option 1 — A café in your space" && pr.summary.includes("lobby"), pr);
  ok("…and the plan itself is called by it too — the internal plan name and the model's internal name never travel", sent.plans.find((p) => p.id === plan.id).name === "Option 1 — A café in your space" && !JSON.stringify(sent).includes(plan.name ?? "\u0000") && !/our floor 90/.test(JSON.stringify(sent)), sent.plans.find((p) => p.id === plan.id).name);
  ok("…its hours and menu (offering names and words, the drink and the bowl by name)", pr.hours[0].days === "Mon–Fri" && pr.menu[0].name === "Morning fuel" && pr.menu[0].items.map((i) => i.name).join("|") === `${prod.name}|A stand-in bowl`, pr.menu);
  ok("…no prices while the model doesn't show them", pr.menu[0].items.every((i) => !("price_cents" in i)));
  ok("…the disclosed term, and not the one kept back", pr.terms.length === 1 && pr.terms[0].id === "t1", pr.terms);
  ok("…no labour (staffing not disclosed), no rent (expense not disclosed), no bought equipment's cost", pr.staffing.length === 0 && pr.expenses.length === 0 && pr.equipment.map((e) => e.id).join() === "e2", pr);
  ok("…only the disclosed figure (revenue a week), never ingredients, margin, labour or startup", JSON.stringify(Object.keys(pr.projection)) === '["revenue_week"]', pr.projection);
  const s = JSON.stringify(sent);
  ok("the whole answer holds none of the internal numbers or words, anywhere", ![SECRET.rate, SECRET.rent, SECRET.ingredients, SECRET.margin, 150080].some((n) => s.includes(String(n))) && !/walk away|assumptions|units_per_day|mix_pct|disclose/.test(s), s.slice(0, 300));
  ok("lib/dealProposal leaksIn finds nothing in it", DP.leaksIn(sent, await models()).length === 0, DP.leaksIn(sent, await models()));
  const crafted = JSON.parse(s); crafted.plans.find((p) => p.id === plan.id).proposal.staffing = [{ id: "s1", role: "Barista", count: 2, hours_per_week: 32, rate_cents: SECRET.rate }];
  ok("…and would find a labour row that wasn't disclosed", DP.leaksIn(crafted, await models()).some((x) => /staffing row s1/.test(x))); }

// a task added by hand hangs from the opportunity (the task engine's fifth parent); one parent, always one
{ const t = await as(OWNER, `insert into public.event_tasks (opportunity_id, label, kind) values ($1, 'Call the health department', 'task') returning id`, [O]);
  ok("an owner adds a task to the deal with no meeting", !t.error, t);
  const two = await as(OWNER, `insert into public.event_tasks (opportunity_id, meeting_note_id, label, kind) values ($1, (select id from public.meeting_notes limit 1), 'x', 'task')`, [O]);
  ok("…but never with two parents", !!two.error, two);
  const theirs = await as(OTHER, `insert into public.event_tasks (opportunity_id, label, kind) values ($1, 'Not mine', 'task')`, [O]);
  ok("…and another business can't hang one on this deal", !!theirs.error, theirs); }

// the TypeScript rule says what the server says
{ const m = (await models()).find((x) => x.id === MID);
  const mine = DP.publicProposal({ ...m, hours: m.hours, alternative: m.alternative }, [{ offering_id: off, name: "Morning fuel", family: "performance_beverage", blurb: "A drink and a bowl before the workout.", items: [{ name: prod.name, price_cents: prod.price_cents }, { name: "A stand-in bowl", price_cents: 1400 }] }]);
  const theirs = (await q1(`select public.deal_model_public(m) j from public.deal_models m where id = $1`, [MID])).j;
  const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  ok("publicProposal (lib) and deal_model_public (server) agree", JSON.stringify(canon(mine)) === JSON.stringify(canon(theirs)), { mine: canon(mine), theirs: canon(theirs) }); }

// the live gate only takes away
{ await as(OWNER, `update public.deal_models set terms = jsonb_set(terms, '{0,disclose}', 'false') where id = $1`, [MID]);
  ok("a term no longer marked disclosable leaves the published link at once", (await door(tok)).plans.find((p) => p.id === plan.id).proposal.terms.length === 0);
  await as(OWNER, `update public.deal_models set staffing = jsonb_set(staffing, '{0,disclose}', 'true'), disclose = array['revenue_week','labor_week'], show_prices = true where id = $1`, [MID]);
  const pr = (await door(tok)).plans.find((p) => p.id === plan.id).proposal;
  ok("a row or figure disclosed after publishing does not reach the link until it is republished", pr.staffing.length === 0 && !("labor_week" in pr.projection) && pr.menu[0].items.every((i) => !("price_cents" in i)), pr);
  const again = await publish(OWNER, made.id, {});
  const pr2 = (await door(tok)).plans.find((p) => p.id === plan.id).proposal;
  ok("…and does once republished: the labour row, the labour figure and the prices", !again.error && pr2.staffing[0]?.rate_cents === SECRET.rate && pr2.projection.labor_week === 150080 && pr2.menu[0].items[0].price_cents === prod.price_cents, pr2);
  await as(OWNER, `update public.deal_models set show_prices = false where id = $1`, [MID]);
  ok("prices turned off leave at once", (await door(tok)).plans.find((p) => p.id === plan.id).proposal.menu[0].items.every((i) => !("price_cents" in i)));
  await as(OWNER, `delete from public.deal_model_offerings where model_id = $1`, [MID]);
  ok("an offering taken off the model leaves the menu at once", (await door(tok)).plans.find((p) => p.id === plan.id).proposal.menu.length === 0);
  await as(OWNER, `update public.deal_models set status = 'draft' where id = $1`, [MID]);
  ok("a model no longer approved leaves the link at once (its plan stays)", (await door(tok)).plans.some((p) => p.id === plan.id && !("proposal" in p))); }

// backward compatible
{ const row = await q1(`select * from public.vision_shares where id = $1`, [made.id]);
  const same = await q1(`select public.vision_share_payload(s) a, public.vision_share_payload_0478(s) b from public.vision_shares s where id = $1`, [row.id]);
  ok("with no approved model on its plans, a link's answer is 0478's byte for byte", JSON.stringify(same.a) === JSON.stringify(same.b));
  await as(OWNER, `update public.deal_models set status = 'approved' where id = $1`, [MID]);
  await as(OWNER, `update public.deal_models set summary = 'Internal: our floor price' where id = $1`, [MID]);
  const rv = await review(OWNER, made.id, {});
  ok("a model's words are scanned for internal words like every word on a link (a finding to confirm)", rv.material.some((m) => m.startsWith(`internal_words:plan:${plan.id}`)), rv.material); }

// the non-text keys agree with lib/sharePreview
{ const SP = loadTs("lib/sharePreview.ts");
  const notText = (/not \(w\.k = any \(array\[([^\]]+)\]\)\)/.exec(M)?.[1] ?? "").match(/'([^']+)'/g).map((s) => s.slice(1, -1)).sort();
  ok("0485's non-text keys are lib/sharePreview's NOT_TEXT", JSON.stringify(notText) === JSON.stringify([...SP.NOT_TEXT].sort()), notText); }

console.log(`0485 — A DEAL IS WORKED IN ONE PLACE (in Postgres): ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
