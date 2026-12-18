"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAppStable } from "@/components/AppProvider";
import { useConfirm } from "@/components/ConfirmSheet";
import Icon from "@/components/Icon";
import { failureWords } from "@/lib/failureWords";
import { money } from "@/lib/money";
import { FAMILIES, FAMILY_WORD, REF_KINDS, priceOffering, type Family, type Offering, type RefKind } from "@/lib/offerings";
import type { Deal } from "@/lib/dealRead";

// THE OFFERING LIBRARY (0485): what GT3 can put in front of a customer, composed BY REFERENCE from the catalog (drinks),
// the food lab (bowls, grab-and-go), subscription plans and the deal catalog's services. An offering keeps which ones and
// how many; its price and ingredient cost are read from their own tables every time — change a drink's price in the
// catalog and every offering, model and planner that uses it follows. One primary action: a new offering.
const REF_WORD: Record<RefKind, string> = { product: "A drink", food: "A food item", subscription: "A subscription", service: "A service" };

export default function OfferingLibrary({ d, onSaved }: { d: Deal; onSaved: () => void }) {
  const { toast } = useAppStable();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [n, setN] = useState({ name: "", family: "performance_beverage" as Family, blurb: "" });
  const [open, setOpen] = useState<string | null>(null);
  const [pick, setPick] = useState<{ kind: RefKind; ref: string; qty: string }>({ kind: "product", ref: "", qty: "1" });
  const src = d.sources;

  const create = async () => {
    if (!supabase || !n.name.trim()) return;
    const { data, error } = await supabase.from("offerings").insert({ name: n.name.trim(), family: n.family, blurb: n.blurb.trim() || null, sort: d.offerings.length }).select("id").single();
    if (error) { toast(failureWords(error, "Couldn't add the offering"), "error"); return; }
    setN({ name: "", family: n.family, blurb: "" }); setAdding(false); setOpen((data as { id: string }).id); toast("In the library — add what it's made of"); onSaved();
  };
  const patch = async (o: Offering, p: Partial<Offering>) => {
    if (!supabase) return;
    const { error } = await supabase.from("offerings").update({ ...p, updated_at: new Date().toISOString() }).eq("id", o.id);
    if (error) toast(failureWords(error, "Couldn't save"), "error"); else onSaved();
  };
  const addItem = async (o: Offering) => {
    if (!supabase || !pick.ref) return;
    const ref = { product_id: pick.kind === "product" ? pick.ref : null, food_item_id: pick.kind === "food" ? pick.ref : null,
      subscription_key: pick.kind === "subscription" ? pick.ref : null, deal_id: pick.kind === "service" ? pick.ref : null };
    const { error } = await supabase.from("offering_items").insert({ offering_id: o.id, ref_kind: pick.kind, ...ref, qty: Math.max(0.01, Number(pick.qty) || 1), sort: d.items.filter((i) => i.offering_id === o.id).length });
    if (error) { toast(failureWords(error, "Couldn't add it"), "error"); return; }
    setPick({ ...pick, ref: "", qty: "1" }); onSaved();
  };
  const removeItem = async (id: string) => {
    if (!supabase) return;
    const { error } = await supabase.from("offering_items").delete().eq("id", id);
    if (error) toast(failureWords(error, "Couldn't remove it"), "error"); else onSaved();
  };
  const remove = async (o: Offering) => {
    if (!supabase || !(await confirm({ title: `Remove ${o.name} from the library?`, body: "Models that use it lose it from their menus.", confirmLabel: "Remove", danger: true }))) return;
    const { error } = await supabase.from("offerings").delete().eq("id", o.id);
    if (error) toast(failureWords(error, "Couldn't remove"), "error"); else onSaved();
  };
  const choices = (k: RefKind): { id: string; name: string }[] =>
    k === "product" ? src.products.map((p) => ({ id: p.id, name: p.name })) : k === "food" ? src.food.map((f) => ({ id: f.id, name: f.name }))
      : k === "subscription" ? src.subscriptions.map((s) => ({ id: s.key, name: s.label })) : src.services.map((s) => ({ id: s.id, name: s.title }));

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-pri" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>{adding ? "Close" : "+ New offering"}</button>
        <p className="vz-card-s">Prices and costs come from the catalog, the food lab and costing — never typed here.</p>
      </div>
      {adding && (
        <div className="vz-insp mpanel flex flex-col gap-2 p-3.5" aria-label="A new offering">
          <label className="flex flex-col gap-1 text-footnote">Name<input value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} maxLength={80} placeholder="Morning fuel" /></label>
          <label className="flex flex-col gap-1 text-footnote">Kind
            <select value={n.family} onChange={(e) => setN({ ...n, family: e.target.value as Family })}>{FAMILIES.map((f) => <option key={f} value={f}>{FAMILY_WORD[f]}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1 text-footnote">What the customer reads<textarea value={n.blurb} onChange={(e) => setN({ ...n, blurb: e.target.value })} maxLength={400} rows={2} /></label>
          <button type="button" className="btn-sec btn-sm self-start" onClick={create} disabled={!n.name.trim()}>Put it in the library</button>
        </div>
      )}
      {d.offerings.length === 0 && !adding && <p className="vz-card-s">The library is empty. An offering is a few things from the catalog, sold as one — cold brew with a bowl, a weekly broth subscription, an event bar.</p>}
      {FAMILIES.filter((f) => d.offerings.some((o) => o.family === f)).map((f) => (
        <section key={f} className="flex flex-col gap-1.5" aria-label={FAMILY_WORD[f]}>
          <div className="vz-col-h"><b>{FAMILY_WORD[f]}</b><span>{d.offerings.filter((o) => o.family === f).length}</span></div>
          {d.offerings.filter((o) => o.family === f).map((o) => {
            const items = d.items.filter((i) => i.offering_id === o.id);
            const pr = priceOffering(items, src);
            const isOpen = open === o.id;
            return (
              <div key={o.id} className={`vz-card${o.status === "retired" ? " opacity-60" : ""}`}>
                <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left" onClick={() => setOpen(isOpen ? null : o.id)} aria-expanded={isOpen}>
                  <span className="vz-card-t min-w-0">{o.name}</span>
                  <span className={`ev-chev${isOpen ? " open" : ""}`} aria-hidden="true">›</span>
                </button>
                <span className="vz-meta">
                  <span className={o.status === "ready" ? "k-tag ok" : "k-tag"}>{o.status === "ready" ? "Ready" : o.status === "retired" ? "Retired" : "Draft"}</span>
                  <span>{pr.priceCents != null ? `${money(pr.priceCents)} a sale` : "Price unknown"}</span>
                  <span>{pr.costCents != null ? `${money(pr.costCents)} ingredients` : "Ingredients unknown"}</span>
                  <span>{items.length} part{items.length === 1 ? "" : "s"}</span>
                </span>
                {o.blurb && <span className="vz-card-s">{o.blurb}</span>}
                {isOpen && (
                  <div className="flex flex-col gap-2">
                    {pr.lines.map((l, i) => (
                      <div key={items[i]?.id ?? i} className="flex min-h-11 items-center justify-between gap-2 text-footnote">
                        <span className="min-w-0">{l.qty !== 1 ? `${l.qty} × ` : ""}{l.name} · {l.priceCents != null ? money(l.priceCents) : "no price"} · {l.costCents != null ? `${money(l.costCents)} cost (${l.costBasis === "recipe" ? "its bill of materials" : l.costBasis === "blended" ? "blended" : "its recipe's portion"})` : "cost unknown"}</span>
                        <button type="button" className="k-icon-btn" onClick={() => void removeItem(items[i].id)} aria-label={`Take ${l.name} out`}><Icon name="close" /></button>
                      </div>
                    ))}
                    {pr.missing.length > 0 && <p className="vz-card-s">Not known yet: {pr.missing.join("; ")}.</p>}
                    <div className="grid grid-cols-1 gap-1.5 min-[460px]:grid-cols-[auto_1fr_72px_auto]">
                      <select aria-label="What to add" value={pick.kind} onChange={(e) => setPick({ kind: e.target.value as RefKind, ref: "", qty: pick.qty })}>{REF_KINDS.map((k) => <option key={k} value={k}>{REF_WORD[k]}</option>)}</select>
                      <select aria-label="Which one" value={pick.ref} onChange={(e) => setPick({ ...pick, ref: e.target.value })}><option value="">Pick one</option>{choices(pick.kind).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                      <input aria-label="How many" inputMode="decimal" value={pick.qty} onChange={(e) => setPick({ ...pick, qty: e.target.value })} />
                      <button type="button" className="btn-sec btn-sm" onClick={() => void addItem(o)} disabled={!pick.ref}>Add</button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn-sec btn-sm" onClick={() => void patch(o, { status: o.status === "ready" ? "draft" : "ready" })}>{o.status === "ready" ? "Back to draft" : "Mark ready"}</button>
                      <button type="button" className="btn-ter" onClick={() => void patch(o, { status: o.status === "retired" ? "draft" : "retired" })}>{o.status === "retired" ? "Bring back" : "Retire"}</button>
                      <button type="button" className="btn-del btn-sm" onClick={() => void remove(o)}>Remove</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}
    </>
  );
}
