// THE DEAL PIPELINE (0485) — the arithmetic and the rules on their own: the stages, the planner's math, the meeting-notes
// reader, the offering library's pricing by reference, and what a customer's link may say of a model (the database's
// part is db.dealpipe.test). Stand-in names only ("Partner A").
import { loadTs } from "./search.read.mjs";
const S = loadTs("lib/dealStages.ts");
const P = loadTs("lib/dealPlanner.ts");
const MP = loadTs("lib/meetingParse.ts");
const OF = loadTs("lib/offerings.ts");
const DP = loadTs("lib/dealProposal.ts");
const F = loadTs("lib/dealFacts.ts");
let pass = 0, fail = 0;
const ok = (name, cond, got) => { if (cond) pass++; else { fail++; console.log(`  ✗ ${name}${got !== undefined ? ` → ${JSON.stringify(got)?.slice(0, 600)}` : ""}`); } };

// ── stages ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ok("the deal's way, in order: lead → … → operational launch, then the operating book, then lost",
  S.STAGE_KEYS.join() === "lead,engagement,discovery,solution,proposal_sent,negotiation,agreement,launch,live,expand,lost");
ok("the retired words read where 0485 moved them", S.stageOf("warm") === "engagement" && S.stageOf("sampled") === "discovery" && S.stageOf("pilot") === "launch");
ok("an unknown word reads as a lead, a current one as itself", S.stageOf("talking") === "lead" && S.stageOf("negotiation") === "negotiation" && S.stageOf(null) === "lead");
ok("pursuit, committed and operating partition the way (lost apart)", [...S.PURSUIT, ...S.COMMITTED, ...S.OPERATING, "lost"].sort().join() === [...S.STAGE_KEYS].sort().join());
ok("a proposal moves forward only", S.stageAfterProposal("lead", "sent") === "proposal_sent" && S.stageAfterProposal("agreement", "sent") === "agreement"
  && S.stageAfterProposal("solution", "won") === "agreement" && S.stageAfterProposal("live", "won") === "live" && S.stageAfterProposal("live", "lost") === "lost");
ok("every stage has a label and a colour", S.STAGES.every((s) => s.label && S.STAGE_COLOR[s.key]));

