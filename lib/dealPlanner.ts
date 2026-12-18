// THE PLANNER (0485) — an operating model's week, worked out the same way every time. Given a model's menu (offerings,
// each priced and costed from the authoritative tables by lib/offerings), its staffing, equipment, expenses and the
// assumptions it stands on (each labelled: customer-confirmed, GT3 assumption, proposed term, unresolved), it answers:
//
//   revenue / week          = units a day × days a week × the mix's average price
//   ingredient cost / week  = units a day × days a week × the mix's average ingredient cost × (1 + waste)
//   revenue share / week    = revenue × the partner's share
//   card fees / week        = revenue × the card fee
//   labour / week           = Σ people × hours a week × hourly cost
//   recurring / week        = Σ weekly expenses + monthly ones × 12 ÷ 52 (leased equipment included)
//   contribution / week     = revenue − ingredients − revenue share − card fees − labour − recurring
//   startup                 = one-time expenses + equipment bought
//   break-even, units a day = (labour + recurring) ÷ (days × what one unit leaves after share, fees and ingredients)
//   break-even, weeks       = startup ÷ contribution a week (rounded up)
//
// Contribution here is before rent the partner doesn't charge, GT3's overhead and tax — it is not profit, and the screen
// says so. Unknown inputs make the figures that need them unknown (null) and are named; nothing is zeroed. Cents, whole.
// Pure and deterministic: no clock, no I/O.
import type { Provenance } from "./dealFacts";
import { moneyRound } from "./money";

export type Assume = { v: number | null; p: Provenance };
export const ASSUMPTION_KEYS = ["units_per_day", "days_per_week", "rev_share_pct", "card_fee_pct", "waste_pct", "horizon_weeks"] as const;
export type AssumptionKey = (typeof ASSUMPTION_KEYS)[number];
export type Assumptions = Record<AssumptionKey, Assume>;
export const ASSUMPTION_WORD: Record<AssumptionKey, { label: string; unit: string }> = {
  units_per_day: { label: "Units sold a day", unit: "units" },
  days_per_week: { label: "Days open a week", unit: "days" },
  rev_share_pct: { label: "Revenue share to the partner", unit: "%" },
  card_fee_pct: { label: "Card fees", unit: "%" },
  waste_pct: { label: "Waste", unit: "%" },
  horizon_weeks: { label: "Weeks to plan for", unit: "weeks" },
};
export const DEFAULT_ASSUMPTIONS: Assumptions = {
  units_per_day: { v: null, p: "assumption" }, days_per_week: { v: null, p: "assumption" }, rev_share_pct: { v: 0, p: "proposed" },
  card_fee_pct: { v: 3, p: "assumption" }, waste_pct: { v: 5, p: "assumption" }, horizon_weeks: { v: 52, p: "assumption" },
};

export type Staff = { id: string; role: string; count: number; hours_per_week: number; rate_cents: number | null; disclose?: boolean };
export type Equipment = { id: string; label: string; qty: number; cents: number | null; how: "buy" | "lease" | "partner"; disclose?: boolean };
export type Expense = { id: string; label: string; cents: number | null; per: "once" | "week" | "month"; disclose?: boolean };
export type MixLine = { offering_id: string; name: string; mix_pct: number; priceCents: number | null; costCents: number | null };
export type PlanInput = { mix: readonly MixLine[]; staffing: readonly Staff[]; equipment: readonly Equipment[]; expenses: readonly Expense[]; a: Assumptions };

export type Week = { units: number | null; revenue: number | null; ingredients: number | null; revShare: number | null; fees: number | null; labor: number | null; recurring: number | null; contribution: number | null };
export type PlanOut = {
  avgPrice: number | null; avgCost: number | null; perUnitLeaves: number | null;
  week: Week; marginPct: number | null; startup: number | null;
  breakEvenUnitsPerDay: number | null; breakEvenWeeks: number | null;
  /** Contribution over the horizon, less startup (what the model has made back by the end of it). */
  horizonNet: number | null;
  missing: string[];
  /** The assumptions it stood on, each with its provenance — shown beside the figures. */
  basis: { key: AssumptionKey; label: string; value: number | null; provenance: Provenance }[];
};

const r = (x: number) => Math.round(x);
const nn = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);
const WEEKS_A_MONTH = 52 / 12;

