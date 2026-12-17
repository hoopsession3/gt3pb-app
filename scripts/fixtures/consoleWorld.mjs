// THE CONSOLE'S WORLD (R49) — who is signed in, and what a busy week looks like, for scripts/smoke.console.mjs.
//
// Made-up people at made-up addresses (example.test), in a database that lives in the harness's own process. The
// owner is the account the phone check signs in as. The rows are chosen for what breaks a phone's layout: a long
// name, a long title in all capitals (the Apliiq names arrive that way), a price with cents, a list long enough to
// scroll, an empty field where a field usually is.
export const T1 = "00000000-0000-0000-0000-000000000001";
export const OWNER = { id: "0c449000-0000-4000-8000-0000000000a1", email: "owner@fixture.test", name: "Ryan Fixture" };

const PEOPLE = [
  ["0c449000-0000-4000-8000-0000000000b1", "maria@fixture.test", "Maria Delgado-Whitfield", "admin"],
  ["0c449000-0000-4000-8000-0000000000b2", "dev@fixture.test", "Dev Okafor", "operator"],
  ["0c449000-0000-4000-8000-0000000000b3", "sam@fixture.test", "Sam Lee", "server"],
  ["0c449000-0000-4000-8000-0000000000c1", "jordan@fixture.test", "Jordan Abernathy-Castellanos", "member"],
  ["0c449000-0000-4000-8000-0000000000c2", "kim@fixture.test", "Kim Ng", "member"],
  ["0c449000-0000-4000-8000-0000000000c3", "pat@fixture.test", "Pat Morales", "member"],
  ["0c449000-0000-4000-8000-0000000000c4", "alex@fixture.test", null, "member"],
];

async function tryq(db, sql, p) { try { return await db.query(sql, p); } catch (e) { return { rows: [], error: e.message }; } }