// ── the planner ────────────────────────────────────────────────────────────────────────────────────────────────────────
const A = (o = {}) => Object.fromEntries(Object.entries({ ...P.DEFAULT_ASSUMPTIONS, ...o }).map(([k, v]) => [k, typeof v === "number" || v === null ? { v, p: "assumption" } : v]));
const mix = [
  { offering_id: "o1", name: "Cold brew", mix_pct: 60, priceCents: 600, costCents: 120 },
  { offering_id: "o2", name: "Bone broth", mix_pct: 40, priceCents: 900, costCents: 300 },
];
const staffing = [{ id: "s1", role: "Barista", count: 2, hours_per_week: 30, rate_cents: 2000 }];
const equipment = [{ id: "e1", label: "Nitro tap", qty: 1, cents: 300000, how: "buy" }, { id: "e2", label: "Fridge", qty: 2, cents: 8667, how: "lease" }, { id: "e3", label: "Sink", qty: 1, cents: null, how: "partner" }];
const expenses = [{ id: "x1", label: "Permit", cents: 50000, per: "once" }, { id: "x2", label: "Supplies", cents: 10000, per: "week" }, { id: "x3", label: "Insurance", cents: 43333, per: "month" }];
const a = A({ units_per_day: 100, days_per_week: 5, rev_share_pct: 10, card_fee_pct: 3, waste_pct: 5, horizon_weeks: 52 });
const out = P.planModel({ mix, staffing, equipment, expenses, a });
// avg price = .6×600 + .4×900 = 720; avg cost = .6×120 + .4×300 = 192
ok("the mix's average price and ingredient cost", out.avgPrice === 720 && out.avgCost === 192, [out.avgPrice, out.avgCost]);
ok("revenue a week = 100 a day × 5 days × $7.20 = $3,600", out.week.revenue === 360000, out.week);
ok("ingredients a week = 500 × $1.92 × 1.05 = $1,008", out.week.ingredients === 100800, out.week.ingredients);
ok("revenue share 10% = $360; card fees 3% = $108", out.week.revShare === 36000 && out.week.fees === 10800, out.week);
ok("labour = 2 × 30 h × $20 = $1,200 a week", out.week.labor === 120000, out.week.labor);
// recurring = supplies 10000 + insurance 43333 ×12/52 = 10000 + 10000 (rounded) + leased fridges 2 × 8667 × 12/52 = 4000
ok("recurring = weekly + monthly × 12 ÷ 52, leased equipment included", out.week.recurring === Math.round(10000 + 43333 * 12 / 52 + 2 * 8667 * 12 / 52), out.week.recurring);
ok("startup = one-time costs + equipment bought (a partner's sink costs nothing)", out.startup === 350000, out.startup);
const contrib = 360000 - 100800 - 36000 - 10800 - 120000 - out.week.recurring;
ok("contribution = revenue − ingredients − share − fees − labour − recurring", out.week.contribution === contrib, out.week.contribution);
ok("contribution margin to a tenth of a percent", out.marginPct === Math.round(1000 * contrib / 360000) / 10, out.marginPct);
// per unit leaves = 720 × (1 − .10 − .03) − 192 × 1.05 = 626.4 − 201.6 = 424.8; fixed = 120000 + recurring
ok("break-even units a day = fixed a week ÷ (days × what a unit leaves), rounded up", out.breakEvenUnitsPerDay === Math.ceil((120000 + out.week.recurring) / (424.8 * 5)), out.breakEvenUnitsPerDay);
ok("startup paid back in ⌈startup ÷ contribution⌉ weeks", out.breakEvenWeeks === Math.ceil(350000 / contrib), out.breakEvenWeeks);
ok("over the horizon: contribution × weeks − startup", out.horizonNet === Math.round(contrib * 52 - 350000), out.horizonNet);
ok("…and every assumption is listed with its provenance", out.basis.length === 6 && out.basis.every((b) => b.provenance === "assumption"));
ok("the same inputs give the same answer (deterministic)", JSON.stringify(P.planModel({ mix, staffing, equipment, expenses, a })) === JSON.stringify(out));
{ const evenMix = P.weights([{ mix_pct: 0 }, { mix_pct: 0 }]); ok("no mix set → even weights", evenMix[0] === 0.5 && evenMix[1] === 0.5); }
{ const u = P.planModel({ mix: [{ ...mix[0], costCents: null }, mix[1]], staffing, equipment, expenses, a });
  ok("an ingredient cost unknown → ingredients, contribution and break-even unknown, and named", u.week.ingredients === null && u.week.contribution === null && u.breakEvenUnitsPerDay === null && u.missing.includes("Cold brew: ingredient cost"), u); }
{ const u = P.planModel({ mix, staffing, equipment, expenses, a: A({ units_per_day: null, days_per_week: 5 }) });
  ok("units a day unknown → no revenue, said", u.week.revenue === null && u.missing.includes("units sold a day"), u.missing); }
{ const u = P.planModel({ mix, staffing: [{ ...staffing[0], rate_cents: null }], equipment, expenses, a });
  ok("a role with no hourly cost → labour unknown, never $0", u.week.labor === null && u.week.contribution === null && u.missing.includes("an hourly cost for every role")); }
{ const loss = P.planModel({ mix: [{ offering_id: "x", name: "Loss leader", mix_pct: 1, priceCents: 300, costCents: 400 }], staffing, equipment, expenses, a });
  ok("a unit that leaves nothing never breaks even (null, not a number)", loss.breakEvenUnitsPerDay === null && loss.breakEvenWeeks === null, loss); }
{ const free = P.planModel({ mix, staffing: [], equipment: [], expenses: [], a });
  ok("no fixed cost and no startup → break-even at 0 units, 0 weeks", free.breakEvenUnitsPerDay === 0 && free.breakEvenWeeks === 0); }
{ const rows = P.compareModels([out, P.planModel({ mix, staffing: [], equipment: [], expenses: [], a })]);
  const r = (k) => rows.find((x) => x.key === k);
  ok("side by side: the lower startup and the higher contribution are marked best", r("startup").best === 1 && r("contribution").best === 1 && r("ingredients").best === null, rows);
  ok("figures are said plainly", P.figure(360000, "cents") === "$3,600" && /^[−-]\$1,200$/.test(P.figure(-120000, "cents")) && P.figure(41.2, "pct") === "41.2%" && P.figure(null, "cents") === "—" && P.figure(0, "weeks") === "No startup"); }
{ const pj = P.projectionOf(out);
  ok("the projection saved on a model names its figures by the keys a link may disclose", Object.keys(pj).every((k) => DP.PROJECTION_KEYS.includes(k)) && pj.revenue_week === 360000, pj); }

