// WHAT A CUSTOMER'S LINK MAY SAY OF AN OPERATING MODEL (0485). A model is built on a plan (vision_plans), so it travels on
// the Deal Room's link under the publication contract (0472/0478): only on a plan the link shows, only once the model is
// APPROVED, in the reviewed, published revision — and the live gate only takes away (a model un-approved or deleted, an
// offering taken off it, a row no longer marked disclosable: gone from the link at once).
//
// THE RULE: a link carries a model's customer words (its name, summary, hours, menu, prep, commercial terms) and NEVER its
// internal economics — ingredient costs, margins, labour, expenses, the planner's assumptions — unless the owner marked
// that exact row or figure disclosable. A menu's prices appear only when the model says to show them (they are the
// public menu's prices). public.deal_model_public is the server's answer; publicProposal here is the same rule in
// TypeScript (the preview before approval, and the tests); leaksIn checks any payload against the models it came from.
import type { Equipment, Expense, Staff } from "./dealPlanner";
import type { Provenance } from "./dealFacts";
import type { Family } from "./offerings";

export const MODEL_KINDS = ["cafe", "popup_recurring", "phased", "partner_menu", "catering", "other"] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];
export const MODEL_KIND_WORD: Record<ModelKind, string> = {
  cafe: "Long-term café", popup_recurring: "Recurring pop-ups", phased: "Phased: pop-ups, then a café", partner_menu: "On the partner's menu",
  catering: "Event catering", other: "Another model",
};
/** The plan format each kind starts its plan as (lib/visionPlans FORMATS). */
export const KIND_FORMAT: Record<ModelKind, string> = { cafe: "shared_space", popup_recurring: "pop_up", phased: "pop_up", partner_menu: "partner_menu", catering: "other", other: "other" };

export type Hours = { id: string; days: string; opens: string; closes: string };
export type Prep = { id: string; label: string; where: string | null; disclose?: boolean };
export type Term = { id: string; label: string; words: string; disclose?: boolean; p?: Provenance };
export type Model = {
  id: string; opportunity_id: string; plan_id: string; label: string; kind: ModelKind; alternative: boolean;
  /** The only name a customer's link shows for the model (and its plan); `label` is internal. Approval needs one. */
  public_title: string | null;
  status: "draft" | "approved" | "declined"; summary: string | null;
  hours: Hours[]; staffing: Staff[]; equipment: Equipment[]; prep: Prep[]; expenses: Expense[]; terms: Term[];
  assumptions: Record<string, { v: number | null; p: Provenance }>; projection: Record<string, number | null>;
  disclose: string[]; show_prices: boolean; design_ref: string | null; sort: number;
};

/** Planner figures a link may carry — each only when its key is in the model's `disclose`. */
export const PROJECTION_KEYS = ["revenue_week", "revenue_share_week", "startup_cents", "breakeven_weeks", "breakeven_units_day",
  "units_week", "ingredients_week", "labor_week", "recurring_week", "contribution_week", "margin_pct"] as const;
export type ProjectionKey = (typeof PROJECTION_KEYS)[number];
export const PROJECTION_WORD: Record<ProjectionKey, string> = {
  revenue_week: "Revenue a week", revenue_share_week: "Partner's share a week", startup_cents: "Startup cost", breakeven_weeks: "Weeks to pay back startup",
  breakeven_units_day: "Break-even, units a day", units_week: "Units a week", ingredients_week: "Ingredient cost a week", labor_week: "Labour a week",
  recurring_week: "Recurring expenses a week", contribution_week: "Contribution a week", margin_pct: "Contribution margin",
};
/** Internal by nature: shown on a link only by an explicit choice, and the screen says so when one is chosen. */
export const INTERNAL_PROJECTION: ReadonlySet<ProjectionKey> = new Set(["ingredients_week", "labor_week", "recurring_week", "contribution_week", "margin_pct"]);

