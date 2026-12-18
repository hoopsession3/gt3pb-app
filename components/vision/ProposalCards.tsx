"use client";

import { money } from "@/lib/money";
import { FAMILY_WORD } from "@/lib/offerings";
import { MODEL_KIND_WORD, PROJECTION_WORD, toProposal, type ProjectionKey, type PublicProposal } from "@/lib/dealProposal";

// A PROPOSAL, AS THE CUSTOMER SEES IT (0485) — one operating model on a link: what it is, when it's open, the menu, how
// it's prepared, the partnership's terms, and only the figures and rows the owner chose to show. The same component draws
// the deal screen's preview and the Deal Room's slides (components/vision/Present), from the link's own answer — so what
// the owner previews is what the partner reads. Nothing here can show what the answer doesn't carry.
const fig = (k: string, v: number | null | undefined) => (v == null ? "—" : k === "margin_pct" ? `${v}%` : k === "breakeven_weeks" ? `${v} weeks` : k === "breakeven_units_day" ? `${v} a day` : k === "units_week" ? `${v.toLocaleString("en-US")} a week` : money(v));

export function ProposalCard({ p: sent, name, dark = false }: { p: PublicProposal; name?: string; dark?: boolean }) {
  // The link's answer, read field by field (anything malformed is left out, never drawn as sent).
  const p = toProposal(sent);
  if (!p) return null;
  const ink = dark ? "vp-lede" : "vz-card-s";
  return (
    <div className="flex flex-col gap-2" aria-label={`${p.label}: the proposal`}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="font-sans text-title3">{p.label}</b>
        {p.alternative && <span className="k-tag gold">Our proposed alternative</span>}
        {MODEL_KIND_WORD[p.kind] !== p.label && <span className="k-tag">{MODEL_KIND_WORD[p.kind]}</span>}
      </div>
      {name && name !== p.label && <p className={ink}>{name}</p>}
      {p.summary && <p className={ink}>{p.summary}</p>}
      {p.hours.length > 0 && <p className={ink}><b>Open</b> {p.hours.map((h) => `${h.days} ${h.opens}–${h.closes}`).join(" · ")}</p>}
      {p.menu.length > 0 && (
        <div className="flex flex-col gap-1">
          <b className="font-sans text-subhead">The menu</b>
          {p.menu.map((o) => (
            <div key={o.offering_id} className="flex flex-col">
              <span className="text-footnote"><b>{o.name}</b> · {FAMILY_WORD[o.family] ?? ""}</span>
              {o.blurb && <span className={ink}>{o.blurb}</span>}
              <span className={ink}>{o.items.map((i) => ("price_cents" in i && i.price_cents != null ? `${i.name} ${money(i.price_cents)}` : i.name)).join(" · ")}</span>
            </div>
          ))}
        </div>
      )}
      {p.prep.length > 0 && <p className={ink}><b>Prepared</b> {p.prep.map((x) => `${x.label}${x.where ? ` (${x.where})` : ""}`).join(" · ")}</p>}
      {p.terms.length > 0 && (
        <div className="flex flex-col gap-1">
          <b className="font-sans text-subhead">The partnership</b>
          {p.terms.map((t) => <p key={t.id} className={ink}><b>{t.label}</b> — {t.words}</p>)}
        </div>
      )}
      {p.equipment.length > 0 && <p className={ink}><b>Equipment</b> {p.equipment.map((e) => `${e.qty > 1 ? `${e.qty} × ` : ""}${e.label}${e.how === "partner" ? " (yours)" : e.how === "lease" ? " (leased)" : ""}${e.cents != null && e.how !== "partner" ? ` ${money(e.cents)}` : ""}`).join(" · ")}</p>}
      {p.staffing.length > 0 && <p className={ink}><b>Staffing</b> {p.staffing.map((s) => `${s.count} × ${s.role}, ${s.hours_per_week} h a week${s.rate_cents != null ? ` at ${money(s.rate_cents)}/h` : ""}`).join(" · ")}</p>}
      {p.expenses.length > 0 && <p className={ink}><b>Costs</b> {p.expenses.map((e) => `${e.label}${e.cents != null ? ` ${money(e.cents)}${e.per === "once" ? " once" : e.per === "week" ? " a week" : " a month"}` : ""}`).join(" · ")}</p>}
      {Object.keys(p.projection).length > 0 && (
        <div className="vz-kpis grid grid-cols-2 gap-2">
          {(Object.keys(p.projection) as ProjectionKey[]).map((k) => <div key={k} className="vz-kpi"><b>{fig(k, p.projection[k])}</b><span>{PROJECTION_WORD[k]}</span></div>)}
        </div>
      )}
    </div>
  );
}

/** The proposals side by side — only what each one's answer carries; a row nobody shows isn't drawn. */
export function ProposalCompare({ ps: sent }: { ps: PublicProposal[] }) {
  const ps = sent.map(toProposal).filter((p): p is PublicProposal => !!p);
  const keys = (["revenue_week", "revenue_share_week", "startup_cents", "breakeven_weeks", "breakeven_units_day", "units_week", "contribution_week", "margin_pct", "ingredients_week", "labor_week", "recurring_week"] as ProjectionKey[])
    .filter((k) => ps.some((p) => k in p.projection));
  const rows: { label: string; cells: string[] }[] = [
    { label: "What it is", cells: ps.map((p) => `${MODEL_KIND_WORD[p.kind]}${p.alternative ? " — our proposed alternative" : ""}`) },
    { label: "Open", cells: ps.map((p) => p.hours.map((h) => `${h.days} ${h.opens}–${h.closes}`).join("; ") || "—") },
    { label: "On the menu", cells: ps.map((p) => p.menu.map((o) => o.name).join(", ") || "—") },
    { label: "The partnership", cells: ps.map((p) => p.terms.map((t) => `${t.label}: ${t.words}`).join("; ") || "To be agreed") },
    ...keys.map((k) => ({ label: PROJECTION_WORD[k], cells: ps.map((p) => (k in p.projection ? fig(k, p.projection[k]) : "—")) })),
  ];
  return (
    <div className="vz-cmp-wrap" role="region" aria-label="The options, side by side" tabIndex={0}>
      <table className="vz-cmp">
        <thead><tr><th scope="col">Option</th>{ps.map((p) => <th key={p.model_id} scope="col">{p.label}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.label} className={new Set(r.cells).size > 1 ? "differs" : ""}><th scope="row">{r.label}</th>{r.cells.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