// ── the meeting-notes reader ───────────────────────────────────────────────────────────────────────────────────────────
const notes = `# Partner A — walkthrough
Date: 12/16/2026

## Attendees
- Jordan Lee, GM
- Sam (operations)

## Decisions
- Start with weekday mornings only
- Agreed: GT3 brings its own nitro tap

## Open questions
- Does the space have a 3-compartment sink?
- Who holds the health permit — them or us?

## Action items
- [ ] Send the menu draft to Jordan by 12/20 @ryan
- [x] Share the floor plan
- TODO: price the under-counter fridge (Ryan)

## Requirements
- They need POS on Square so sales reconcile
- Must keep allergen labels on every grab-and-go item

Dependencies:
- Waiting on the landlord to approve the electrical for the espresso machine
- Commissary access for broth prep — TBD

Next steps
1. We propose a 12% revenue share for the first 6 months
2. Visit again Dec 22

Notes
* Foot traffic is roughly 400 people a morning
* Floor plan: https://example.com/partner-a/floorplan.pdf
`;
const pr = MP.parseMeetingNotes(notes, { year: 2026 });
const byText = (t) => pr.items.find((i) => i.text.includes(t));
ok("the title is the first heading, the date its Date line", pr.title === "Partner A — walkthrough" && pr.met_on === "2026-12-16", [pr.title, pr.met_on]);
ok("attendees are contacts (customer-confirmed)", byText("Jordan Lee").kind === "contact" && byText("Jordan Lee").provenance === "confirmed");
ok("decisions under Decisions, and 'Agreed:' with its prefix taken off", byText("weekday mornings").kind === "decision" && byText("GT3 brings its own nitro tap").kind === "decision" && !byText("GT3 brings").text.startsWith("Agreed"));
ok("a decision about the nitro tap is an equipment topic", byText("nitro tap").topic === "equipment");
ok("open questions are questions, unresolved", byText("3-compartment sink").kind === "question" && byText("3-compartment sink").provenance === "unresolved");
ok("…and the health permit one is a permitting topic", byText("health permit").topic === "permitting", byText("health permit"));
ok("action items are tasks; a checkbox, a due date and an @owner are read", byText("menu draft").kind === "task" && byText("menu draft").due_on === "2026-12-20" && byText("menu draft").who === "ryan", byText("menu draft"));
ok("a ticked box is a task already done", byText("Share the floor plan").done === true && byText("Share the floor plan").kind === "task");
ok("'TODO:' is a task, its owner in brackets", byText("under-counter fridge").kind === "task" && byText("under-counter fridge").who === "Ryan" && byText("under-counter fridge").topic === "equipment");
ok("requirements: POS on Square is a POS topic, allergen labels food handling", byText("POS on Square").kind === "requirement" && byText("POS on Square").topic === "pos" && byText("allergen labels").topic === "food_handling");
ok("a 'Dependencies:' heading (a line ending in a colon) makes dependencies, unresolved", byText("landlord").kind === "dependency" && byText("landlord").provenance === "unresolved");
ok("the commissary dependency is a commissary topic", byText("Commissary access").topic === "commissary" && byText("Commissary access").kind === "dependency");
ok("next steps are next actions; 'we propose' is a proposed term, and commercial", byText("12% revenue share").kind === "next_action" && byText("12% revenue share").provenance === "proposed" && byText("12% revenue share").topic === "commercial");
ok("a named month and day is read with the meeting's year", byText("Visit again").due_on === "2026-12-22", byText("Visit again"));
ok("'roughly' reads as a GT3 assumption", byText("Foot traffic").provenance === "assumption" && byText("Foot traffic").kind === "note");
ok("a line that is mostly a link is a document, with its url", byText("floorplan.pdf").kind === "document" && byText("floorplan.pdf").url === "https://example.com/partner-a/floorplan.pdf", byText("floorplan.pdf"));
ok("every item keeps the line it came from", pr.items.every((i) => i.line > 0 && i.id === `l${i.line}`));
ok("the same notes read the same way twice", JSON.stringify(MP.parseMeetingNotes(notes, { year: 2026 })) === JSON.stringify(pr));
ok("review counts leave notes out and skip what was unticked", (() => { const c = MP.reviewCounts(pr.items.map((i) => ({ ...i, keep: !i.text.includes("Sam") }))); return c.contact === 1 && c.task === 3 && !("note" in c); })());
{ const plain = MP.parseMeetingNotes("Call with Partner A\n- What hours do they want?\n- Need a permit for the patio\n- decision: no alcohol\n", { year: 2026 });
  ok("plain bullets with no headings: a question by its mark, a dependency by its words, a decision by its prefix",
    plain.title === "Call with Partner A" && plain.items[0].kind === "question" && plain.items[1].kind === "dependency" && plain.items[1].topic === "permitting" && plain.items[2].kind === "decision", plain); }
{ const nested = MP.parseMeetingNotes("## Action items\n- **Pull the permit** @kayla\n  Temporary food permit, filed 10 days before.\n- [x] Share the floor plan (Ryan)\n## Decisions\n- Weekdays first\n", { year: 2026 });
  ok("each item keeps its own words: an indented line is its detail, never another item, never the whole note", nested.items.length === 3 && nested.items[0].text === "Pull the permit" && nested.items[0].detail === "Temporary food permit, filed 10 days before." && nested.items[2].text === "Weekdays first" && nested.items[2].detail === null, nested.items);
  ok("…an @owner is the task's owner, taken out of its words; a ticked box stays done", nested.items[0].who === "kayla" && !/@/.test(nested.items[0].text) && nested.items[1].done && nested.items[1].who === "Ryan"); }
