"use client";

import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAppStable } from "@/components/AppProvider";
import { useConfirm } from "@/components/ConfirmSheet";
import Icon from "@/components/Icon";
import { failureWords } from "@/lib/failureWords";
import { moneyPlain } from "@/lib/money";
import { wrote } from "@/lib/wrote";
import { isUuid } from "@/lib/uuid";
import { roomFor } from "@/lib/visionPlans";
import type { Vision } from "@/lib/visionRead";
import type { Deal } from "@/lib/dealRead";
import { DEFAULT_ASSUMPTIONS, type Equipment, type Expense, type Staff } from "@/lib/dealPlanner";
import { KIND_FORMAT, MODEL_KINDS, MODEL_KIND_WORD, rowId, type Hours, type Model, type ModelKind, type Prep, type Term } from "@/lib/dealProposal";
import { PROVENANCES, PROVENANCE_WORD, type Provenance } from "@/lib/dealFacts";
import { FAMILY_WORD } from "@/lib/offerings";

// OPERATING MODELS (0485): the ways GT3 could run this deal — a long-term café, recurring pop-ups, pop-ups first and then
// a café ("our proposed alternative")… Each is a PLAN of the vision's (its "The plan / Traffic / The room / Money", its
// room in The store and its pictures) plus what running it takes: a menu from the offering library, staffing, hours,
// equipment, prep, expenses and commercial terms. Rows carry a "Customer may see" switch: off by default, and what a
// customer's link may show of labour, costs and terms is only what is switched on. Approving a model — what makes it
// eligible for the link — is an owner's act. One primary action: a new model.
const centsField = (c: number | null | undefined) => (c == null ? "" : moneyPlain(c));
const cents = (s: string): number | null => { const t = s.replace(/[$,\s]/g, ""); if (!t) return null; const n = Number(t); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null; };
const num = (s: string, d = 0) => { const n = Number(s); return Number.isFinite(n) && n >= 0 ? n : d; };

