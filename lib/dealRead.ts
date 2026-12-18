// THE DEAL, READ (0485) — everything one opportunity's screen needs, in one place: the account and its stage, its facts,
// its meetings and their tasks, its operating models (each with its plan), the offering library, and the authoritative
// rows that price and cost an offering (products and their bills of materials, product_economics_live, food items and
// their approved recipes' portions, subscription plans, the deal catalog). Prices and costs are read here, every time,
// from their own tables — nothing is copied into the deal. RLS decides what comes back: a list that can't be read
// arrives empty and the figure that needed it says unknown, never zero.
import type { SupabaseClient } from "@supabase/supabase-js";
import { drinkCogs, type Component, type InvCost } from "./cogs";
import { portionCost, type FoodRecipe } from "./food";
import { stageOf, type Stage } from "./dealStages";
import type { Fact } from "./dealFacts";
import type { Model } from "./dealProposal";
import type { Offering, OfferingItem, Sources } from "./offerings";

export type DealOpp = {
  id: string; stage: Stage; value_cents: number | null; next_step: string | null; next_step_at: string | null;
  vendor: { id: string; name: string; vendor_type: string | null } | null; deal_title: string | null;
};
export type Meeting = { id: string; title: string; met_on: string; summary: string | null; visibility: string | null };
export type Task = { id: string; label: string; done: boolean; meeting_note_id: string | null; opportunity_id: string | null; due_at: string | null; assignee: string | null };
export type ModelOffering = { id: string; model_id: string; offering_id: string; mix_pct: number | null; sort: number };
export type Deal = {
  opp: DealOpp; facts: Fact[]; meetings: Meeting[]; tasks: Task[];
  models: Model[]; modelOfferings: ModelOffering[]; offerings: Offering[]; items: OfferingItem[]; sources: Sources;
  /** 0485 isn't applied yet: the tables aren't there (the screen says so, and what to do). */
  missing: boolean;
};

const absent = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message ?? ""));

export async function readDeal(sb: SupabaseClient, oppId: string): Promise<Deal> {
  const o = await sb.from("opportunities").select("id, stage, value_cents, next_step, next_step_at, vendors(id, name, vendor_type), deals(title)").eq("id", oppId).maybeSingle();
  if (o.error) throw new Error(o.error.message);
  if (!o.data) throw new Error("That opportunity isn't on the pipeline (or isn't yours to see).");
  const row = o.data as unknown as { id: string; stage: string; value_cents: number | null; next_step: string | null; next_step_at: string | null; vendors: DealOpp["vendor"]; deals: { title: string } | null };
  const opp: DealOpp = { id: row.id, stage: stageOf(row.stage), value_cents: row.value_cents, next_step: row.next_step, next_step_at: row.next_step_at, vendor: row.vendors, deal_title: row.deals?.title ?? null };

  // arrives-with: 0485 — before it's applied these five reads answer "no such table"; the screen says the workspace is on its
  // way (missing) and the account still opens. The model offerings are read only once the models are (below).
  const [facts, meetings, models, offerings, items] = await Promise.all([
    sb.from("deal_facts").select("*").eq("opportunity_id", oppId).order("sort").order("created_at").limit(1000),
    sb.from("meeting_notes").select("id, title, met_on, summary, visibility").eq("opportunity_id", oppId).is("archived_at", null).order("met_on", { ascending: false }).limit(200),
    sb.from("deal_models").select("*").eq("opportunity_id", oppId).order("sort").order("created_at"),
    sb.from("offerings").select("id, name, family, blurb, status, sort").order("family").order("sort").order("name").limit(500),
    sb.from("offering_items").select("id, offering_id, ref_kind, qty, sort, product_id, food_item_id, subscription_key, deal_id").order("sort").limit(2000),
  ]);
  if ([facts.error, models.error, offerings.error, items.error].some(absent)) {
    return { opp, facts: [], meetings: [], tasks: [], models: [], modelOfferings: [], offerings: [], items: [], sources: await readSources(sb), missing: true };
  }
  for (const r of [facts, meetings, models, offerings, items]) if (r.error) throw new Error(r.error.message);
  const ms = (models.data ?? []) as Model[];
  const meetingRows = (meetings.data ?? []) as Meeting[];
  const [mo, tasks, sources] = await Promise.all([
    ms.length ? sb.from("deal_model_offerings").select("id, model_id, offering_id, mix_pct, sort").in("model_id", ms.map((m) => m.id)).order("sort") : Promise.resolve({ data: [], error: null }),
    // The deal's tasks: its meetings' and its own (0485 — added by hand, on the opportunity).
    sb.from("event_tasks").select("id, label, done, meeting_note_id, opportunity_id, due_at, assignee")
      .or([`opportunity_id.eq.${oppId}`, ...(meetingRows.length ? [`meeting_note_id.in.(${meetingRows.map((m) => m.id).join(",")})`] : [])].join(",")).order("sort"),
    readSources(sb),
  ]);
  if (mo.error) throw new Error(mo.error.message);
  return {
    opp, facts: (facts.data ?? []) as Fact[], meetings: meetingRows, tasks: tasks.error ? [] : ((tasks.data ?? []) as Task[]),
    models: ms.map((m) => ({ ...m, disclose: m.disclose ?? [] })), modelOfferings: (mo.data ?? []) as ModelOffering[],
    offerings: (offerings.data ?? []) as Offering[], items: ((items.data ?? []) as OfferingItem[]).map((i) => ({ ...i, qty: Number(i.qty) })),
    sources, missing: false,
  };
}