/** Each section of a proposal on a link, and the only keys a row in it may carry. */
export const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  proposal: ["model_id", "label", "kind", "alternative", "summary", "hours", "menu", "terms", "staffing", "equipment", "prep", "expenses", "projection"],
  hours: ["id", "days", "opens", "closes"],
  menu: ["offering_id", "name", "family", "blurb", "items"],
  items: ["name", "price_cents"],
  terms: ["id", "label", "words"],
  staffing: ["id", "role", "count", "hours_per_week", "rate_cents"],
  equipment: ["id", "label", "qty", "how", "cents"],
  prep: ["id", "label", "where"],
  expenses: ["id", "label", "per", "cents"],
};

export type MenuEntry = { offering_id: string; name: string; family: Family; blurb: string | null; items: { name: string; price_cents: number | null }[] };
export type PublicProposal = {
  model_id: string; label: string; kind: ModelKind; alternative: boolean; summary: string | null; hours: Hours[];
  menu: { offering_id: string; name: string; family: Family; blurb: string | null; items: { name: string; price_cents?: number | null }[] }[];
  terms: { id: string; label: string; words: string }[];
  staffing: Omit<Staff, "disclose">[]; equipment: Omit<Equipment, "disclose">[]; prep: { id: string; label: string; where: string | null }[];
  expenses: Omit<Expense, "disclose">[]; projection: Partial<Record<ProjectionKey, number | null>>;
};

const on = (x: { disclose?: boolean }) => x.disclose === true;

/** The server's rule (public.deal_model_public), in TypeScript. */
export function publicProposal(m: Model, menu: readonly MenuEntry[]): PublicProposal {
  return {
    model_id: m.id, label: m.public_title?.trim() || "Option", kind: m.kind, alternative: m.alternative, summary: m.summary,
    hours: m.hours.map((h) => ({ id: h.id, days: h.days, opens: h.opens, closes: h.closes })),
    menu: menu.map((o) => ({ offering_id: o.offering_id, name: o.name, family: o.family, blurb: o.blurb,
      items: o.items.map((i) => (m.show_prices ? { name: i.name, price_cents: i.price_cents } : { name: i.name })) })),
    terms: m.terms.filter(on).map((t) => ({ id: t.id, label: t.label, words: t.words })),
    staffing: m.staffing.filter(on).map((s) => ({ id: s.id, role: s.role, count: s.count, hours_per_week: s.hours_per_week, rate_cents: s.rate_cents })),
    equipment: m.equipment.filter(on).map((e) => ({ id: e.id, label: e.label, qty: e.qty, how: e.how, cents: e.cents })),
    prep: m.prep.filter(on).map((p) => ({ id: p.id, label: p.label, where: p.where })),
    expenses: m.expenses.filter(on).map((e) => ({ id: e.id, label: e.label, per: e.per, cents: e.cents })),
    projection: Object.fromEntries(PROJECTION_KEYS.filter((k) => m.disclose.includes(k) && k in m.projection).map((k) => [k, m.projection[k]])),
  };
}

type J = unknown;
const obj = (v: J): Record<string, J> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, J>) : {});
const arr = (v: J): J[] => (Array.isArray(v) ? v : []);

/** Everything a link's payload says of a model that it shouldn't: a key outside its section's allow-list, a row the model
 *  doesn't mark disclosable (by id), a figure not disclosed, a price when prices aren't shown, a model that isn't approved.
 *  Empty is clean. `models` are the rows as they stand now. */