export default function DealModels({ d, vision, isOwner, onSaved, onPlan }: { d: Deal; vision: Vision | null; isOwner: boolean; onSaved: () => void; onPlan: () => void }) {
  const { toast } = useAppStable();
  const [adding, setAdding] = useState(false);
  const programs = vision?.programs ?? [];
  const [n, setN] = useState({ label: "", kind: "cafe" as ModelKind, alternative: false, program: "" });
  const [open, setOpen] = useState<string | null>(d.models.length === 1 ? d.models[0].id : null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    const program = n.program || programs[0]?.id;
    if (!supabase || !n.label.trim() || !program) return;
    setBusy(true);
    // The model's plan: a way in under the chosen program, partnership-shaped (a partner's link tells it as a proposal).
    const plan = await supabase.from("vision_plans").insert({
      program_id: program, name: `${d.opp.vendor?.name ?? "Partner"} — ${n.label.trim()}`.slice(0, 120), format: KIND_FORMAT[n.kind], phase: 1,
      status: "exploring", deal: "partnership", shareable: false, sort: 99, updated_at: new Date().toISOString(),
    }).select("id").single();
    if (plan.error || !plan.data) { setBusy(false); toast(failureWords(plan.error, "Couldn't make the model's plan"), "error"); return; }
    const { data, error } = await supabase.from("deal_models").insert({
      opportunity_id: d.opp.id, plan_id: (plan.data as { id: string }).id, label: n.label.trim(), kind: n.kind, alternative: n.alternative,
      assumptions: DEFAULT_ASSUMPTIONS, sort: d.models.length,
    }).select("id").single();
    setBusy(false);
    if (error) { toast(failureWords(error, "Couldn't add the model"), "error"); return; }
    setAdding(false); setN({ label: "", kind: "cafe", alternative: false, program: n.program }); setOpen((data as { id: string }).id);
    toast("Model added — give it a menu, hours and staffing"); onSaved();
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-pri" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>{adding ? "Close" : "+ New model"}</button>
        {d.models.length > 1 && <button type="button" className="btn-ter" onClick={onPlan}>Compare them in the planner</button>}
      </div>
      {adding && (
        <div className="vz-insp mpanel flex flex-col gap-2 p-3.5" aria-label="A new operating model">
          <label className="flex flex-col gap-1 text-footnote">Name<input value={n.label} onChange={(e) => setN({ ...n, label: e.target.value })} maxLength={80} placeholder="Long-term café" /></label>
          <label className="flex flex-col gap-1 text-footnote">Kind
            <select value={n.kind} onChange={(e) => setN({ ...n, kind: e.target.value as ModelKind })}>{MODEL_KINDS.map((k) => <option key={k} value={k}>{MODEL_KIND_WORD[k]}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1 text-footnote">Under the program
            <select value={n.program || programs[0]?.id || ""} onChange={(e) => setN({ ...n, program: e.target.value })}>{programs.map((p) => <option key={p.id} value={p.id}>{p.emoji ? `${p.emoji} ` : ""}{p.title}</option>)}</select>
          </label>
          <label className="flex min-h-11 items-center gap-2 text-footnote"><input type="checkbox" checked={n.alternative} onChange={(e) => setN({ ...n, alternative: e.target.checked })} /> Our proposed alternative</label>
          {!programs.length && <p className="vz-card-s">A model is a plan of the vision&apos;s — add a program on the roadmap first.</p>}
          <button type="button" className="btn-sec btn-sm self-start" onClick={create} disabled={busy || !n.label.trim() || !programs.length}>{busy ? "Adding…" : "Add the model"}</button>
        </div>
      )}
      {d.models.length === 0 && !adding && <p className="vz-card-s">No models yet. Each is one way GT3 could run this — its menu, staffing, hours, equipment and terms — and the planner puts them side by side.</p>}
      {d.models.map((m) => <ModelCard key={m.id} m={m} d={d} vision={vision} isOwner={isOwner} open={open === m.id} onToggle={() => setOpen(open === m.id ? null : m.id)} onSaved={onSaved} />)}
    </>
  );
}

function ModelCard({ m, d, vision, isOwner, open, onToggle, onSaved }: { m: Model; d: Deal; vision: Vision | null; isOwner: boolean; open: boolean; onToggle: () => void; onSaved: () => void }) {
  const plan = vision?.plans.find((p) => p.id === m.plan_id) ?? null;
  const room = plan?.layout_id ? vision?.layouts.find((l) => l.id === plan.layout_id) ?? null : null;
  const menu = d.modelOfferings.filter((x) => x.model_id === m.id);
  const st = m.status === "approved" ? { w: "Approved for the customer", c: "k-tag ok" } : m.status === "declined" ? { w: "Declined", c: "k-tag warn" } : { w: "Draft", c: "k-tag" };
  return (
    <div className="vz-card" aria-label={`${m.label}: ${st.w}`}>
      <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left" onClick={onToggle} aria-expanded={open}>
        <span className="vz-card-t min-w-0">{m.label}</span>
        <span className={`ev-chev${open ? " open" : ""}`} aria-hidden="true">›</span>
      </button>
      <span className="vz-meta">
        <span className={st.c}>{st.w}</span>
        {m.alternative && <span className="k-tag gold">Our proposed alternative</span>}
        <span>{MODEL_KIND_WORD[m.kind]}</span>
        <span>{menu.length} on the menu</span>
        <span>{room ? `Room: ${room.name}` : "No room drawn"}</span>
      </span>
      {m.summary && !open && <span className="vz-card-s">{m.summary}</span>}
      {open && <ModelEditor m={m} d={d} vision={vision} isOwner={isOwner} onSaved={onSaved} />}
    </div>
  );
}

type Draft = Pick<Model, "label" | "public_title" | "summary" | "alternative" | "kind" | "hours" | "staffing" | "equipment" | "prep" | "expenses" | "terms" | "show_prices" | "design_ref">;

function ModelEditor({ m, d, vision, isOwner, onSaved }: { m: Model; d: Deal; vision: Vision | null; isOwner: boolean; onSaved: () => void }) {
  const { toast } = useAppStable();
  const confirm = useConfirm();
  const [f, setF] = useState<Draft>({ label: m.label, public_title: m.public_title, summary: m.summary, alternative: m.alternative, kind: m.kind, hours: m.hours, staffing: m.staffing, equipment: m.equipment, prep: m.prep, expenses: m.expenses, terms: m.terms, show_prices: m.show_prices, design_ref: m.design_ref });
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(f) !== JSON.stringify({ label: m.label, public_title: m.public_title, summary: m.summary, alternative: m.alternative, kind: m.kind, hours: m.hours, staffing: m.staffing, equipment: m.equipment, prep: m.prep, expenses: m.expenses, terms: m.terms, show_prices: m.show_prices, design_ref: m.design_ref });
  const plan = vision?.plans.find((p) => p.id === m.plan_id) ?? null;
  const menu = d.modelOfferings.filter((x) => x.model_id === m.id);
  const up = <K extends keyof Draft>(k: K, v: Draft[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    if (!supabase) return;
    if (f.design_ref && !isUuid(f.design_ref)) { toast("A Design Studio design is named by its id", "error"); return; }
    setBusy(true);
    const { error } = await supabase.from("deal_models").update({ ...f, label: f.label.trim() || m.label, public_title: f.public_title?.trim() || null, summary: f.summary?.trim() || null, design_ref: f.design_ref || null }).eq("id", m.id);
    setBusy(false);
    if (error) { toast(failureWords(error, "Couldn't save the model"), "error"); return; }
    toast(m.status === "approved" ? "Saved — a published link shows the change once you republish" : "Saved"); onSaved();
  };
  const setStatus = async (status: Model["status"]) => {
    if (!supabase) return;
    if (dirty) { toast("Save your changes first", "error"); return; }
    const { error } = await supabase.from("deal_models").update({ status }).eq("id", m.id);
    if (error) { toast(failureWords(error, "Couldn't change it"), "error"); return; }
    // An approved model's plan is one a link may show (the plan's own "Show it on a link").
    if (status === "approved" && plan && !plan.shareable && !wrote(await supabase.from("vision_plans").update({ shareable: true, updated_at: new Date().toISOString() }).eq("id", plan.id), toast, "Approved, but its plan isn't marked to show on a link")) { onSaved(); return; }
    toast(status === "approved" ? "Approved — it can go on the customer's link" : status === "declined" ? "Marked declined" : "Back to draft — it leaves any published link at once"); onSaved();
  };
  const toggleOffering = async (offeringId: string, on: boolean) => {
    if (!supabase) return;
    const { error } = on
      ? await supabase.from("deal_model_offerings").insert({ model_id: m.id, offering_id: offeringId, sort: menu.length })
      : await supabase.from("deal_model_offerings").delete().eq("model_id", m.id).eq("offering_id", offeringId);
    if (error) toast(failureWords(error, "Couldn't change the menu"), "error"); else onSaved();
  };
  const setMix = async (id: string, v: string) => {
    if (!supabase) return;
    const t = v.trim() === "" ? null : Math.min(100, num(v));
    const { error } = await supabase.from("deal_model_offerings").update({ mix_pct: t }).eq("id", id);
    if (error) toast(failureWords(error, "Couldn't save the mix"), "error"); else onSaved();
  };
  const drawRoom = async () => {
    if (!supabase || !plan) return;
    const { data, error } = await supabase.from("store_layouts").insert({ name: `Illustrative — ${f.label}`.slice(0, 80), ...roomFor(plan.sqft) }).select("id").single();
    if (error) { toast(failureWords(error, "Couldn't make the room"), "error"); return; }
    const { error: e2 } = await supabase.from("vision_plans").update({ layout_id: (data as { id: string }).id, updated_at: new Date().toISOString() }).eq("id", plan.id);
    if (e2) toast(failureWords(e2, "Couldn't attach the room"), "error"); else { toast("A room to lay out — open it in The store"); onSaved(); }
  };
  const removeModel = async () => {
    if (!supabase || !(await confirm({ title: `Remove the model “${m.label}”?`, body: "Its plan stays in the vision; its menu, staffing and terms go.", confirmLabel: "Remove", danger: true }))) return;
    const { error } = await supabase.from("deal_models").delete().eq("id", m.id);
    if (error) toast(failureWords(error, "Couldn't remove"), "error"); else onSaved();
  };

  return (
    <div className="flex flex-col gap-3 pt-1">
      <label className="flex flex-col gap-1 text-footnote">Name (internal)<input value={f.label} onChange={(e) => up("label", e.target.value)} maxLength={80} /></label>
      <label className="flex flex-col gap-1 text-footnote">The name the customer sees<input value={f.public_title ?? ""} onChange={(e) => up("public_title", e.target.value)} maxLength={80} placeholder="Option 1 — A GT3 café in your space" /></label>
      <label className="flex flex-col gap-1 text-footnote">In the customer&apos;s words<textarea value={f.summary ?? ""} onChange={(e) => up("summary", e.target.value)} maxLength={1200} rows={3} placeholder="What GT3 would run, where, and when." /></label>
      <div className="flex flex-wrap gap-3">
        <label className="flex min-h-11 items-center gap-2 text-footnote"><input type="checkbox" checked={f.alternative} onChange={(e) => up("alternative", e.target.checked)} /> Our proposed alternative</label>
        <label className="flex min-h-11 items-center gap-2 text-footnote"><input type="checkbox" checked={f.show_prices} onChange={(e) => up("show_prices", e.target.checked)} /> Show the menu&apos;s prices to the customer</label>
      </div>

      <section className="flex flex-col gap-1.5" aria-label="Menu">
        <div className="vz-col-h"><b>Menu</b><span>from the offering library · mix %</span></div>
        {d.offerings.filter((o) => o.status !== "retired").length === 0 && <p className="vz-card-s">The offering library is empty — add offerings first.</p>}
        {d.offerings.filter((o) => o.status !== "retired").map((o) => {
          const on = menu.find((x) => x.offering_id === o.id);
          return (
            <div key={o.id} className="flex min-h-11 items-center gap-2 text-footnote">
              <label className="flex min-h-11 min-w-0 grow items-center gap-2"><input type="checkbox" checked={!!on} onChange={(e) => void toggleOffering(o.id, e.target.checked)} /> <span className="min-w-0">{o.name} <i className="text-cream-dim">· {FAMILY_WORD[o.family]}</i></span></label>
              {on && <input aria-label={`${o.name}: share of units sold, %`} inputMode="decimal" defaultValue={on.mix_pct ?? ""} placeholder="mix %" className="w-24" onBlur={(e) => void setMix(on.id, e.target.value)} />}
            </div>
          );
        })}
      </section>

      <Rows<Hours> title="Hours" hint="when it's open" rows={f.hours} onChange={(v) => up("hours", v)} make={() => ({ id: rowId(), days: "Mon–Fri", opens: "07:00", closes: "13:00" })}
        cells={(r, set) => [
          <input key="d" aria-label="Days" value={r.days} onChange={(e) => set({ days: e.target.value })} maxLength={40} />,
          <input key="o" aria-label="Opens" type="time" value={r.opens} onChange={(e) => set({ opens: e.target.value })} />,
          <input key="c" aria-label="Closes" type="time" value={r.closes} onChange={(e) => set({ closes: e.target.value })} />,
        ]} />
      <Rows<Staff> title="Staffing" hint="labour stays internal unless shown" disclose rows={f.staffing} onChange={(v) => up("staffing", v)} make={() => ({ id: rowId(), role: "Barista", count: 1, hours_per_week: 20, rate_cents: null, disclose: false })}
        cells={(r, set) => [
          <input key="r" aria-label="Role" value={r.role} onChange={(e) => set({ role: e.target.value })} maxLength={60} />,
          <input key="n" aria-label="People" inputMode="numeric" value={String(r.count)} onChange={(e) => set({ count: num(e.target.value, 1) })} />,
          <input key="h" aria-label="Hours a week each" inputMode="decimal" value={String(r.hours_per_week)} onChange={(e) => set({ hours_per_week: num(e.target.value) })} />,
          <input key="c" aria-label="Hourly cost, $" inputMode="decimal" defaultValue={centsField(r.rate_cents)} placeholder="$/h" onBlur={(e) => set({ rate_cents: cents(e.target.value) })} />,
        ]} />
      <Rows<Equipment> title="Equipment" hint="bought, leased, or the partner's" disclose rows={f.equipment} onChange={(v) => up("equipment", v)} make={() => ({ id: rowId(), label: "", qty: 1, cents: null, how: "buy", disclose: false })}
        cells={(r, set) => [
          <input key="l" aria-label="Equipment" value={r.label} onChange={(e) => set({ label: e.target.value })} maxLength={80} placeholder="Nitro tap" />,
          <input key="q" aria-label="How many" inputMode="numeric" value={String(r.qty)} onChange={(e) => set({ qty: num(e.target.value, 1) })} />,
          <select key="w" aria-label="Bought, leased or the partner's" value={r.how} onChange={(e) => set({ how: e.target.value as Equipment["how"] })}><option value="buy">Buy</option><option value="lease">Lease ($/mo)</option><option value="partner">Partner&apos;s</option></select>,
          <input key="c" aria-label="Cost, $" inputMode="decimal" defaultValue={centsField(r.cents)} placeholder={r.how === "lease" ? "$/mo" : "$ each"} onBlur={(e) => set({ cents: cents(e.target.value) })} />,
        ]} />
      <Rows<Prep> title="Prep" hint="what's made where" disclose rows={f.prep} onChange={(v) => up("prep", v)} make={() => ({ id: rowId(), label: "", where: "Commissary", disclose: false })}
        cells={(r, set) => [
          <input key="l" aria-label="Prep step" value={r.label} onChange={(e) => set({ label: e.target.value })} maxLength={120} placeholder="Cold brew made the night before" />,
          <input key="w" aria-label="Where" value={r.where ?? ""} onChange={(e) => set({ where: e.target.value || null })} maxLength={60} />,
        ]} />
      <Rows<Expense> title="Expenses" hint="one-time, weekly or monthly — internal unless shown" disclose rows={f.expenses} onChange={(v) => up("expenses", v)} make={() => ({ id: rowId(), label: "", cents: null, per: "month", disclose: false })}
        cells={(r, set) => [
          <input key="l" aria-label="Expense" value={r.label} onChange={(e) => set({ label: e.target.value })} maxLength={80} placeholder="Health permit" />,
          <select key="p" aria-label="How often" value={r.per} onChange={(e) => set({ per: e.target.value as Expense["per"] })}><option value="once">Once</option><option value="week">A week</option><option value="month">A month</option></select>,
          <input key="c" aria-label="Amount, $" inputMode="decimal" defaultValue={centsField(r.cents)} placeholder="$" onBlur={(e) => set({ cents: cents(e.target.value) })} />,
        ]} />
      <Rows<Term> title="Commercial terms" hint="the partnership's structure" disclose rows={f.terms} onChange={(v) => up("terms", v)} make={() => ({ id: rowId(), label: "", words: "", disclose: false, p: "proposed" as Provenance })}
        cells={(r, set) => [
          <input key="l" aria-label="Term" value={r.label} onChange={(e) => set({ label: e.target.value })} maxLength={80} placeholder="Revenue share" />,
          <textarea key="w" aria-label="In words" value={r.words} onChange={(e) => set({ words: e.target.value })} maxLength={300} rows={2} placeholder="12% of net sales to the partner, monthly" />,
          <select key="p" aria-label="How far it's agreed" value={r.p ?? "proposed"} onChange={(e) => set({ p: e.target.value as Provenance })}>{PROVENANCES.map((p) => <option key={p} value={p}>{PROVENANCE_WORD[p]}</option>)}</select>,
        ]} />

      <section className="flex flex-col gap-1.5" aria-label="Facility concept">
        <div className="vz-col-h"><b>Facility concept</b><span>its plan&apos;s room and pictures</span></div>
        <div className="flex flex-wrap gap-2">
          {plan && <Link className="btn-sec btn-sm" href={`/vision?tab=plans&plan=${plan.id}`}>Its plan</Link>}
          {plan?.layout_id ? <Link className="btn-sec btn-sm" href={`/vision?tab=store&room=${plan.layout_id}`}>Lay out its room</Link> : plan && <button type="button" className="btn-sec btn-sm" onClick={drawRoom}>Draw its room</button>}
        </div>
        <label className="flex flex-col gap-1 text-footnote">A Design Studio design (its id, optional)<input value={f.design_ref ?? ""} onChange={(e) => up("design_ref", e.target.value.trim() || null)} placeholder="Paste the design's id" spellCheck={false} /></label>
      </section>

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-pri" onClick={save} disabled={busy || !dirty}>{busy ? "Saving…" : dirty ? "Save the model" : "Saved"}</button>
        {isOwner && m.status !== "approved" && <button type="button" className="btn-sec" onClick={() => void setStatus("approved")} disabled={dirty || !m.public_title?.trim()}>Approve for the customer</button>}
        {m.status === "approved" && <button type="button" className="btn-sec" onClick={() => void setStatus("draft")}>Withdraw approval</button>}
        {m.status === "draft" && <button type="button" className="btn-ter" onClick={() => void setStatus("declined")}>Declined</button>}
        <button type="button" className="btn-del" onClick={removeModel}>Remove</button>
      </div>
      {!isOwner && m.status !== "approved" && <p className="vz-card-s">An owner approves a model for the customer&apos;s link.</p>}
      {isOwner && m.status !== "approved" && !m.public_title?.trim() && <p className="vz-card-s">Give it the name the customer sees, and save, to approve it.</p>}
    </div>
  );
}

/** A model's list of rows — add, edit, remove; with a "Customer may see" switch where the list can hold internal figures. */
function Rows<R extends { id: string; disclose?: boolean }>({ title, hint, rows, onChange, make, cells, disclose = false }: {
  title: string; hint: string; rows: R[]; onChange: (rows: R[]) => void; make: () => R; cells: (r: R, set: (p: Partial<R>) => void) => React.ReactNode[]; disclose?: boolean;
}) {
  const set = (id: string) => (p: Partial<R>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...p } : r)));
  return (
    <section className="flex flex-col gap-1.5" aria-label={title}>
      <div className="vz-col-h"><b>{title}</b><span>{hint}</span></div>
      {rows.map((r) => (
        <div key={r.id} className="flex flex-col gap-1.5 border-b border-line pb-2">
          <div className="grid grid-cols-1 gap-1.5 min-[560px]:grid-flow-col min-[560px]:auto-cols-fr">{cells(r, set(r.id))}</div>
          <div className="flex items-center justify-between gap-2">
            {disclose ? <label className="flex min-h-11 items-center gap-2 text-footnote"><input type="checkbox" checked={r.disclose === true} onChange={(e) => set(r.id)({ disclose: e.target.checked } as Partial<R>)} /> Customer may see this</label> : <span />}
            <button type="button" className="k-icon-btn" onClick={() => onChange(rows.filter((x) => x.id !== r.id))} aria-label={`Remove this ${title.toLowerCase()} row`}><Icon name="close" /></button>
          </div>
        </div>
      ))}
      <button type="button" className="btn-ter self-start" onClick={() => onChange([...rows, make()])}>+ {title === "Hours" ? "Hours" : `A ${title.toLowerCase().replace(/s$/, "").replace("commercial term", "term")}`}</button>
    </section>
  );
}
