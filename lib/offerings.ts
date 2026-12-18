// THE OFFERING LIBRARY (0485). What GT3 can put in front of a customer — performance beverages, cold brew and nitro, bone
// broth, bowls, grab-and-go, subscriptions, event catering, member offerings, pre-order — composed from what already
// exists, BY REFERENCE: a drink is a row of public.products, a bowl a row of public.food_items, a subscription a row of
// public.subscription_plans, a service a deal from the pipeline's catalog (public.deals). An offering stores which ones
// and how many — never a price or a recipe. Its price and its ingredient cost are read, every time, from those tables
// and from costing (lib/cogs drinkCogs, lib/food portionCost, product_economics_live); what isn't known is named, never
// zeroed. Pure: give it the rows, it answers.

export const FAMILIES = ["performance_beverage", "cold_brew_nitro", "bone_broth", "bowl", "grab_and_go", "subscription", "event_catering", "member", "pre_order"] as const;
export type Family = (typeof FAMILIES)[number];
export const FAMILY_WORD: Record<Family, string> = {
  performance_beverage: "Performance beverages", cold_brew_nitro: "Cold brew & nitro", bone_broth: "Bone broth", bowl: "Bowls",
  grab_and_go: "Grab-and-go", subscription: "Subscriptions", event_catering: "Event catering", member: "Member offerings", pre_order: "Pre-order",
};
export const REF_KINDS = ["product", "food", "subscription", "service"] as const;
export type RefKind = (typeof REF_KINDS)[number];

export type Offering = { id: string; name: string; family: Family; blurb: string | null; status: "draft" | "ready" | "retired"; sort: number };
export type OfferingItem = {
  id: string; offering_id: string; ref_kind: RefKind; qty: number; sort: number;
  product_id: string | null; food_item_id: string | null; subscription_key: string | null; deal_id: string | null;
};

/** The authoritative rows, as read (each list may be empty where RLS says no — then the figure is unknown, not zero). */
export type Sources = {
  products: readonly { id: string; name: string; price_cents: number; econ_key?: string | null; active?: boolean }[];
  /** Per-serving ingredient cost by product id, from its bill of materials (lib/cogs drinkCogs). */
  productCost: ReadonlyMap<string, { cents: number; uncosted: number; hasRecipe: boolean }>;
  /** The blended unit cost by econ key (product_economics_live) — the fallback when a drink has no bill of materials. */
  econCost: ReadonlyMap<string, number | null>;
  food: readonly { id: string; name: string; target_price_cents: number | null }[];
  /** Per-portion ingredient cost by food item id, from its approved recipe (lib/food portionCost); null = not costed. */
  foodCost: ReadonlyMap<string, number | null>;
  subscriptions: readonly { key: string; label: string; price_cents: number; period_days: number }[];
  services: readonly { id: string; title: string; model: string; monthly_cents: number | null }[];
};
export const NO_SOURCES: Sources = { products: [], productCost: new Map(), econCost: new Map(), food: [], foodCost: new Map(), subscriptions: [], services: [] };

export type Line = { name: string; kind: RefKind; qty: number; priceCents: number | null; costCents: number | null; costBasis: "recipe" | "blended" | "portion" | "none" };
export type Priced = { priceCents: number | null; costCents: number | null; lines: Line[]; missing: string[] };

/** One item of an offering, priced and costed from its source. */
export function lineOf(it: OfferingItem, src: Sources): Line {
  const q = it.qty > 0 ? it.qty : 1;
  if (it.ref_kind === "product") {
    const p = src.products.find((x) => x.id === it.product_id);
    if (!p) return { name: "A drink no longer in the catalog", kind: "product", qty: q, priceCents: null, costCents: null, costBasis: "none" };
    const bom = src.productCost.get(p.id);
    if (bom && bom.hasRecipe && bom.uncosted === 0) return { name: p.name, kind: "product", qty: q, priceCents: p.price_cents, costCents: bom.cents, costBasis: "recipe" };
    const blended = p.econ_key ? src.econCost.get(p.econ_key) ?? null : null;
    return { name: p.name, kind: "product", qty: q, priceCents: p.price_cents, costCents: blended, costBasis: blended != null ? "blended" : "none" };
  }
  if (it.ref_kind === "food") {
    const f = src.food.find((x) => x.id === it.food_item_id);
    if (!f) return { name: "A food item no longer in the lab", kind: "food", qty: q, priceCents: null, costCents: null, costBasis: "none" };
    const c = src.foodCost.get(f.id) ?? null;
    return { name: f.name, kind: "food", qty: q, priceCents: f.target_price_cents, costCents: c, costBasis: c != null ? "portion" : "none" };
  }
  if (it.ref_kind === "subscription") {
    const s = src.subscriptions.find((x) => x.key === it.subscription_key);
    if (!s) return { name: "A subscription plan no longer offered", kind: "subscription", qty: q, priceCents: null, costCents: null, costBasis: "none" };
    return { name: s.label, kind: "subscription", qty: q, priceCents: s.price_cents, costCents: null, costBasis: "none" };
  }
  const d = src.services.find((x) => x.id === it.deal_id);
  if (!d) return { name: "A service no longer on the table", kind: "service", qty: q, priceCents: null, costCents: null, costBasis: "none" };
  return { name: d.title, kind: "service", qty: q, priceCents: d.model === "monthly" || d.model === "flat" ? d.monthly_cents : null, costCents: null, costBasis: "none" };
}

/** An offering's price and ingredient cost per unit sold: the sum of its items, each × its quantity. A missing price or
 *  cost on any item makes that figure unknown for the whole offering, and says which. */
export function priceOffering(items: readonly OfferingItem[], src: Sources): Priced {
  const lines = [...items].sort((a, b) => a.sort - b.sort).map((it) => lineOf(it, src));
  const missing: string[] = [];
  let price = 0, cost = 0, priceKnown = lines.length > 0, costKnown = lines.length > 0;
  for (const l of lines) {
    if (l.priceCents == null) { priceKnown = false; missing.push(`${l.name}: price`); } else price += Math.round(l.priceCents * l.qty);
    if (l.costCents == null) { costKnown = false; if (l.kind === "product" || l.kind === "food") missing.push(`${l.name}: ingredient cost`); } else cost += Math.round(l.costCents * l.qty);
  }
  if (!lines.length) missing.push("nothing in it yet");
  return { priceCents: priceKnown ? price : null, costCents: costKnown ? cost : null, lines, missing };
}

/** The one reference an item holds must match its kind (0485 checks the same). */
export function refOk(it: Pick<OfferingItem, "ref_kind" | "product_id" | "food_item_id" | "subscription_key" | "deal_id">): boolean {
  const set = [it.product_id, it.food_item_id, it.subscription_key, it.deal_id].filter((x) => x != null).length;
  const mine = it.ref_kind === "product" ? it.product_id : it.ref_kind === "food" ? it.food_item_id : it.ref_kind === "subscription" ? it.subscription_key : it.deal_id;
  return set === 1 && mine != null;
}