export function leaksIn(payload: J, models: readonly Pick<Model, "id" | "plan_id" | "status" | "label" | "public_title" | "staffing" | "equipment" | "prep" | "expenses" | "terms" | "disclose" | "show_prices">[]): string[] {
  const out: string[] = [];
  for (const pl of arr(obj(payload).plans).map(obj)) {
    if (!("proposal" in pl)) continue;
    const pr = obj(pl.proposal);
    const m = models.find((x) => x.id === pr.model_id);
    if (!m) { out.push(`plan ${String(pl.id)}: a proposal for a model that isn't there`); continue; }
    if (m.status !== "approved") out.push(`${m.id}: not approved`);
    if (m.plan_id !== pl.id) out.push(`${m.id}: on another plan`);
    // The internal names never travel: the proposal and its plan are called by the public title.
    if (pr.label !== (m.public_title?.trim() || "Option")) out.push(`${m.id}: the proposal isn't called by its public title`);
    if (pl.name !== pr.label) out.push(`${m.id}: the plan's internal name is on the link`);
    for (const k of Object.keys(pr)) if (!ALLOWED.proposal.includes(k)) out.push(`${m.id}: ${k}`);
    for (const sec of ["hours", "terms", "staffing", "equipment", "prep", "expenses"] as const) {
      const ok = sec === "hours" ? null : new Set((m[sec] as { id: string; disclose?: boolean }[]).filter(on).map((x) => x.id));
      for (const row of arr(pr[sec]).map(obj)) {
        for (const k of Object.keys(row)) if (!ALLOWED[sec].includes(k)) out.push(`${m.id}: ${sec}.${k}`);
        if (ok && !ok.has(String(row.id))) out.push(`${m.id}: ${sec} row ${String(row.id)} is not disclosable`);
      }
    }
    for (const o of arr(pr.menu).map(obj)) {
      for (const k of Object.keys(o)) if (!ALLOWED.menu.includes(k)) out.push(`${m.id}: menu.${k}`);
      for (const it of arr(o.items).map(obj)) {
        for (const k of Object.keys(it)) if (!ALLOWED.items.includes(k)) out.push(`${m.id}: menu item ${k}`);
        if (!m.show_prices && "price_cents" in it) out.push(`${m.id}: a price, with prices not shown`);
      }
    }
    for (const k of Object.keys(obj(pr.projection))) if (!(PROJECTION_KEYS as readonly string[]).includes(k) || !m.disclose.includes(k)) out.push(`${m.id}: projection.${k} is not disclosed`);
  }
  return out;
}

/** A proposal as read from a link (lib/visionRead toVision): the shape above, or null when the plan has none. */
export function toProposal(v: J): PublicProposal | null {
  const p = obj(v);
  if (typeof p.model_id !== "string" || typeof p.label !== "string") return null;
  const s = (x: J) => (typeof x === "string" ? x : "");
  const n = (x: J) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  return {
    model_id: p.model_id, label: p.label, kind: (MODEL_KINDS as readonly string[]).includes(s(p.kind)) ? (p.kind as ModelKind) : "other",
    alternative: p.alternative === true, summary: typeof p.summary === "string" ? p.summary : null,
    hours: arr(p.hours).map(obj).map((h) => ({ id: s(h.id), days: s(h.days), opens: s(h.opens), closes: s(h.closes) })),
    menu: arr(p.menu).map(obj).map((o) => ({ offering_id: s(o.offering_id), name: s(o.name), family: s(o.family) as Family, blurb: typeof o.blurb === "string" ? o.blurb : null,
      items: arr(o.items).map(obj).map((i) => ("price_cents" in i ? { name: s(i.name), price_cents: n(i.price_cents) } : { name: s(i.name) })) })),
    terms: arr(p.terms).map(obj).map((t) => ({ id: s(t.id), label: s(t.label), words: s(t.words) })),
    staffing: arr(p.staffing).map(obj).map((x) => ({ id: s(x.id), role: s(x.role), count: n(x.count) ?? 0, hours_per_week: n(x.hours_per_week) ?? 0, rate_cents: n(x.rate_cents) })),
    equipment: arr(p.equipment).map(obj).map((x) => ({ id: s(x.id), label: s(x.label), qty: n(x.qty) ?? 1, how: (["buy", "lease", "partner"].includes(s(x.how)) ? x.how : "buy") as Equipment["how"], cents: n(x.cents) })),
    prep: arr(p.prep).map(obj).map((x) => ({ id: s(x.id), label: s(x.label), where: typeof x.where === "string" ? x.where : null })),
    expenses: arr(p.expenses).map(obj).map((x) => ({ id: s(x.id), label: s(x.label), per: (["once", "week", "month"].includes(s(x.per)) ? x.per : "once") as Expense["per"], cents: n(x.cents) })),
    projection: Object.fromEntries(PROJECTION_KEYS.filter((k) => k in obj(p.projection)).map((k) => [k, n(obj(p.projection)[k])])),
  };
}

/** A new row's id inside a model's lists (stable once made; the link's live gate keys on it). */
export const rowId = (): string => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `r${Math.random().toString(36).slice(2, 12)}`);