/** The mix's weights: as given (normalised to 100), or even when none is set. */
export function weights(mix: readonly Pick<MixLine, "mix_pct">[]): number[] {
  const raw = mix.map((m) => (nn(m.mix_pct) && m.mix_pct > 0 ? m.mix_pct : 0));
  const sum = raw.reduce((a, b) => a + b, 0);
  return sum > 0 ? raw.map((x) => x / sum) : mix.map(() => (mix.length ? 1 / mix.length : 0));
}

export function laborWeek(staff: readonly Staff[]): number | null {
  let t = 0;
  for (const s of staff) { if (!nn(s.rate_cents)) return null; t += Math.max(0, s.count) * Math.max(0, s.hours_per_week) * s.rate_cents; }
  return r(t);
}
export function recurringWeek(expenses: readonly Expense[], equipment: readonly Equipment[]): number | null {
  let t = 0;
  for (const e of expenses) { if (e.per === "once") continue; if (!nn(e.cents)) return null; t += e.per === "week" ? e.cents : e.cents / WEEKS_A_MONTH; }
  for (const q of equipment) { if (q.how !== "lease") continue; if (!nn(q.cents)) return null; t += (Math.max(1, q.qty) * q.cents) / WEEKS_A_MONTH; }
  return r(t);
}
export function startupCost(expenses: readonly Expense[], equipment: readonly Equipment[]): number | null {
  let t = 0;
  for (const e of expenses) { if (e.per !== "once") continue; if (!nn(e.cents)) return null; t += e.cents; }
  for (const q of equipment) { if (q.how !== "buy") continue; if (!nn(q.cents)) return null; t += Math.max(1, q.qty) * q.cents; }
  return r(t);
}

export function planModel(input: PlanInput): PlanOut {
  const { mix, a } = input;
  const missing: string[] = [];
  const w = weights(mix);
  let avgPrice: number | null = mix.length ? 0 : null, avgCost: number | null = mix.length ? 0 : null;
  mix.forEach((m, i) => {
    if (avgPrice != null) { if (nn(m.priceCents)) avgPrice += w[i] * m.priceCents; else { avgPrice = null; missing.push(`${m.name}: price`); } }
    if (avgCost != null) { if (nn(m.costCents)) avgCost += w[i] * m.costCents; else { avgCost = null; missing.push(`${m.name}: ingredient cost`); } }
  });
  if (!mix.length) missing.push("the menu (no offerings on this model)");
  const units = a.units_per_day.v, days = a.days_per_week.v;
  if (!nn(units)) missing.push("units sold a day");
  if (!nn(days)) missing.push("days open a week");
  const share = (nn(a.rev_share_pct.v) ? a.rev_share_pct.v : 0) / 100;
  const fee = (nn(a.card_fee_pct.v) ? a.card_fee_pct.v : 0) / 100;
  const waste = (nn(a.waste_pct.v) ? a.waste_pct.v : 0) / 100;
  const weekUnits = nn(units) && nn(days) ? units * days : null;
  const revenue = weekUnits != null && avgPrice != null ? r(weekUnits * avgPrice) : null;
  const ingredients = weekUnits != null && avgCost != null ? r(weekUnits * avgCost * (1 + waste)) : null;
  const revShare = revenue != null ? r(revenue * share) : null;
  const fees = revenue != null ? r(revenue * fee) : null;
  const labor = laborWeek(input.staffing);
  if (labor == null) missing.push("an hourly cost for every role");
  const recurring = recurringWeek(input.expenses, input.equipment);
  if (recurring == null) missing.push("an amount for every recurring expense");
  const startup = startupCost(input.expenses, input.equipment);
  if (startup == null) missing.push("an amount for every one-time cost");
  const contribution = [revenue, ingredients, revShare, fees, labor, recurring].every(nn)
    ? (revenue as number) - (ingredients as number) - (revShare as number) - (fees as number) - (labor as number) - (recurring as number) : null;
  const marginPct = contribution != null && revenue ? Math.round((1000 * contribution) / revenue) / 10 : null;
  const perUnitLeaves = avgPrice != null && avgCost != null ? avgPrice * (1 - share - fee) - avgCost * (1 + waste) : null;
  const fixed = labor != null && recurring != null ? labor + recurring : null;
  const breakEvenUnitsPerDay = perUnitLeaves != null && fixed != null && nn(days) && days > 0
    ? (fixed === 0 ? 0 : perUnitLeaves > 0 ? Math.ceil(fixed / (perUnitLeaves * days)) : null) : null;
  const breakEvenWeeks = startup != null && contribution != null ? (startup === 0 ? 0 : contribution > 0 ? Math.ceil(startup / contribution) : null) : null;
  const H = a.horizon_weeks.v;
  const horizonNet = contribution != null && startup != null && nn(H) ? r(contribution * H - startup) : null;
  return {
    avgPrice: avgPrice != null ? r(avgPrice) : null, avgCost: avgCost != null ? r(avgCost) : null, perUnitLeaves: perUnitLeaves != null ? r(perUnitLeaves) : null,
    week: { units: weekUnits, revenue, ingredients, revShare, fees, labor, recurring, contribution },
    marginPct, startup, breakEvenUnitsPerDay, breakEvenWeeks, horizonNet, missing: [...new Set(missing)],
    basis: ASSUMPTION_KEYS.map((k) => ({ key: k, label: ASSUMPTION_WORD[k].label, value: a[k].v, provenance: a[k].p })),
  };
}