ok("dates: ISO, US with and without a year, and a named month", MP.dayIn("due 2026-01-05", 2026) === "2026-01-05" && MP.dayIn("by 3/4", 2027) === "2027-03-04" && MP.dayIn("on 3/4/26", 2027) === "2026-03-04" && MP.dayIn("Jan 9th, 2027", 2026) === "2027-01-09" && MP.dayIn("13/40", 2026) === null);
ok("headings: markdown, bold, a colon line, a short capitals line — not a bullet", MP.headingOf("## Decisions") === "Decisions" && MP.headingOf("**Next steps**") === "Next steps" && MP.headingOf("Risks:") === "Risks" && MP.headingOf("ACTION ITEMS") === "ACTION ITEMS" && MP.headingOf("- Risks:") === null);
ok("the deterministic reader is the Extractor shape the paid path will answer in", typeof MP.deterministicExtractor === "function");

// ── the offering library: prices and costs by reference ───────────────────────────────────────────────────────────────
const src = { ...OF.NO_SOURCES,
  products: [{ id: "p1", name: "RISE", price_cents: 650, econ_key: "nitro" }, { id: "p2", name: "Broth", price_cents: 800, econ_key: "broth" }],
  productCost: new Map([["p1", { cents: 140, uncosted: 0, hasRecipe: true }], ["p2", { cents: 0, uncosted: 2, hasRecipe: true }]]),
  econCost: new Map([["broth", 260]]),
  food: [{ id: "f1", name: "A bowl", target_price_cents: 1400 }], foodCost: new Map([["f1", 520]]),
  subscriptions: [{ key: "weekly", label: "Weekly pack", price_cents: 4200, period_days: 7 }],
  services: [{ id: "d1", title: "Event bar", model: "flat", monthly_cents: 75000 }] };
const item = (o) => ({ id: "i", offering_id: "o", qty: 1, sort: 0, product_id: null, food_item_id: null, subscription_key: null, deal_id: null, ...o });
{ const p = OF.priceOffering([item({ ref_kind: "product", product_id: "p1" }), item({ ref_kind: "food", food_item_id: "f1", sort: 1 })], src);
  ok("a drink and a bowl: price and ingredient cost summed from their own tables", p.priceCents === 2050 && p.costCents === 660 && p.missing.length === 0, p); }
{ const p = OF.priceOffering([item({ ref_kind: "product", product_id: "p2", qty: 2 })], src);
  ok("a drink whose bill of materials isn't fully costed falls back to the blended cost, and says so", p.costCents === 520 && p.lines[0].costBasis === "blended" && p.priceCents === 1600, p); }
{ const p = OF.priceOffering([item({ ref_kind: "subscription", subscription_key: "weekly" })], src);
  ok("a subscription's price is its plan's; its cost is unknown, not zero", p.priceCents === 4200 && p.costCents === null, p); }
{ const p = OF.priceOffering([item({ ref_kind: "product", product_id: "gone" })], src);
  ok("a drink no longer in the catalog → price unknown, and named", p.priceCents === null && p.missing.some((m) => /price/.test(m)), p); }
