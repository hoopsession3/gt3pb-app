"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAppStable } from "@/components/AppProvider";
import { Segmented } from "@/components/controls";
import { failureWords } from "@/lib/failureWords";
import { ASSUMPTION_KEYS, ASSUMPTION_WORD, DEFAULT_ASSUMPTIONS, compareModels, figure, planModel, projectionOf, type AssumptionKey, type Assumptions, type MixLine, type PlanOut } from "@/lib/dealPlanner";
import { INTERNAL_PROJECTION, PROJECTION_KEYS, PROJECTION_WORD, type Model } from "@/lib/dealProposal";
import { PROVENANCES, PROVENANCE_WORD, PROVENANCE_TAG, type Provenance } from "@/lib/dealFacts";
import { priceOffering } from "@/lib/offerings";
import type { Deal } from "@/lib/dealRead";

// THE PLANNER (0485): every model of this deal side by side — startup, revenue, ingredients (from costing), labour,
// recurring expenses, the partner's share, contribution and its margin, and break-even in units a day and weeks — worked
// by lib/dealPlanner the same way every time. Change an assumption and every figure moves with it; each assumption says
// how far it's known (customer-confirmed, GT3 assumption, proposed term, unresolved). Saving keeps the assumptions and the
// figures on each model; which figures a customer's link may show is chosen here too, figure by figure.
const asOf = (m: Model): Assumptions => {
  const a = (m.assumptions ?? {}) as Partial<Assumptions>;
  return Object.fromEntries(ASSUMPTION_KEYS.map((k) => [k, a[k] && typeof a[k] === "object" ? { v: a[k]!.v ?? null, p: a[k]!.p ?? DEFAULT_ASSUMPTIONS[k].p } : DEFAULT_ASSUMPTIONS[k]])) as Assumptions;
};

export function mixOf(d: Deal, modelId: string): MixLine[] {
  return d.modelOfferings.filter((x) => x.model_id === modelId).sort((a, b) => a.sort - b.sort).flatMap((x) => {
    const o = d.offerings.find((y) => y.id === x.offering_id);
    if (!o) return [];
    const p = priceOffering(d.items.filter((i) => i.offering_id === o.id), d.sources);
    return [{ offering_id: o.id, name: o.name, mix_pct: x.mix_pct ?? 0, priceCents: p.priceCents, costCents: p.costCents }];
  });
}