/** The figures saved on the model (deal_models.projection) — what the link may show, key by key, when the owner marks
 *  that key disclosable (lib/dealProposal PROJECTION_KEYS). */
export function projectionOf(o: PlanOut): Record<string, number | null> {
  return {
    revenue_week: o.week.revenue, revenue_share_week: o.week.revShare, startup_cents: o.startup,
    breakeven_weeks: o.breakEvenWeeks, breakeven_units_day: o.breakEvenUnitsPerDay,
    ingredients_week: o.week.ingredients, labor_week: o.week.labor, recurring_week: o.week.recurring,
    contribution_week: o.week.contribution, margin_pct: o.marginPct, units_week: o.week.units,
  };
}

/** The side-by-side: one row per figure, one column per model; `best` marks the strongest cell where better is clear. */
export type CompareRow = { key: string; label: string; cells: (number | null)[]; kind: "cents" | "pct" | "n" | "weeks"; best: number | null };
export function compareModels(outs: readonly PlanOut[]): CompareRow[] {
  const row = (key: string, label: string, kind: CompareRow["kind"], f: (o: PlanOut) => number | null, better: "high" | "low" | null): CompareRow => {
    const cells = outs.map(f);
    let best: number | null = null;
    if (better && cells.filter(nn).length > 1) {
      cells.forEach((c, i) => { if (nn(c) && (best == null || (better === "high" ? c > (cells[best] as number) : c < (cells[best] as number)))) best = i; });
    }
    return { key, label, cells, kind, best };
  };
  return [
    row("startup", "Startup cost", "cents", (o) => o.startup, "low"),
    row("revenue", "Revenue a week", "cents", (o) => o.week.revenue, "high"),
    row("ingredients", "Ingredients a week", "cents", (o) => o.week.ingredients, null),
    row("labor", "Labour a week", "cents", (o) => o.week.labor, null),
    row("recurring", "Recurring expenses a week", "cents", (o) => o.week.recurring, null),
    row("revShare", "Revenue share a week", "cents", (o) => o.week.revShare, null),
    row("contribution", "Contribution a week", "cents", (o) => o.week.contribution, "high"),
    row("margin", "Contribution margin", "pct", (o) => o.marginPct, "high"),
    row("beUnits", "Break-even, units a day", "n", (o) => o.breakEvenUnitsPerDay, "low"),
    row("beWeeks", "Startup paid back", "weeks", (o) => o.breakEvenWeeks, "low"),
  ];
}

/** A figure, said: $1,234 (lib/money moneyRound) · 41.2% · 18 a day · 12 weeks; "—" when unknown. */
export function figure(v: number | null, kind: CompareRow["kind"]): string {
  if (!nn(v)) return "—";
  if (kind === "cents") return moneyRound(v);
  if (kind === "pct") return `${v}%`;
  if (kind === "weeks") return v === 0 ? "No startup" : `${v} week${v === 1 ? "" : "s"}`;
  return `${v} a day`;
}