ok("an item's one reference must match its kind", OF.refOk(item({ ref_kind: "food", food_item_id: "f1" })) && !OF.refOk(item({ ref_kind: "food", product_id: "p1" })) && !OF.refOk(item({ ref_kind: "product", product_id: "p1", food_item_id: "f1" })));
ok("nine families, each with words", OF.FAMILIES.length === 9 && OF.FAMILIES.every((f) => OF.FAMILY_WORD[f]));

// ── what a link may say of a model (the redaction) ─────────────────────────────────────────────────────────────────────
const model = {
  id: "m1", opportunity_id: "o", plan_id: "pl1", label: "Recurring pop-ups (internal)", public_title: "Recurring pop-ups", kind: "popup_recurring", alternative: true, status: "approved",
  summary: "Saturday pop-ups in Partner A's courtyard.", hours: [{ id: "h1", days: "Sat", opens: "08:00", closes: "12:00" }],
  staffing: [{ id: "s1", role: "Barista", count: 2, hours_per_week: 8, rate_cents: 2345, disclose: false }],
  equipment: [{ id: "e1", label: "Tent", qty: 1, cents: 40000, how: "buy", disclose: false }],
  prep: [{ id: "p1", label: "Cold brew made the night before", where: "Commissary", disclose: true }],
  expenses: [{ id: "x1", label: "Event permit", cents: 7500, per: "month", disclose: false }],
  terms: [{ id: "t1", label: "Revenue share", words: "10% of sales to Partner A", disclose: true }, { id: "t2", label: "Floor", words: "internal floor", disclose: false }],
  assumptions: { units_per_day: { v: 120, p: "assumption" } }, projection: { revenue_week: 86400, margin_pct: 44.1, labor_week: 37520 },
  disclose: ["revenue_week"], show_prices: false, design_ref: null, sort: 0,
};
const menu = [{ offering_id: "of1", name: "Cold brew & broth", family: "cold_brew_nitro", blurb: "Two pours.", items: [{ name: "RISE", price_cents: 650 }] }];
const pub = DP.publicProposal(model, menu);
const s = JSON.stringify(pub);
ok("a link's proposal: the model's words, hours, menu and the disclosed term", pub.label === "Recurring pop-ups" && pub.alternative === true && pub.hours.length === 1 && pub.menu[0].name === "Cold brew & broth" && pub.terms.map((t) => t.id).join() === "t1");
ok("…no labour, no expenses, no equipment cost, no undisclosed term — none of their numbers anywhere", pub.staffing.length === 0 && pub.expenses.length === 0 && pub.equipment.length === 0 && !/2345|7500|40000|37520|44\.1|internal floor/.test(s), s);
ok("…no assumptions, no mix, no disclose list", !/assumptions|units_per_day|mix_pct|disclose/.test(s));
ok("…only the disclosed figure", JSON.stringify(pub.projection) === '{"revenue_week":86400}');
ok("…and no prices while the model doesn't show them", pub.menu[0].items.every((i) => !("price_cents" in i)));
ok("prices appear when the model shows them", DP.publicProposal({ ...model, show_prices: true }, menu).menu[0].items[0].price_cents === 650);
ok("a disclosed labour row and figure appear, only by choice", (() => { const p = DP.publicProposal({ ...model, staffing: [{ ...model.staffing[0], disclose: true }], disclose: ["revenue_week", "labor_week"] }, menu); return p.staffing[0].rate_cents === 2345 && p.projection.labor_week === 37520; })());
const payload = { plans: [{ id: "pl1", name: "Recurring pop-ups", proposal: pub }, { id: "pl2", name: "Another plan" }] };
ok("leaksIn: the server-shaped proposal is clean", DP.leaksIn(payload, [model]).length === 0, DP.leaksIn(payload, [model]));
ok("the proposal is called by its public title, never the internal name", pub.label === "Recurring pop-ups" && !s.includes("internal)"));
ok("leaksIn: the plan's internal name on the link is caught", DP.leaksIn({ plans: [{ id: "pl1", name: "Partner A — internal plan", proposal: pub }] }, [model]).some((x) => /internal name/.test(x)));
ok("leaksIn: a labour row smuggled in is caught", DP.leaksIn({ plans: [{ id: "pl1", name: "Recurring pop-ups", proposal: { ...pub, staffing: [{ id: "s1", role: "Barista", count: 2, hours_per_week: 8, rate_cents: 2345 }] } }] }, [model]).some((x) => /staffing row s1/.test(x)));
ok("leaksIn: an undisclosed figure is caught", DP.leaksIn({ plans: [{ id: "pl1", name: "Recurring pop-ups", proposal: { ...pub, projection: { revenue_week: 1, margin_pct: 44.1 } } }] }, [model]).some((x) => /margin_pct/.test(x)));
ok("leaksIn: an extra key (assumptions) is caught", DP.leaksIn({ plans: [{ id: "pl1", name: "Recurring pop-ups", proposal: { ...pub, assumptions: model.assumptions } }] }, [model]).some((x) => /assumptions/.test(x)));
ok("leaksIn: a cost on a menu item is caught", DP.leaksIn({ plans: [{ id: "pl1", name: "Recurring pop-ups", proposal: { ...pub, menu: [{ ...pub.menu[0], items: [{ name: "RISE", cost_cents: 140 }] }] } }] }, [model]).some((x) => /cost_cents/.test(x)));
ok("leaksIn: a price while prices are hidden is caught", DP.leaksIn({ plans: [{ id: "pl1", name: "Recurring pop-ups", proposal: { ...pub, menu: [{ ...pub.menu[0], items: [{ name: "RISE", price_cents: 650 }] }] } }] }, [model]).some((x) => /a price/.test(x)));
ok("leaksIn: a model not approved is caught", DP.leaksIn(payload, [{ ...model, status: "draft" }]).some((x) => /not approved/.test(x)));
ok("toProposal reads back what the link sent", JSON.stringify(DP.toProposal(JSON.parse(s))) === JSON.stringify(pub), DP.toProposal(JSON.parse(s)));
ok("toProposal: anything without a model id is no proposal", DP.toProposal({ label: "x" }) === null && DP.toProposal(null) === null);
ok("the internal figures are named as internal", ["ingredients_week", "labor_week", "recurring_week", "contribution_week", "margin_pct"].every((k) => DP.INTERNAL_PROJECTION.has(k)) && !DP.INTERNAL_PROJECTION.has("revenue_week"));