export default function DealPlanner({ d, onSaved }: { d: Deal; onSaved: () => void }) {
  const { toast } = useAppStable();
  const [edits, setEdits] = useState<Record<string, Assumptions>>({});
  const [shown, setShown] = useState<Record<string, string[]>>({});
  const [at, setAt] = useState<string>(d.models[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const aOf = (m: Model) => edits[m.id] ?? asOf(m);
  const discOf = (m: Model) => shown[m.id] ?? m.disclose;
  // Worked out on every render: a handful of models, pure arithmetic.
  const outs: PlanOut[] = d.models.map((m) => planModel({ mix: mixOf(d, m.id), staffing: m.staffing, equipment: m.equipment, expenses: m.expenses, a: aOf(m) }));
  const rows = compareModels(outs);
  const dirty = Object.keys(edits).length > 0 || Object.keys(shown).length > 0;
  const cur = d.models.find((m) => m.id === at) ?? d.models[0];

  if (!d.models.length) return <p className="vz-card-s">Add a model first (Models) — the planner puts every model of this deal side by side.</p>;

  const setA = (m: Model, k: AssumptionKey, p: Partial<{ v: number | null; p: Provenance }>) => setEdits((e) => ({ ...e, [m.id]: { ...aOf(m), [k]: { ...aOf(m)[k], ...p } } }));
  const save = async () => {
    if (!supabase) return;
    setBusy(true);
    const results = await Promise.all(d.models.map((m, i) => (edits[m.id] || shown[m.id]
      ? supabase!.from("deal_models").update({ assumptions: aOf(m), projection: projectionOf(outs[i]), disclose: discOf(m) }).eq("id", m.id)
      : supabase!.from("deal_models").update({ projection: projectionOf(outs[i]) }).eq("id", m.id))));
    setBusy(false);
    const bad = results.find((r) => r.error);
    if (bad?.error) { toast(failureWords(bad.error, "Couldn't save the planner"), "error"); return; }
    setEdits({}); setShown({}); toast("Saved — each model keeps its assumptions and figures"); onSaved();
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-pri" onClick={save} disabled={busy}>{busy ? "Saving…" : dirty ? "Save the assumptions" : "Save the figures"}</button>
        <p className="vz-card-s">Contribution is before GT3&apos;s overhead and tax — not profit.</p>
      </div>

      <div className="vz-cmp-wrap" role="region" aria-label="The models, side by side" tabIndex={0}>
        <table className="vz-cmp">
          <thead><tr><th scope="col">Figure</th>{d.models.map((m) => <th key={m.id} scope="col">{m.label}{m.alternative ? " ★" : ""}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className={new Set(r.cells.map(String)).size > 1 ? "differs" : ""}>
                <th scope="row">{r.label}</th>
                {r.cells.map((c, i) => <td key={i}>{figure(c, r.kind)}{r.best === i ? " ✓" : ""}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.models.some((m) => m.alternative) && <p className="vz-card-s">★ our proposed alternative · ✓ the strongest where better is clear</p>}
      {outs.some((o) => o.missing.length) && (
        <div className="flex flex-col gap-1">
          {d.models.map((m, i) => outs[i].missing.length ? <p key={m.id} className="vz-card-s"><b>{m.label}</b> — not known yet: {outs[i].missing.join("; ")}.</p> : null)}
        </div>
      )}

      {d.models.length > 1 && <Segmented label="The model's assumptions" kind="choice" value={cur.id} onChange={setAt} options={d.models.map((m) => ({ key: m.id, label: m.label }))} />}
      <section className="vz-insp mpanel flex flex-col gap-2 p-3.5" aria-label={`${cur.label}: its assumptions`}>
        <b className="font-sans text-subhead">{cur.label} — what it stands on</b>
        {ASSUMPTION_KEYS.map((k) => {
          const a = aOf(cur)[k];
          return (
            <div key={k} className="grid grid-cols-1 gap-1.5 min-[460px]:grid-cols-[1fr_96px_1fr] min-[460px]:items-end">
              <span className="text-footnote">{ASSUMPTION_WORD[k].label} <span className={PROVENANCE_TAG[a.p]}>{PROVENANCE_WORD[a.p]}</span></span>
              <input aria-label={`${ASSUMPTION_WORD[k].label} (${ASSUMPTION_WORD[k].unit})`} inputMode="decimal" value={a.v ?? ""} placeholder={ASSUMPTION_WORD[k].unit}
                onChange={(e) => { const t = e.target.value.trim(); const v = t === "" ? null : Number(t); setA(cur, k, { v: v != null && Number.isFinite(v) && v >= 0 ? v : null }); }} />
              <select aria-label={`How far “${ASSUMPTION_WORD[k].label}” is known`} value={a.p} onChange={(e) => setA(cur, k, { p: e.target.value as Provenance })}>
                {PROVENANCES.map((p) => <option key={p} value={p}>{PROVENANCE_WORD[p]}</option>)}
              </select>
            </div>
          );
        })}
        <b className="font-sans mt-2 text-subhead">What the customer&apos;s link may show of it</b>
        <p className="vz-card-s">Nothing until ticked. Costs, labour and margins are internal — tick one only if you mean the partner to see it.</p>
        <div className="grid grid-cols-1 gap-x-3 min-[460px]:grid-cols-2">
          {PROJECTION_KEYS.map((k) => (
            <label key={k} className="flex min-h-11 items-center gap-2 text-footnote">
              <input type="checkbox" checked={discOf(cur).includes(k)} onChange={(e) => setShown((s) => ({ ...s, [cur.id]: e.target.checked ? [...discOf(cur).filter((x) => x !== k), k] : discOf(cur).filter((x) => x !== k) }))} />
              {PROJECTION_WORD[k]}{INTERNAL_PROJECTION.has(k) && <span className="k-tag warn">internal</span>}
            </label>
          ))}
        </div>
      </section>
    </>
  );
}