export async function seedConsoleWorld(db) {
  const notes = [];
  const run = async (what, sql, p) => { const r = await tryq(db, sql, p); if (r.error) notes.push(`${what}: ${r.error.slice(0, 140)}`); return r; };
  await run("owner", `insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at, last_sign_in_at) values ($1, $2, jsonb_build_object('full_name', $3::text), now(), now())`, [OWNER.id, OWNER.email, OWNER.name]);
  await run("owner profile", `update public.profiles set role = 'owner', tenant_id = $2, display_name = $3 where id = $1`, [OWNER.id, T1, OWNER.name]);
  for (const [id, email, name, role] of PEOPLE) {
    await run(`person ${email}`, `insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at, last_sign_in_at) values ($1, $2, jsonb_build_object('full_name', $3::text), now() - interval '30 days', now() - interval '2 days')`, [id, email, name]);
    await run(`profile ${email}`, `update public.profiles set role = $2, tenant_id = $3, display_name = $4 where id = $1`, [id, role, T1, name]);
  }
  // Merch the way Apliiq names it, and one with no photo and no price yet.
  const merch = [
    ["GT3 PERFORMANCE BAR HEAVYWEIGHT GARMENT-DYED HOODIE — VINTAGE BLACK", 6800, true],
    ["GT3 6-Panel Cap", 3200, true],
    ["Motion on Tap Long Sleeve", 4200, false],
    ["Untitled draft", 0, false],
  ];
  for (const [title, price, live] of merch) {
    await run(`merch ${title}`, `insert into public.shop_products (kind, title, price_cents, published_at, tenant_id) values ('merch', $1, $2, ${live ? "now()" : "null"}, $3)`, [title, price, T1]);
  }
  // Customers (the CRM): a long name, a name-less one, a VIP; the members' accounts linked.
  const cust = [];
  const custRows = [
    ["Jordan Abernathy-Castellanos", "jordan@fixture.test", "+18645550101", "0c449000-0000-4000-8000-0000000000c1", "founding"],
    ["Kim Ng", "kim@fixture.test", "+18645550102", "0c449000-0000-4000-8000-0000000000c2", "member"],
    ["Pat Morales", "pat@fixture.test", null, "0c449000-0000-4000-8000-0000000000c3", null],
    [null, "alex@fixture.test", null, "0c449000-0000-4000-8000-0000000000c4", null],
    ["Christopher-Alexander Montgomery III", "cam.iii.longaddress@fixture.test", "+18645550109", null, null],
  ];
  for (const [name, email, phone, uid, tier] of custRows) {
    // An account already has its customer row (made with the account); a walk-up is a new one.
    const had = uid ? await run(`customer ${email}`, `update public.customers set name = $1, email = $2, phone = $3, tenant_id = $5, tier = coalesce($6, 'guest') where user_id = $4 returning id`, [name, email, phone, uid, T1, tier]) : { rows: [] };
    const r = had.rows[0] ? had : await run(`customer ${email}`, `insert into public.customers (name, email, phone, user_id, tenant_id, tier) values ($1, $2, $3, $4, $5, coalesce($6, 'guest')) returning id`, [name, email, phone, uid, T1, tier]);
    if (r.rows[0]) cust.push(r.rows[0].id);
  }
  // Shop orders, one at each step, and one a customer is waiting on.
  for (const [i, [status, days, total]] of [["paid", 1, 3200], ["submitted", 3, 6800], ["shipped", 6, 7400], ["delivered", 12, 4200], ["refunded", 20, 3200]].entries()) {
    await run(`shop order ${status}`, `insert into public.shop_orders (tenant_id, customer_id, email, subtotal_cents, total_cents, ship_name, ship_address, status, created_at, apliiq_order_id) values ($1, $2, $3, $4, $4, $5, $6, $7, now() - make_interval(days => $8), case when $7 in ('submitted', 'shipped', 'delivered') then 'AQ-' || (10400 + $8)::text end)`,
      [T1, cust[i % cust.length] ?? null, custRows[i % custRows.length][1], total, custRows[i % custRows.length][0] ?? "Alex", JSON.stringify({ line1: "1200 Laurens Rd Apt 4B", city: "Greenville", state: "SC", postal_code: "29607" }), status, days]);
  }
  // GT3 Nutrition: two students, one given by hand, one bought.
  if (cust[0]) await run("course 1", `insert into public.program_access (tenant_id, customer_id, tier, source, note, granted_by) values ($1, $2, 'pro', 'comp', 'Founding member — thank you', $3)`, [T1, cust[0], OWNER.id]);
  if (cust[1]) await run("course 2", `insert into public.program_access (tenant_id, customer_id, tier, source) values ($1, $2, 'pro', 'purchase')`, [T1, cust[1]]);
  // Today's truck orders.
  for (const [i, [who, total, status]] of [["Kim", 1400, "new"], ["Jordan A.", 2800, "ready"], ["Walk-up", 1000, "done"]].entries()) {
    await run(`order ${who}`, `insert into public.orders (customer, items, total_cents, paid, status, tenant_id, created_at, payment_status) values ($1, $2, $3, true, $4, $5, now() - make_interval(mins => $6), 'paid')`,
      [who, ["RISE"], total, status, T1, 10 + i * 7]);
  }
  // A drop pickup and a delivery, days apart (R51: the order ledger is grouped by the day each was bought).
  await run("pickup", `insert into public.drop_orders (name, phone, size, glass, total_cents, paid, drop_date, tenant_id, customer_id, created_at) values ('Pat Morales', '+18645550103', 6, 'new', 3600, true, current_date + 1, $1, $2, now() - interval '2 days')`, [T1, cust[2] ?? null]);
  await run("delivery", `insert into public.delivery_orders (delivery_date, name, phone, address_street, address_city, address_zip, pack_size, rise_count, flow_count, bottle_subtotal_cents, delivery_fee_cents, total_cents, tenant_id, customer_id, created_at) values (current_date + 2, 'Kim Ng', '+18645550102', '1200 Laurens Rd Apt 4B', 'Greenville', '29607', 6, 3, 3, 3600, 500, 4100, $1, $2, now() - interval '4 days')`, [T1, cust[1] ?? null]);
  // Spend.
  for (const [cat, desc, cents, days] of [["supplies", "Cups, lids and sleeves — 1,000 count", 18450, 2], ["supplies", "Generator fuel", 6400, 5], ["ingredients", "Organic cold brew concentrate (Cleanest Cuppa) — 5 gal", 21000, 9]]) {
    await run(`expense ${desc}`, `insert into public.expenses (tenant_id, category, description, amount_cents, spent_on, created_by) values ($1, $2, $3, $4, current_date - $5::int, $6)`, [T1, cat, desc, cents, days, OWNER.id]);
  }
  // R54: a plan's money, so the phone check draws the model, the charts and the investor's side. Fixture numbers for
  // the screens' shape — a test world's, never shown as GT3's.
  const money = { base: { uses: [
      { id: "f1", label: "Bar and cooler", category: "equipment", qty: 1, unitCents: 1800000, source: "Fixture vendor", on: "2026-10-01", confidence: "quoted", notes: null },
      { id: "f2", label: "Tap tower", category: "equipment", qty: 2, unitCents: 150000, source: null, on: null, confidence: "estimated", notes: null },
      { id: "f3", label: "Build-out", category: "buildout", qty: 1, unitCents: 900000, source: null, on: null, confidence: "guess", notes: "Before the landlord's allowance" },
      { id: "f4", label: "Signage", category: "launch", qty: 1, unitCents: null, source: null, on: null, confidence: null, notes: null },
      { id: "f5", label: "Working-capital reserve", category: "reserve", qty: 1, unitCents: 1000000, source: null, on: null, confidence: null, notes: null }],
    ownerCashCents: 500000,
    channels: [{ kind: "partners", label: "The gym's members", reach: 1200, convertPct: 4, costCents: 0, startMonth: 1 }, { kind: "social", label: "", reach: 3000, convertPct: 1, costCents: 40000, startMonth: 2 }],
    repeatPerMonth: 1.5, keptPct: 60, peakFactor: 1.8, slowFactor: 0.4,
    ordersPerDay: 90, avgOrderCents: 850, daysOpenPerMonth: 26, hoursOpenPerDay: 10, rampMonths: 6, rampStartPct: 50, growthPctPerYear: 5, cogsPct: 30, cardFeePct: 3,
    staffHoursPerDay: 12, wageCents: 1600, laborBurdenPct: 12, rentCents: 0, rentPctOfSales: 10, otherOpexCents: 60000, marketingCents: 40000 } };
  // R55: the gym bar draws in the store's room, so The room shows its counter against the plan's hours.
  await run("plan room", `update public.vision_plans set layout_id = (select id from public.store_layouts order by created_at limit 1) where format = 'gym_bar' and layout_id is null`);
  await run("plan money", `insert into public.vision_plan_money (plan_id, scenarios, structure, baseline) select id, $1::jsonb, '{"kind":"rev_share","amountCents":4000000,"sharePct":6,"capMultiple":1.5}'::jsonb, jsonb_build_object('scenarios', $1::jsonb, 'structure', '{"kind":"rev_share","amountCents":4000000,"sharePct":6,"capMultiple":1.5}'::jsonb) from public.vision_plans where format = 'gym_bar' limit 1`, [JSON.stringify(money)]);
  // IMS5b: a few library assets (0461), so the phone check draws the list, a row's detail and side by side. A test
  // world's — fixture names, no real product or supplier.
  await run("library", `insert into public.std_materials (tenant_id, name, category, studio_kind, w_in, d_in, h_in, pillars, cost_cents, cost_unit, cost_basis, cost_source, maker, supplier)
    values ($1, 'Fixture bench', 'seating', 'bench', 60, 18, 18, '{stillness}', 42000, 'each', 'estimated', 'Fixture quote', 'Fixture maker', 'Fixture supplier'),
           ($1, 'Fixture floor lamp', 'lighting', null, 18, 18, 60, '{light}', null, null, null, null, null, null),
           ($1, 'Fixture surface cleaner', 'cleaning', null, null, null, null, '{}', null, null, null, null, null, null)`, [T1]);
  // IMS7-D/E: the room's community table names a library asset whose size isn't the one drawn (42″ deep, drawn 36″), not yet
  // approved and in no plan line — so the plan's money shows it to reconcile, and picking it in the Studio says its line. A test world's.
  await run("library table", `insert into public.std_materials (tenant_id, name, category, studio_kind, w_in, d_in, h_in, pillars, cost_cents, cost_unit, cost_basis, cost_source)
    values ($1, 'Fixture community table', 'seating', 'community', 96, 42, 30, '{stillness}', 180000, 'each', 'estimated', 'Fixture quote')`, [T1]);
  await run("room names it", `update public.store_items set library_id = (select id from public.std_materials where name = 'Fixture community table' limit 1)
    where label = 'Community table' and layout_id = (select id from public.store_layouts order by created_at limit 1)`);
  // IMS6 A3: research left to decide on the bench (0462) — two sources disagreeing on its width, a seller's claim, one
  // safe fact — so the phone check draws the draft card, exceptions first. Fixture sources, no real page.
  await run("library facts", `insert into public.std_asset_facts (tenant_id, material_id, field, value, unit, source_class, source_kind, source_ref, source_title, source_locator, method, confidence)
    select $1, m.id, f.field, f.value::jsonb, f.unit, f.cls, 'url', f.ref, f.title, 'Specifications', 'quoted', 'high'
      from public.std_materials m, (values ('w_in', '60', 'in', 'manufacturer', 'https://maker.example/bench', 'Fixture spec page'),
                                          ('w_in', '59', 'in', 'supplier', 'https://shop.example/bench', 'Fixture listing'),
                                          ('claim', '"Non-toxic finish"', null, 'supplier', 'https://shop.example/bench', 'Fixture listing'),
                                          ('h_in', '18', 'in', 'manufacturer', 'https://maker.example/bench', 'Fixture spec page')) as f(field, value, unit, cls, ref, title)
     where m.name = 'Fixture bench'`, [T1]);
  // DUO (2026-12-16): events for Readiness — one STILL FLAGGED LIVE weeks after its only day (production had one: dated
  // 2026-11-20, plan_days 1, is_live true on 2026-12-16), one this week with open and critical tasks, one later spanning
  // two days. The stale one must never read as live anywhere, and offers its owner "End event". A test world's.
  const evs = await run("events", `insert into public.events (title, day, start_time, location_text, plan_days, is_live, stage, sort, tenant_id)
    values ('Holiday Market Pop-up', current_date - 26, '10:00', 'Fixture Commons, Greenville', 1, true, 'confirmed', 1, $1),
           ('Winter Run 5K — Finish Line Bar', current_date + 3, '07:30', 'Fixture Park, Greenville', 1, false, 'confirmed', 2, $1),
           ('Spring Gym Takeover Weekend', current_date + 20, '09:00', 'Fixture Strength Club', 2, false, 'prep', 3, $1)
    returning id, title`, [T1]);
  for (const [i, ev] of (evs.rows ?? []).entries()) {
    const tasks = [["Load the nitro kegs", i !== 1, true], ["Pack cups and lids", true, false], ["Confirm power at the site", false, i === 1], ["Print the menu board", false, false]];
    for (const [label, done, critical] of tasks) {
      await run(`task ${label}`, `insert into public.event_tasks (event_id, label, done, critical, tenant_id) values ($1, $2, $3, $4, $5)`, [ev.id, label, done, critical, T1]);
    }
  }
  return notes;
}