// ── facts ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
ok("the four provenances, each said", F.PROVENANCES.join() === "confirmed,assumption,proposed,unresolved" && F.PROVENANCE_WORD.unresolved === "Unresolved dependency");
ok("a document link is http(s) only", F.isDocUrl("https://example.com/a.pdf") && !F.isDocUrl("javascript:alert(1)") && !F.isDocUrl("ftp://x"));
{ const mk = (o) => ({ id: "x", opportunity_id: "o", kind: "question", title: "t", body: null, provenance: "unresolved", topic: "permitting", status: "open", due_on: null, url: null, role: null, email: null, phone: null, meeting_note_id: null, offering_id: null, sort: 0, created_at: "2026-12-17", ...o });
  const open = F.openByTopic([mk({}), mk({ topic: "pos", kind: "dependency" }), mk({ status: "done" }), mk({ kind: "decision", provenance: "confirmed" })]);
  ok("what's still open, by topic (questions, dependencies, anything unresolved)", JSON.stringify(open) === '[{"topic":"permitting","n":1},{"topic":"pos","n":1}]', open); }

// ── 0485 is applied in production (the live ledger, 2026-12-18): out of the held list and the paste file, and no path kept
// for before it — a deal's read that fails is a failure, said in plain words, not "the workspace arrives later". ──
{ const { readFileSync } = await import("node:fs");
  const rd = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  ok("0485 is in: not held, not in the paste file", !/0485_a_deal_is_worked_in_one_place\.sql/.test(rd("supabase/held.json")) && !/^--\s*(held: )?0485_\S*\.sql/m.test(rd("supabase/APPLY_ALL_PENDING.sql")));
  ok("0485 is in: the deal reads plainly — no path kept for before it", !/arrives-with: 0485/.test(rd("lib/dealRead.ts")) && !/missing: true/.test(rd("lib/dealRead.ts")) && !/arrives with the next database update/.test(rd("components/deal/DealApp.tsx"))); }

console.log(`DEAL PIPELINE — stages, planner, meeting reader, offerings, redaction: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