/** The authoritative rows that price and cost an offering. Each read is soft: a list RLS keeps back is empty, and the
 *  figure that needed it is unknown. Only the numbers costing needs are read from a recipe — never its method. */
export async function readSources(sb: SupabaseClient): Promise<Sources> {
  const [p, pc, inv, econ, food, fr, subs, deals] = await Promise.all([
    sb.from("products").select("id, name, price_cents, econ_key, active").eq("active", true).order("sort"),
    sb.from("product_components").select("product_id, inventory_item_id, qty_per_serving, unit"),
    sb.from("inventory_items").select("id, name, unit_cost, unit, market"),
    sb.from("product_economics_live").select("product_key, unit_cost_cents"),
    sb.from("food_items").select("id, name, target_price_cents, status").neq("status", "retired"),
    sb.from("food_recipes").select("food_item_id, version, status, portion_g, cook_loss_pct, components").eq("status", "approved"),
    sb.from("subscription_plans").select("key, label, price_cents, period_days, active").eq("active", true),
    sb.from("deals").select("id, title, model, monthly_cents, active").eq("active", true).order("sort"),
  ]);
  const products = (p.data ?? []) as Sources["products"] extends readonly (infer R)[] ? R[] : never;
  const invById = new Map<string, InvCost>(((inv.data ?? []) as InvCost[]).map((x) => [x.id, x]));
  const comps = (pc.data ?? []) as Component[];
  const productCost = new Map<string, { cents: number; uncosted: number; hasRecipe: boolean }>();
  if (!pc.error && !inv.error) for (const x of products) { const d = drinkCogs(x.id, comps, invById); productCost.set(x.id, { cents: d.cents, uncosted: d.uncosted, hasRecipe: d.hasRecipe }); }
  const econCost = new Map<string, number | null>(((econ.data ?? []) as { product_key: string; unit_cost_cents: number | null }[]).map((r) => [r.product_key, r.unit_cost_cents]));
  const foodCost = new Map<string, number | null>();
  const latest = new Map<string, Pick<FoodRecipe, "portion_g" | "cook_loss_pct" | "components" | "version">>();
  for (const r of (fr.data ?? []) as (Pick<FoodRecipe, "food_item_id" | "version" | "portion_g" | "cook_loss_pct" | "components">)[]) {
    const had = latest.get(r.food_item_id);
    if (!had || r.version > had.version) latest.set(r.food_item_id, r);
  }
  for (const [id, r] of latest) foodCost.set(id, portionCost(r).ingredientCents);
  return {
    products, productCost, econCost,
    food: (food.data ?? []) as Sources["food"] extends readonly (infer R)[] ? R[] : never, foodCost,
    subscriptions: (subs.data ?? []) as Sources["subscriptions"] extends readonly (infer R)[] ? R[] : never,
    services: (deals.data ?? []) as Sources["services"] extends readonly (infer R)[] ? R[] : never,
  };
}
