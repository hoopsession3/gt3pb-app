"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useRealtimeTable } from "@/lib/realtime";
import { useAppStable } from "./AppProvider";
import { useAuth } from "./AuthProvider";
import { raiseAlertClient } from "@/lib/clientAlerts";
import { resolveVendor, type ResolveDecision, type VendorMatch } from "@/lib/vendorLink";
import VendorResolve from "./VendorResolve";
import { StrategyThread } from "./StrategyCollab";
import ProposalDesk from "./ProposalDesk";
import CountUp from "./CountUp";
import { useAsyncData } from "@/lib/useAsyncData";
import AsyncSection from "./AsyncSection";
import Icon from "@/components/Icon";
import PromptSheet from "./PromptSheet";
import { bandFor, fmtBand, paybackPct, paybackWeeks, FALLBACK_MARGIN_PCT } from "@/lib/uplift";
import { money } from "@/lib/money";
import { useCrew, crewLabel } from "./useCrew";
import PersonPick from "./PersonPick";
import { localToday } from "@/lib/dates";
import { useConfirm } from "@/components/ConfirmSheet";
import { scrollMotion } from "@/lib/motion";
import { wrote } from "@/lib/wrote";
import { useMinute } from "@/lib/useMinute";
import { failureWords, plainFailure } from "@/lib/failureWords";
import Link from "next/link";
import { btn } from "./Button";
import { STAGES as DEAL_STAGES, STAGE_COLOR as DEAL_STAGE_COLOR, PURSUIT as DEAL_PURSUIT, OPERATING, stageOf, stageLabel, type Stage as DealStage } from "@/lib/dealStages";

// PIPELINE — the sales funnel (0165). Vendor (the account) × deal (from the owner's catalog,
// gated per vendor type) × rep × stage. The owner articulates what's on the table in the Deal
// catalog; reps can only attach an ACTIVE deal that matches the account's type. Collaboration
// rides the existing engines: per-opportunity threads, rep-assignment pings via the alerts spine.

export const VENDOR_TYPES = ["gym", "corporate", "cafe", "venue", "school", "market", "other"] as const;
// THE STAGES (0485, lib/dealStages): the Playbook's enum (0265) widened to the deal's own steps — lead → initial
// engagement → discovery → solution development → proposal submitted → negotiation → agreement → operational launch —
// then live/expand, the operating book, and lost as the terminal. A row still on a retired word (warm, sampled, pilot)
// reads where 0485 moved it (stageOf), so the board is right on either side of the migration.
const STAGES = DEAL_STAGES;
type Stage = DealStage;
// Stage color tokens: each stage owns a hue, worn as the rail chip's dot, the stage header's dot, and every card's left
// rail — the same left-rail grammar the company calendar's chips use, so "colored left edge = category" reads app-wide.
const STAGE_COLOR = DEAL_STAGE_COLOR;
// Working funnel vs operating book: pursuit stages feed the pipeline value; live/expand ARE the business (their number
// is MRR, not pipeline value).
const PURSUIT: readonly Stage[] = DEAL_PURSUIT;

type Deal = { id: string; title: string; blurb: string | null; vendor_type: string; price_label: string | null; active: boolean; sort: number; model: string; rate_pct: number | null; monthly_cents: number | null; line: string };

// LINES OF BUSINESS — every deal declares what kind of engagement it is (0168). The board
// filters by line, and a won deal's line is the handoff signal (event → book it, truck_stop →
// add the stop, wholesale → recurring delivery).
export const DEAL_LINES = [
  { key: "truck_stop", label: "Truck stop" },
  { key: "private_event", label: "Private event" },
  { key: "wholesale", label: "Wholesale" },
  { key: "retail", label: "Retail placement" },
  { key: "standing", label: "Standing service" },
  { key: "other", label: "Other" },
] as const;
const lineLabel = (key: string | null | undefined) => DEAL_LINES.find((l) => l.key === key)?.label ?? null;

// The owner's margin rules. When product economics (Money › Product economics, admin-only RLS)
// are readable, the floor computes against REAL unit margins: what does this deal leave per
// dollar after COGS. When they aren't (rep session, or no costed products), the flat give rule
// stands in: never hand more than 20% of revenue to the account.
const MARGIN_FLOOR_GIVE = 20;         // fallback: give ≤ 20% of revenue
const RESIDUAL_MARGIN_FLOOR = 50;     // with COGS: the deal must leave ≥ 50% gross margin
type Econ = { marginPct: number; costed: number } | null;
// Residual gross margin (as % of realized revenue) after the deal's give.
// rev_share r%: we keep (1 - r) of revenue, full cost stays ours → m' = (m - r) / 1
// discount r%: price drops to P(1-r), cost unchanged → m' = 1 - (1 - m)/(1 - r/100)
const residualMargin = (d: Deal, econ: Econ): number | null => {
  if (!econ || d.rate_pct == null) return null;
  const m = econ.marginPct, r = d.rate_pct;
  if (d.model === "rev_share") return Math.round(m - r);
  if (d.model === "discount") return r >= 100 ? -100 : Math.round(100 * (1 - (1 - m / 100) / (1 - r / 100)));
  return null;
};
const DEAL_MODELS = [
  { key: "rev_share", label: "Revenue share", hint: "they take a % of sales" },
  { key: "discount", label: "Discount", hint: "% off list for the account" },
  { key: "monthly", label: "Monthly", hint: "they pay a flat monthly" },
  { key: "flat", label: "Flat", hint: "one-time amount" },
  { key: "custom", label: "Custom", hint: "free-text terms" },
] as const;
const dealTerms = (d: Deal): string => {
  if (d.model === "rev_share" && d.rate_pct != null) return `${d.rate_pct}% to them · we keep ${100 - d.rate_pct}%`;
  if (d.model === "discount" && d.rate_pct != null) return `${d.rate_pct}% off list`;
  if ((d.model === "monthly" || d.model === "flat") && d.monthly_cents != null) return `$${(d.monthly_cents / 100).toLocaleString()}${d.model === "monthly" ? "/mo" : " flat"}`;
  return d.price_label ?? "";
};
const dealGive = (d: Deal): number | null => (d.model === "rev_share" || d.model === "discount") ? d.rate_pct : null;
const belowFloor = (d: Deal, econ: Econ): boolean => {
  const res = residualMargin(d, econ);
  if (res != null) return res < RESIDUAL_MARGIN_FLOOR;           // real-COGS rule
  const g = dealGive(d); return g != null && g > MARGIN_FLOOR_GIVE; // fallback flat rule
};
type Vendor = { id: string; name: string; vendor_type: string | null; archived_at?: string | null };
type Opp = {
  id: string; vendor_id: string; deal_id: string | null; rep_id: string | null; stage: Stage;
  source?: string | null;
  value_cents: number | null; next_step: string | null; next_step_at: string | null;
  mrr_cents?: number | null; priority?: string | null; category?: string | null;   // 0265 — the Playbook's Account fields
  business_account_id?: string | null;   // 0268 — the revenue wire: a LIVE account's real B2B orders answer its payback
  lost_reason: string | null; created_at: string;
  vendors: { name: string; vendor_type: string | null } | null;
  deals: { title: string; line?: string | null } | null;
};
// ACTIVITY (0268 · Playbook p.14) — one activation touch with a COST. Deliveries are deliberately
// not a type here: they're already orders; re-logging them would double-count revenue.
type Activity = {
  id: string; opportunity_id: string; type: string; on_date: string;
  bottles: number | null; pulled: number | null; stock_after: number | null;
  sampled: number | null; buyers: number | null; revenue_cents: number | null; cost_cents: number | null; note: string | null;
};
type BizAcct = { id: string; company: string };
type Board = { opps: Opp[]; deals: Deal[]; vendors: Vendor[]; acts: Activity[]; bizAccts: BizAcct[] };


// Live ROI what-if — sits inside the New Deal form so you can feel a % before you commit it. Drag the
// cut and an editable monthly volume and it shows the real dollar split + what it leaves you in margin
// against the floor. Pure/derived — reads the same residualMargin + belowFloor rules the saved deal
// will be judged by, so "what 10% looks like" here is exactly what it'll be once it's on the table.
function DealRoi({ model, rate, econ, vol, setVol }: { model: string; rate: number; econ: Econ; vol: number; setVol: (s: string) => void }) {
  const share = model === "rev_share";
  const theirs = Math.round(vol * rate / 100);
  const ours = Math.max(0, vol - theirs);
  const keepPct = Math.max(0, Math.min(100, 100 - rate));
  const residual = residualMargin({ model, rate_pct: rate } as Deal, econ);
  const below = rate > 0 && belowFloor({ model, rate_pct: rate } as Deal, econ);
  return (
    <div className={`roi${below ? " below" : ""}`}>
      <div className="roi-h">
        <span>What {rate || 0}% looks like</span>
        <label className="roi-vol">on&nbsp;$<input inputMode="decimal" value={String(vol)} onChange={(e) => setVol(e.target.value)} aria-label="Estimated monthly volume" />/mo</label>
      </div>
      <div className="roi-bar" role="img" aria-label={`You keep ${keepPct}%, ${share ? "they take" : "they save"} ${rate}%`}>
        <span className="roi-you" style={{ width: `${keepPct}%` }} />
        <span className="roi-them" style={{ width: `${Math.max(0, Math.min(100, rate))}%` }} />
      </div>
      <div className="roi-split">
        <span><b>${ours.toLocaleString()}</b> you keep</span>
        <span><b>${theirs.toLocaleString()}</b> {share ? "to them" : "they save"}</span>
      </div>
      <div className={`roi-margin ${below ? "bad" : "ok"}`}>
        {residual != null
          ? `Leaves ${residual}% gross margin — ${below ? `under the ${RESIDUAL_MARGIN_FLOOR}% floor` : "clears the floor"}`
          : below ? `Give is ${rate}% — over the ${MARGIN_FLOOR_GIVE}% cap` : `Give is ${rate}% of revenue — within the ${MARGIN_FLOOR_GIVE}% cap`}
      </div>
    </div>
  );
}

// ACTIVITY DESK (0268 · Playbook §05) — the uplift ledger, on the card it belongs to. Every
// activation touch is one row with a cost, so "cost to uplift this account" is a live number.
// Adds write into the SAME chronological thread as stage moves (onLog) — one pursuit record.
const ACT_TYPES = [
  { key: "popup", label: "Pop-up" },
  { key: "sampler", label: "Sampler drop" },
  { key: "event", label: "Event" },
  { key: "restock", label: "Restock" },
  { key: "other", label: "Other" },
] as const;
const actBlank = () => ({ type: "popup", on_date: localToday(), sampled: "", buyers: "", bottles: "", pulled: "", stock_after: "", revenue: "", cost: "", note: "" });
function ActivityDesk({ o, rows, bizAccts, marginPct, onLog, onChanged, onWire }: {
  o: Opp; rows: Activity[]; bizAccts: BizAcct[]; marginPct: number;
  onLog: (line: string) => void; onChanged: () => void; onWire: (id: string | null) => void;
}) {
  const confirm = useConfirm();
  const { toast } = useAppStable();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [f, setF] = useState(actBlank());
  const spend = rows.reduce((s, r) => s + (r.cost_cents ?? 0), 0);
  const rev = rows.reduce((s, r) => s + (r.revenue_cents ?? 0), 0);
  const band = bandFor(o.category);
  const pb = paybackPct(rev, spend, marginPct);
  const live = OPERATING.includes(o.stage);
  const wks = live && (o.mrr_cents ?? 0) > 0 && spend > 0 ? paybackWeeks(spend, rev * (marginPct / 100), o.mrr_cents as number, marginPct) : null;
  const num = (s: string) => (s.trim() === "" ? null : Math.max(0, Math.round(Number(s))));
  const cents = (s: string) => (s.trim() === "" ? null : Math.max(0, Math.round(Number(s) * 100)));
  const startEdit = (r: Activity) => {
    setEditing(r.id); setOpen(true);
    setF({ type: r.type, on_date: r.on_date, sampled: r.sampled != null ? String(r.sampled) : "", buyers: r.buyers != null ? String(r.buyers) : "", bottles: r.bottles != null ? String(r.bottles) : "", pulled: r.pulled != null ? String(r.pulled) : "", stock_after: r.stock_after != null ? String(r.stock_after) : "", revenue: r.revenue_cents != null ? String(r.revenue_cents / 100) : "", cost: r.cost_cents != null ? String(r.cost_cents / 100) : "", note: r.note ?? "" });
  };
  const save = async () => {
    if (!supabase) return;
    const row = { opportunity_id: o.id, type: f.type, on_date: f.on_date, sampled: num(f.sampled), buyers: num(f.buyers), bottles: num(f.bottles), pulled: num(f.pulled), stock_after: num(f.stock_after), revenue_cents: cents(f.revenue), cost_cents: cents(f.cost), note: f.note.trim() || null };
    const { error } = editing
      ? await supabase.from("account_activities").update({ ...row, updated_at: new Date().toISOString() }).eq("id", editing)
      : await supabase.from("account_activities").insert({ ...row, created_by: user?.id ?? null });
    if (error) { toast(failureWords(error, "Couldn't save"), "error"); return; }
    if (!editing) {
      const bits = [ACT_TYPES.find((t) => t.key === f.type)?.label ?? f.type];
      if (row.sampled) bits.push(`${row.sampled} sampled${row.buyers != null ? ` → ${row.buyers} bought` : ""}`);
      if (row.bottles) bits.push(`+${row.bottles} stocked`);
      if (row.pulled) bits.push(`${row.pulled} pulled`);
      if (row.revenue_cents) bits.push(`$${Math.round(row.revenue_cents / 100)} rev`);
      if (row.cost_cents) bits.push(`$${Math.round(row.cost_cents / 100)} cost`);
      onLog(`⚡ ${bits.join(" · ")}`);
    }
    setEditing(null); setF(actBlank()); setOpen(false);
    toast(editing ? "Activity updated" : "Logged — the uplift math has it"); onChanged();
  };
  const del = async (r: Activity) => {
    if (!supabase) return;
    if (!(await confirm({ title: "Remove this activity?", body: "The uplift math forgets it.", confirmLabel: "Remove", danger: true }))) return;
    const { error } = await supabase.from("account_activities").delete().eq("id", r.id);
    if (error) toast(failureWords(error, "Couldn't remove"), "error");
    else { toast("Removed"); onChanged(); }
  };
  const actLine = (r: Activity) => {
    const bits: string[] = [];
    if (r.sampled) bits.push(`${r.sampled}→${r.buyers ?? 0}`);
    if (r.bottles != null || r.pulled != null || r.stock_after != null) bits.push(`+${r.bottles ?? 0}/−${r.pulled ?? 0}${r.stock_after != null ? `/=${r.stock_after}` : ""}`);
    if (r.revenue_cents) bits.push(`$${Math.round(r.revenue_cents / 100)}`);
    if (r.cost_cents) bits.push(`cost $${Math.round(r.cost_cents / 100)}`);
    return bits.join(" · ");
  };
  return (
    <div className="act-desk">
      <div className="act-sum">
        <span className="act-sum-l"><b>Uplift</b> {spend > 0 ? `$${(spend / 100).toLocaleString()} spent` : "no spend logged yet"}{band ? ` · band ${fmtBand(band)} ${band.label}` : ""}{pb != null ? ` · GP back ≈${pb}%` : ""}{wks != null ? (wks === 0 ? " · paid back ✓" : ` · ≈${wks} wk to payback at MRR`) : ""}</span>
        <button type="button" className="btn-sec btn-sm shrink-0" onClick={() => { setEditing(null); setF(actBlank()); setOpen((v) => !v); }} aria-expanded={open}>{open ? "Close" : "⚡ Log activity"}</button>
      </div>
      {live && bizAccts.length > 0 && (
        <label className="act-wire">Revenue wire <i>— this account&apos;s office orders count toward payback</i>
          <select value={o.business_account_id ?? ""} onChange={(e) => onWire(e.target.value || null)}>
            <option value="">Not linked</option>
            {bizAccts.map((b) => <option key={b.id} value={b.id}>{b.company}</option>)}
          </select>
        </label>
      )}
      {rows.length > 0 && (
        <div className="act-list">
          {rows.slice(0, 8).map((r) => (
            <div key={r.id} className="act-row">
              <button type="button" className="act-row-t" onClick={() => startEdit(r)}>
                {new Date(`${r.on_date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · {ACT_TYPES.find((t) => t.key === r.type)?.label ?? r.type}{actLine(r) ? ` · ${actLine(r)}` : ""}{r.note ? <i> — {r.note}</i> : null}
              </button>
              <button type="button" className="pipe-del" onClick={() => del(r)} aria-label="Remove activity"><Icon name="close" /></button>
            </div>
          ))}
        </div>
      )}
      {open && (
        <div className="act-form">
          <div className="pipe-grid">
            <label>Type
              <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
                {ACT_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </label>
            <label>Date<input type="date" value={f.on_date} onChange={(e) => setF({ ...f, on_date: e.target.value })} /></label>
            <label>Sampled<input inputMode="numeric" value={f.sampled} onChange={(e) => setF({ ...f, sampled: e.target.value })} placeholder="pours" /></label>
            <label>Bought<input inputMode="numeric" value={f.buyers} onChange={(e) => setF({ ...f, buyers: e.target.value })} placeholder="converted" /></label>
            <label>Bottles added<input inputMode="numeric" value={f.bottles} onChange={(e) => setF({ ...f, bottles: e.target.value })} placeholder="restock" /></label>
            <label>Pulled<input inputMode="numeric" value={f.pulled} onChange={(e) => setF({ ...f, pulled: e.target.value })} placeholder="expired" /></label>
            <label>Shelf after<input inputMode="numeric" value={f.stock_after} onChange={(e) => setF({ ...f, stock_after: e.target.value })} placeholder="count on leave" /></label>
            <label>Revenue $<input inputMode="decimal" value={f.revenue} onChange={(e) => setF({ ...f, revenue: e.target.value })} placeholder="0" /></label>
            <label>Cost $<input inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} placeholder="uplift spend" /></label>
            <label>Note<input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={240} placeholder="what happened" /></label>
          </div>
          {f.type === "restock" && <div className="act-hint">Restock rows power sell-through &amp; spoilage — count the shelf when you leave.</div>}
          <div className="st-log-btns">
            <button type="button" className="btn-sec btn-sm shrink-0" onClick={save}>{editing ? "Save changes" : "Log it"}</button>
            <button type="button" className="st-discuss" onClick={() => { setEditing(null); setF(actBlank()); setOpen(false); }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function PipelinePanel({ isAdmin }: { isAdmin: boolean }) {
  const confirm = useConfirm();
  const clock = useMinute();   // read as the panel renders (R16: the purity rule)
  const { toast } = useAppStable();
  const { user } = useAuth();
  const [openId, setOpenId] = useState<string | null>(null);   // expanded opportunity
  // Kept with the opportunity they are for (R17): none open — or another one's notes — is no notes, said while
  // rendering; the read sets its answer when it comes, and an answer for one since closed is dropped.
  type OppNote = { id: string; title: string; met_on: string; visibility?: string };
  const [notesFor, setNotesFor] = useState<{ id: string; notes: OppNote[] } | null>(null);
  const oppNotes = openId && notesFor?.id === openId ? notesFor.notes : [];
  useEffect(() => {
    if (!openId || !supabase) return;
    let live = true;
    supabase.from("meeting_notes").select("id, title, met_on, visibility").eq("opportunity_id", openId)
      .order("met_on", { ascending: false }).limit(8)
      .then(({ data }) => { if (live) setNotesFor({ id: openId, notes: (data as OppNote[]) ?? [] }); });
    return () => { live = false; };
  }, [openId]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [resolve, setResolve] = useState<{ name: string; candidates: VendorMatch[] } | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [econ, setEcon] = useState<Econ>(null);
  const [lineFilter, setLineFilter] = useState<string>("all");
  // Reps open on THEIR accounts (managers see the whole board) — "work your accounts" needs a view,
  // not a scan of everyone's cards.
  const [mineOnly, setMineOnly] = useState(!isAdmin);
  // The rep starts as whoever is adding it (2026-10-04, the form audit). It started Unassigned, and a
  // rep's board opens on "My accounts" — so the opportunity they had just added vanished from it.
  const blankOpp = () => ({ vendorId: "", newVendor: "", newType: "gym", dealId: "", repId: user?.id ?? "", value: "", nextStep: "" });
  const [no, setNo] = useState(blankOpp);
  const [nd, setNd] = useState({ title: "", vendor_type: "gym", price_label: "", blurb: "", model: "rev_share", rate: "", amount: "", line: "wholesale" });
  const [roiVol, setRoiVol] = useState("1000");   // the "play with it" monthly-volume assumption for the live ROI card
  const [editId, setEditId] = useState<string | null>(null);    // deal being edited in the catalog
  const [ed, setEd] = useState({ title: "", vendor_type: "gym", price_label: "", blurb: "", model: "rev_share", rate: "", amount: "", line: "wholesale" });

  const loader = useCallback(async (): Promise<Board> => {
    if (!supabase) return { opps: [], deals: [], vendors: [], acts: [], bizAccts: [] };
    const [o, d, v, a, ba] = await Promise.all([
      // account_activities below was already capped at 600 and these were not — the finding is not
      // the row count today (15 opportunities, 18 vendors), it is that the discipline existed in
      // this very Promise.all and was applied unevenly. There is no virtualisation anywhere in the
      // app, so every row fetched is a row rendered.
      supabase.from("opportunities").select("id, vendor_id, deal_id, rep_id, stage, source, value_cents, next_step, next_step_at, mrr_cents, priority, category, business_account_id, lost_reason, created_at, vendors(name, vendor_type), deals(title, line)").order("created_at", { ascending: false }).limit(1000),
      supabase.from("deals").select("id, title, blurb, vendor_type, price_label, active, sort, model, rate_pct, monthly_cents, line").order("sort").order("created_at").limit(500),
      supabase.from("vendors").select("id, name, vendor_type, archived_at").is("archived_at", null).order("name").limit(1000),
      // The rep list is NOT here any more — it is useCrew, the one crew fetch. It was a HARD read
      // in this Promise.all (st.error threw), so a failed profiles read took down the whole pipeline
      // board — opportunities, deals, vendors and the uplift rail — to protect two rep dropdowns.
      // The soft reads immediately below already show what this file believes: a secondary list is
      // not worth the board.
      // SOFT reads (0268): during a deploy→migration gap these don't exist yet — the BOARD must not
      // die for the uplift rail's sake. They render empty until the migration lands.
      supabase.from("account_activities").select("id, opportunity_id, type, on_date, bottles, pulled, stock_after, sampled, buyers, revenue_cents, cost_cents, note").order("on_date", { ascending: false }).limit(600),
      supabase.from("business_accounts").select("id, company").order("company"),
    ]);
    if (o.error) throw new Error(o.error.message);
    if (d.error) throw new Error(d.error.message);
    if (v.error) throw new Error(v.error.message);
    return {
      opps: ((o.data as unknown as Opp[]) ?? []).map((x) => ({ ...x, stage: stageOf(x.stage) })),
      deals: (d.data as Deal[]) ?? [],
      vendors: (v.data as Vendor[]) ?? [],
      acts: a.error ? [] : ((a.data as Activity[]) ?? []),
      bizAccts: ba.error ? [] : ((ba.data as BizAcct[]) ?? []),
    };
  }, []);
  const board = useAsyncData(loader, []);
  const { reload } = board;
  const opps = board.data?.opps ?? [];
  const deals = board.data?.deals ?? [];
  const vendors = board.data?.vendors ?? [];
  const staff = useCrew();
  useEffect(() => {
    if (!supabase) return;
    supabase.from("product_economics_live").select("price_cents, unit_cost_cents, active").then(({ data }) => {
      const rows = ((data ?? []) as { price_cents: number; unit_cost_cents: number | null; active: boolean }[])
        .filter((r) => r.active && r.price_cents > 0 && r.unit_cost_cents != null);
      if (!rows.length) return; // admin-only table or nothing costed → the flat give rule stands in
      const marginPct = Math.round(100 * rows.reduce((s, r) => s + (r.price_cents - (r.unit_cost_cents as number)) / r.price_cents, 0) / rows.length);
      setEcon({ marginPct, costed: rows.length });
    });
  }, []);
  useRealtimeTable(["opportunities", "deals", "vendors", "account_activities"], reload);

  const firstName = (uid: string | null) => (staff.find((s) => s.id === uid)?.display_name || "").trim().split(/\s+/)[0] || null;
  // Milestones write into the opportunity's thread (comments + strategy_key — dated, attributed),
  // so a rep's notes and the stage history read as ONE chronological pursuit record.
  const logActivity = (oppId: string, body: string) => {
    if (!supabase || !user) return;
    // The milestone on the record — or said not to be (R12b, F4: the insert's answer was dropped).
    void supabase.from("comments").insert({ strategy_key: `opp:${oppId}`, body, author_id: user.id }).then((r) => { wrote(r, toast, "Couldn't write the milestone to the pursuit's record"); loadActivity(); });
  };
  const [activity, setActivity] = useState<Record<string, { n: number; lastAt: string; lastBy: string | null }>>({});
  const loadActivity = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.from("comments").select("strategy_key, created_at, author_id")
      .like("strategy_key", "opp:%").order("created_at", { ascending: false }).limit(400);
    const m: Record<string, { n: number; lastAt: string; lastBy: string | null }> = {};
    for (const r of ((data ?? []) as { strategy_key: string; created_at: string; author_id: string | null }[])) {
      const k = r.strategy_key.slice(4);
      if (!m[k]) m[k] = { n: 0, lastAt: r.created_at, lastBy: r.author_id };
      m[k].n++;
    }
    setActivity(m);
  }, []);
  useEffect(() => { loadActivity(); }, [loadActivity]);
  const patch = async (id: string, p: Record<string, unknown>) => {
    if (!supabase) return;
    const { error } = await supabase.from("opportunities").update({ ...p, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) toast(failureWords(error, "Couldn't save"), "error");
    reload();
  };

  // Marking an opportunity "lost" takes a one-line reason — was window.prompt(); every other input
  // in this app is a styled Sheet, so this now opens a PromptSheet instead and commits once it
  // submits. Every other stage change still commits immediately, same as before.
  const [askingLost, setAskingLost] = useState<Opp | null>(null);

  const commitStage = async (o: Opp, stage: Stage, lostReason?: string) => {
    const p: Record<string, unknown> = { stage };
    if (stage === "live") p.won_at = new Date().toISOString();   // won_at = "went live" on the Playbook enum
    if (stage === "lost") { p.lost_at = new Date().toISOString(); if (lostReason?.trim()) p.lost_reason = lostReason.trim(); }
    await patch(o.id, p);
    const label = stageLabel(stage);
    logActivity(o.id, `→ ${label}${stage === "lost" && p.lost_reason ? ` — ${p.lost_reason}` : ""}`);
    if (stage === "agreement") toast("Agreement — set up the launch: the deal's tasks and its approved model are on the deal screen.");
    if (stage === "live") {
      const line = o.deals?.line;
      toast(line === "wholesale" || line === "standing" ? "Live — set up the recurring delivery in Live Ops › Delivery, and set the account's MRR."
        : line === "truck_stop" ? "Live — add the location in Route when dates land."
        : "Live — book it on the Plan calendar when dates land. Set the account's MRR if it recurs.");
    }
  };
  const setStage = async (o: Opp, stage: Stage) => {
    if (stage === "lost") { setAskingLost(o); return; }
    await commitStage(o, stage);
  };

  const assignRep = async (o: Opp, uid: string) => {
    await patch(o.id, { rep_id: uid || null });
    logActivity(o.id, uid ? `→ assigned to ${firstName(uid) ?? "a rep"}` : "→ unassigned");
    if (uid && uid !== user?.id) {
      raiseAlertClient({ severity: "important", category: "booking", title: `Pipeline: ${o.vendors?.name ?? "an account"} is yours`.slice(0, 140), body: o.deals?.title ? `Deal: ${o.deals.title}` : "Pick the deal and make first contact.", link: "/crew?s=plan", targetUserId: uid });
    }
  };

  // Reps can only attach an ACTIVE deal that matches the account's vendor type — the owner's gate.
  const dealsFor = (vendorType: string | null | undefined) => deals.filter((d) => d.active && (!vendorType || d.vendor_type === vendorType));

  const addOpp = async (decision?: ResolveDecision) => {
    if (!supabase || !user) return;
    let vendorId = no.vendorId;
    if (!vendorId && no.newVendor.trim()) {
      // ONE resolver (0226): a look-alike account name pauses and asks instead of minting a copy.
      const r = await resolveVendor(no.newVendor.trim(), { status: "approved", vendorType: no.newType, source: "the pipeline", decision });
      if (r.kind === "similar") { setResolve({ name: no.newVendor.trim(), candidates: r.candidates }); return; }
      if (r.kind === "error") { toast(failureWords(r, "Couldn't add the account"), "error"); return; }
      vendorId = r.id;
    }
    if (!vendorId) { toast("Pick an account or add a new one", "error"); return; }
    const { error } = await supabase.from("opportunities").insert({
      vendor_id: vendorId, deal_id: no.dealId || null, rep_id: no.repId || null,
      value_cents: no.value ? Math.round(Number(no.value) * 100) : null,
      next_step: no.nextStep.trim() || null, created_by: user.id,
    });
    if (error) { toast(failureWords(error, "Couldn't add"), "error"); return; }
    if (no.repId && no.repId !== user.id) {
      const vn = vendors.find((v) => v.id === vendorId)?.name ?? no.newVendor;
      raiseAlertClient({ severity: "important", category: "booking", title: `Pipeline: ${vn} is yours`.slice(0, 140), body: "New opportunity — make first contact.", link: "/crew?s=plan", targetUserId: no.repId });
    }
    setAdding(false); setNo(blankOpp());
    toast("On the board"); reload();
  };

  const addDeal = async () => {
    if (!supabase || !nd.title.trim()) return;
    const rate = nd.rate ? Number(nd.rate) : null;
    const amount = nd.amount ? Math.round(Number(nd.amount) * 100) : null;
    const { error } = await supabase.from("deals").insert({
      title: nd.title.trim(), vendor_type: nd.vendor_type, model: nd.model, line: nd.line,
      rate_pct: (nd.model === "rev_share" || nd.model === "discount") ? rate : null,
      monthly_cents: (nd.model === "monthly" || nd.model === "flat") ? amount : null,
      price_label: nd.price_label.trim() || null, blurb: nd.blurb.trim() || null, sort: deals.length,
    });
    if (error) { toast(failureWords(error, "Couldn't save"), "error"); return; }
    if (rate != null) {
      const res = econ ? residualMargin({ model: nd.model, rate_pct: rate } as Deal, econ) : null;
      if (res != null && res < RESIDUAL_MARGIN_FLOOR) toast(`Heads up — that leaves ≈${res}% gross margin, below the ${RESIDUAL_MARGIN_FLOOR}% floor`, "error");
      else if (res == null && rate > MARGIN_FLOOR_GIVE) toast(`Heads up — that gives away ${rate}%, past the 80% margin floor`, "error");
    }
    setNd({ title: "", vendor_type: "gym", price_label: "", blurb: "", model: "rev_share", rate: "", amount: "", line: "wholesale" });
    toast("Deal's on the table"); reload();
  };
  const toggleDeal = async (d: Deal) => {
    if (!supabase) return;
    const { error } = await supabase.from("deals").update({ active: !d.active, updated_at: new Date().toISOString() }).eq("id", d.id);
    if (error) toast(failureWords(error, "Couldn't save"), "error");
    reload();
  };

  const openEditDeal = (d: Deal) => {
    if (editId === d.id) { setEditId(null); return; }
    setEditId(d.id);
    setEd({
      title: d.title, vendor_type: d.vendor_type, price_label: d.price_label ?? "", blurb: d.blurb ?? "",
      model: d.model, rate: d.rate_pct != null ? String(d.rate_pct) : "", amount: d.monthly_cents != null ? String(d.monthly_cents / 100) : "",
      line: d.line || "other",
    });
  };

  const saveDeal = async () => {
    if (!supabase || !editId || !ed.title.trim()) return;
    const rate = ed.rate ? Number(ed.rate) : null;
    const amount = ed.amount ? Math.round(Number(ed.amount) * 100) : null;
    const fields = {
      title: ed.title.trim(), vendor_type: ed.vendor_type, model: ed.model, line: ed.line,
      rate_pct: (ed.model === "rev_share" || ed.model === "discount") ? rate : null,
      monthly_cents: (ed.model === "monthly" || ed.model === "flat") ? amount : null,
      price_label: ed.price_label.trim() || null, blurb: ed.blurb.trim() || null,
    };
    const { error } = await supabase.from("deals").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", editId);
    if (error) { toast(failureWords(error, "Couldn't save"), "error"); reload(); return; }
    if (fields.rate_pct != null) {
      const res = econ ? residualMargin({ model: fields.model, rate_pct: fields.rate_pct } as Deal, econ) : null;
      if (res != null && res < RESIDUAL_MARGIN_FLOOR) toast(`Heads up — that leaves ≈${res}% gross margin, below the ${RESIDUAL_MARGIN_FLOOR}% floor`, "error");
      else if (res == null && fields.rate_pct > MARGIN_FLOOR_GIVE) toast(`Heads up — that gives away ${fields.rate_pct}%, past the 80% margin floor`, "error");
    }
    setEditId(null);
    toast("Deal updated"); reload();
  };

  const deleteDeal = async (d: Deal) => {
    if (!supabase) return;
    if (!(await confirm({ title: "Remove this deal from the table?", body: "Opportunities that used it keep their record.", confirmLabel: "Remove", danger: true }))) return;
    if (editId === d.id) setEditId(null);
    const { error } = await supabase.from("deals").delete().eq("id", d.id);
    if (error) toast(failureWords(error, "Couldn't remove"), "error");
    else toast("Off the table");
    reload();
  };

  // Swap sort with the neighbor inside the same vendor-type group. If the two sorts happen to
  // match (legacy rows), fall back to the list positions so the swap actually holds.
  const moveDeal = async (d: Deal, dir: -1 | 1) => {
    if (!supabase) return;
    const group = deals.filter((x) => x.vendor_type === d.vendor_type);
    const i = group.findIndex((x) => x.id === d.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= group.length) return;
    const other = group[j];
    const mySort = d.sort === other.sort ? j : other.sort;
    const theirSort = d.sort === other.sort ? i : d.sort;
    const stamp = new Date().toISOString();
    const [a, b] = await Promise.all([
      supabase.from("deals").update({ sort: mySort, updated_at: stamp }).eq("id", d.id),
      supabase.from("deals").update({ sort: theirSort, updated_at: stamp }).eq("id", other.id),
    ]);
    if (a.error || b.error) toast(`Couldn't reorder — ${plainFailure((a.error ?? b.error))}`, "error");
    reload();
  };

  const newVendorType = no.vendorId ? (vendors.find((v) => v.id === no.vendorId)?.vendor_type ?? null) : no.newType;
  const openOpps = opps.filter((o) => (PURSUIT as string[]).includes(o.stage));
  const mineCount = openOpps.filter((o) => o.rep_id === user?.id).length;
  const liveAccounts = opps.filter((o) => OPERATING.includes(o.stage));
  const liveMrr = liveAccounts.reduce((s, o) => s + (o.mrr_cents ?? 0), 0);
  // Live/expand accounts keep next-step discipline too (restocks, QBRs) — only lost is exempt.
  // UTC here marked a next step overdue from 8pm the night before it actually was.
  const overdue = (o: Opp) => o.next_step_at && o.next_step_at < localToday() && o.stage !== "lost";

  // Uplift ledger (0268), grouped once per render — the card line and the desk read the same rows.
  const acts = board.data?.acts ?? [];
  const bizAccts = board.data?.bizAccts ?? [];
  const actsByOpp = new Map<string, Activity[]>();
  for (const a of acts) { const l = actsByOpp.get(a.opportunity_id) ?? []; l.push(a); actsByOpp.set(a.opportunity_id, l); }
  // Payback prices GP with the SAME blended margin the deal floor uses (product_economics_live) —
  // one margin, no disagreement between "is this deal ok" and "has this spend paid back".
  const marginPct = econ?.marginPct ?? FALLBACK_MARGIN_PCT;

  const todayKey = localToday();
  const card = (o: Opp) => (
    <div key={o.id} className={`pipe-card${overdue(o) ? " late" : ""}`} style={{ borderLeftColor: STAGE_COLOR[o.stage] }}>
      <button type="button" className="pipe-head" onClick={() => setOpenId(openId === o.id ? null : o.id)} aria-expanded={openId === o.id}>
        <span className="pipe-name"><b>{o.vendors?.name ?? "Account"}</b>{o.priority && <i className={`pipe-pri ${o.priority.toLowerCase()}`}>{o.priority}</i>}{o.vendors?.vendor_type && <i className="pipe-type">{o.vendors.vendor_type}</i>}{o.category && <i className="pipe-type">{o.category}</i>}{o.source === "inbound" && <i className="pipe-src">from a booking request</i>}</span>
        <span className="pipe-meta">
          {o.deals?.title ? <span className="pipe-deal">{o.deals.title}{lineLabel(o.deals.line) ? ` · ${lineLabel(o.deals.line)}` : ""}</span> : <span className="pipe-deal none">＋ attach a deal</span>}
          {o.mrr_cents != null && o.mrr_cents > 0 ? <span className="pipe-val">{money(o.mrr_cents)}/mo</span> : o.value_cents != null && <span className="pipe-val">{money(o.value_cents)}</span>}
          {o.rep_id && <span className="pipe-rep">{firstName(o.rep_id)}</span>}
        </span>
        <span className={`ev-chev${openId === o.id ? " open" : ""}`} aria-hidden="true">›</span>
      </button>
      {activity[o.id] && openId !== o.id && (
        <div className="pipe-trail"><Icon name="chat" /> {activity[o.id].n} · last {new Date(activity[o.id].lastAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}{firstName(activity[o.id].lastBy) ? ` · ${firstName(activity[o.id].lastBy)}` : ""}</div>
      )}
      {(o.next_step || overdue(o)) && openId !== o.id && (
        <div className={`pipe-next${overdue(o) ? "" : o.next_step_at === todayKey ? " today" : ""}`}>{overdue(o) ? <Icon name="warning" /> : <Icon name="arrowRight" />} {o.next_step ?? "next step overdue"}{o.next_step_at ? ` · ${o.next_step_at === todayKey ? "today" : new Date(`${o.next_step_at}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : ""}</div>
      )}
      {openId !== o.id && (() => {   // collapsed uplift line (0268) — spend at a glance, only once real
        const rs = actsByOpp.get(o.id); if (!rs) return null;
        const sp = rs.reduce((s, r) => s + (r.cost_cents ?? 0), 0); if (!sp) return null;
        const b = bandFor(o.category);
        return <div className="pipe-uplift">⚡ ${(sp / 100).toLocaleString()}{b ? ` of ${fmtBand(b)}` : ""} uplift · {rs.length} {rs.length === 1 ? "touch" : "touches"}</div>;
      })()}
      {openId === o.id && (
        <div className="pipe-body">
          <div className="pipe-grid">
            <label>Stage
              <select value={o.stage} onChange={(e) => setStage(o, e.target.value as Stage)}>
                {STAGES.map((s) => <option key={s.key} value={s.key}>{s.short}</option>)}
              </select>
            </label>
            <label>Rep
              <select value={o.rep_id ?? ""} onChange={(e) => assignRep(o, e.target.value)}>
                <option value="">Unassigned</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{crewLabel(s)}</option>)}
              </select>
            </label>
            <label>Deal <i>(for {o.vendors?.vendor_type ?? "this type"})</i>
              <select value={o.deal_id ?? ""} onChange={(e) => patch(o.id, { deal_id: e.target.value || null })}>
                <option value="">None yet</option>
                {dealsFor(o.vendors?.vendor_type).map((d) => <option key={d.id} value={d.id}>{d.title}{dealTerms(d) ? ` · ${dealTerms(d)}` : ""}</option>)}
              </select>
            </label>
            <label>Value $
              <input inputMode="decimal" defaultValue={o.value_cents != null ? String(o.value_cents / 100) : ""} onBlur={(e) => patch(o.id, { value_cents: e.target.value ? Math.round(Number(e.target.value) * 100) : null })} placeholder="500" />
            </label>
            <label>Priority <i>(any lead can outrank its category)</i>
              <select value={o.priority ?? ""} onChange={(e) => patch(o.id, { priority: e.target.value || null })}>
                <option value="">—</option>
                {["P1", "P2", "P3", "P4"].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label>MRR $/mo <i>(once live)</i>
              <input inputMode="decimal" defaultValue={o.mrr_cents != null ? String(o.mrr_cents / 100) : ""} onBlur={(e) => patch(o.id, { mrr_cents: e.target.value ? Math.round(Number(e.target.value) * 100) : null })} placeholder="1773" />
            </label>
            <label>Next step
              <input defaultValue={o.next_step ?? ""} onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== o.next_step) { patch(o.id, { next_step: v }); if (v) logActivity(o.id, `→ next: ${v}`); } }} placeholder="Call back Tuesday, send the one-pager…" />
            </label>
            <label>By
              <input type="date" value={o.next_step_at ?? ""} onChange={(e) => patch(o.id, { next_step_at: e.target.value || null })} />
            </label>
          </div>
          <ActivityDesk o={o} rows={actsByOpp.get(o.id) ?? []} bizAccts={bizAccts} marginPct={marginPct}
            onLog={(l) => logActivity(o.id, l)} onChanged={reload} onWire={(id) => patch(o.id, { business_account_id: id })} />
          {o.stage === "lost" && o.lost_reason && <div className="pipe-lost">Lost: {o.lost_reason}</div>}
          {oppNotes.length > 0 && (
            <div className="pipe-notes">
              <b>Notes</b>
              {oppNotes.map((n) => (
                <span key={n.id} className="pipe-note">{n.title} · {new Date(n.met_on + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })}{n.visibility === "private" ? <> · <Icon name="lock" /></> : n.visibility === "team" ? <> · <Icon name="team" /></> : ""}</span>
              ))}
            </div>
          )}
          {/* THE DEAL (0485): its facts, meetings, operating models, offerings, planner and proposal — one screen, an owner's
              and admins' (the tables are theirs). The card keeps the quick fields; the deal is worked there. */}
          {isAdmin && <Link href={`/deal?o=${o.id}`} className={btn("primary", { wide: true, className: "mt-1" })}>Open the deal</Link>}
          <ProposalDesk oppId={o.id} vendorName={o.vendors?.name ?? null} isAdmin={isAdmin} />
          <button type="button" className="st-discuss" onClick={() => setThreadId(threadId === o.id ? null : o.id)} aria-expanded={threadId === o.id}><Icon name="chat" /> {threadId === o.id ? "Close" : "Discuss"}</button>
          {threadId === o.id && <StrategyThread k={`opp:${o.id}`} label={`Pipeline: ${o.vendors?.name ?? "opportunity"}`} link="/crew?s=plan" />}
        </div>
      )}
    </div>
  );

  const weekKey = new Date(clock + 7 * 864e5).toISOString().slice(0, 10);
  const dueSoon = openOpps.filter((o) => o.next_step_at && o.next_step_at <= weekKey).length;
  return (
    <div className="adm-sec pipe-flow">
      {/* Scoreboard, not sentence (2026-08-01 audit): the ops stat-tile grammar Prep/Money/Team
          already speak. "Won $0.00" stays silent until there's a win — honest without the gut-punch. */}
      <div className="mkpi pipe-kpi">
        <div className="mkpi-tile"><div className="mkpi-v">{openOpps.length}</div><div className="mkpi-k">In pursuit</div></div>
        <div className="mkpi-tile"><div className="mkpi-v">{liveAccounts.length}</div><div className="mkpi-k">Live accounts</div></div>
        <div className="mkpi-tile">{liveMrr > 0 ? <><div className="mkpi-v"><CountUp cents={liveMrr} /></div><div className="mkpi-k">MRR</div></> : <><div className="mkpi-v">{dueSoon}</div><div className="mkpi-k">Next steps · 7 days</div></>}</div>
      </div>
      {/* The funnel gets its shape: a stage rail — count per stage, tap to jump. Expand/Lost appear
          once they exist; a funnel that doesn't look like a funnel forfeits its advantage. */}
      <div className="pipe-rail gap-y-4" aria-label="Pipeline stages">
        {STAGES.map((s) => {
          const n = opps.filter((o) => o.stage === s.key).length;
          if (n === 0 && s.key !== "lead") return null;   // eleven stages: the rail names the ones in use
          return (
            <button key={s.key} type="button" className="k-chip sm" disabled={n === 0}
              onClick={() => document.getElementById(`pipe-stage-${s.key}`)?.scrollIntoView({ behavior: scrollMotion(), block: "start" })}>
              <span className="cc-dot" style={{ background: STAGE_COLOR[s.key] }} />{s.label}<b>{n}</b>
            </button>
          );
        })}
      </div>

      {/* The owner's table — what reps are allowed to offer, per account type. SETUP, not daily
          flow — .pipe-toolsblock rides flex order to the BOTTOM of the page (2026-08-01 audit:
          a settings card was interrupting the river between the scoreboard and the stages). */}
      {isAdmin && (
        <div className="pipe-toolsblock">
          <div className="dv-sub pipe-tools-h">Setup · monthly, not the daily flow</div>
          <button type="button" className="prep-collapse" onClick={() => setCatalogOpen((v) => !v)} aria-expanded={catalogOpen}>
            <span className="prep-collapse-l">{deals.length === 0 ? <b>Deal catalog — set up your first deal</b> : <b>Deal catalog · {deals.filter((d) => d.active).length} live · {deals.filter((d) => !d.active).length} off</b>}<span>what reps can offer — per account type; inactive deals disappear from their pickers</span></span>
            <span className={`ev-chev${catalogOpen ? " open" : ""}`}>›</span>
          </button>
          {catalogOpen && (
            <div className="pipe-catalog">
              {VENDOR_TYPES.filter((t) => deals.some((d) => d.vendor_type === t)).map((t) => (
                <div key={t}>
                  <div className="dv-sub" style={{ margin: "8px 0 4px", textTransform: "capitalize" }}>{t}</div>
                  {deals.filter((d) => d.vendor_type === t).map((d, i, group) => (
                    <Fragment key={d.id}>
                      <div className={`pipe-dealrow${d.active ? "" : " off"}`}>
                        <button type="button" className="pipe-dealrow-t" onClick={() => openEditDeal(d)} aria-expanded={editId === d.id}><b>{d.title}</b>{lineLabel(d.line) && <em className="pipe-line">{lineLabel(d.line)}</em>}{dealTerms(d) && ` · ${dealTerms(d)}`}{(() => { const res = residualMargin(d, econ); return res != null ? ` · leaves ≈${res}% margin` : ""; })()}{belowFloor(d, econ) && <span className="pipe-floor">below the margin floor</span>}{d.blurb && <i> — {d.blurb}</i>}</button>
                        <span className="pipe-ordwrap">
                          <button type="button" className="k-icon-btn sm" onClick={() => moveDeal(d, -1)} disabled={i === 0} aria-label={`Move ${d.title} up`}>↑</button>
                          <button type="button" className="k-icon-btn sm" onClick={() => moveDeal(d, 1)} disabled={i === group.length - 1} aria-label={`Move ${d.title} down`}>↓</button>
                        </span>
                        <button type="button" className={`k-chip sm ok shrink-0${d.active ? " on" : ""}`} onClick={() => toggleDeal(d)} role="switch" aria-checked={d.active} aria-label={`${d.title} ${d.active ? "live" : "off"}`}>{d.active ? "Live" : "Off"}</button>
                        <button type="button" className="pipe-del" onClick={() => deleteDeal(d)} aria-label={`Remove ${d.title}`}><Icon name="close" /></button>
                      </div>
                      {editId === d.id && (
                        <div className="pipe-dealedit">
                          <div className="pipe-grid">
                            <label>Title<input value={ed.title} onChange={(e) => setEd({ ...ed, title: e.target.value })} maxLength={80} /></label>
                            <label>For
                              <select value={ed.vendor_type} onChange={(e) => setEd({ ...ed, vendor_type: e.target.value })}>
                                {VENDOR_TYPES.map((vt) => <option key={vt} value={vt}>{vt}</option>)}
                              </select>
                            </label>
                            <label>Model
                              <select value={ed.model} onChange={(e) => setEd({ ...ed, model: e.target.value })}>
                                {DEAL_MODELS.map((m) => <option key={m.key} value={m.key}>{m.label} — {m.hint}</option>)}
                              </select>
                            </label>
                            <label>Line of business
                              <select value={ed.line} onChange={(e) => setEd({ ...ed, line: e.target.value })}>
                                {DEAL_LINES.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
                              </select>
                            </label>
                            {(ed.model === "rev_share" || ed.model === "discount") && (
                              <label>{ed.model === "rev_share" ? "Their cut %" : "Discount %"} <i>{ed.rate && Number(ed.rate) > MARGIN_FLOOR_GIVE ? "— below the 80% floor" : ed.model === "rev_share" && ed.rate ? `— we keep ${100 - Number(ed.rate)}%` : ""}</i>
                                <input inputMode="decimal" value={ed.rate} onChange={(e) => setEd({ ...ed, rate: e.target.value })} placeholder="10" />
                              </label>
                            )}
                            {(ed.model === "monthly" || ed.model === "flat") && (
                              <label>{ed.model === "monthly" ? "$ / month" : "Flat $"}<input inputMode="decimal" value={ed.amount} onChange={(e) => setEd({ ...ed, amount: e.target.value })} placeholder="500" /></label>
                            )}
                            {ed.model === "custom" && (
                              <label>Terms<input value={ed.price_label} onChange={(e) => setEd({ ...ed, price_label: e.target.value })} placeholder="Describe the structure" maxLength={40} /></label>
                            )}
                            <label>One-liner<input value={ed.blurb} onChange={(e) => setEd({ ...ed, blurb: e.target.value })} placeholder="What the account gets" maxLength={120} /></label>
                          </div>
                          <div className="st-log-btns">
                            <button type="button" className="btn-sec btn-sm shrink-0" onClick={saveDeal} disabled={!ed.title.trim()}>Save changes</button>
                            <button type="button" className="st-discuss" onClick={() => setEditId(null)}>Cancel</button>
                          </div>
                        </div>
                      )}
                    </Fragment>
                  ))}
                </div>
              ))}
              <div className="pipe-grid" style={{ marginTop: 10 }}>
                <label>New deal<input value={nd.title} onChange={(e) => setNd({ ...nd, title: e.target.value })} placeholder="Gym fridge partnership" maxLength={80} /></label>
                <label>For
                  <select value={nd.vendor_type} onChange={(e) => setNd({ ...nd, vendor_type: e.target.value })}>
                    {VENDOR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
                <label>Model
                  <select value={nd.model} onChange={(e) => setNd({ ...nd, model: e.target.value })}>
                    {DEAL_MODELS.map((m) => <option key={m.key} value={m.key}>{m.label} — {m.hint}</option>)}
                  </select>
                </label>
                <label>Line of business
                  <select value={nd.line} onChange={(e) => setNd({ ...nd, line: e.target.value })}>
                    {DEAL_LINES.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
                  </select>
                </label>
                {(nd.model === "rev_share" || nd.model === "discount") && (
                  <label>{nd.model === "rev_share" ? "Their cut %" : "Discount %"} <i>{nd.rate && Number(nd.rate) > MARGIN_FLOOR_GIVE ? "— below the 80% floor" : nd.model === "rev_share" && nd.rate ? `— we keep ${100 - Number(nd.rate)}%` : ""}</i>
                    <input inputMode="decimal" value={nd.rate} onChange={(e) => setNd({ ...nd, rate: e.target.value })} placeholder="10" />
                  </label>
                )}
                {(nd.model === "monthly" || nd.model === "flat") && (
                  <label>{nd.model === "monthly" ? "$ / month" : "Flat $"}<input inputMode="decimal" value={nd.amount} onChange={(e) => setNd({ ...nd, amount: e.target.value })} placeholder="500" /></label>
                )}
                {nd.model === "custom" && (
                  <label>Terms<input value={nd.price_label} onChange={(e) => setNd({ ...nd, price_label: e.target.value })} placeholder="Describe the structure" maxLength={40} /></label>
                )}
                {(nd.model === "rev_share" || nd.model === "discount") && (
                  <DealRoi model={nd.model} rate={Number(nd.rate) || 0} econ={econ} vol={Math.max(0, Number(roiVol) || 0)} setVol={setRoiVol} />
                )}
                <label>One-liner<input value={nd.blurb} onChange={(e) => setNd({ ...nd, blurb: e.target.value })} placeholder="What the account gets" maxLength={120} /></label>
              </div>
              <button type="button" className="btn-sec btn-sm shrink-0 mt-2" onClick={addDeal} disabled={!nd.title.trim()}>Put it on the table</button>
            </div>
          )}
        </div>
      )}

      {(() => {
        const present = [...new Set(opps.map((o) => o.deals?.line).filter(Boolean))] as string[];
        if (present.length < 2) return null;
        return (
          <div className="pipe-lines">
            <button type="button" className={`k-chip${mineOnly ? " on" : ""}`} aria-pressed={mineOnly} onClick={() => setMineOnly(true)}>My accounts{mineCount ? ` · ${mineCount}` : ""}</button>
            <button type="button" className={`k-chip${!mineOnly ? " on" : ""}`} aria-pressed={!mineOnly} onClick={() => setMineOnly(false)}>Everyone</button>
            <span className="pipe-lines-div" aria-hidden />
            <button type="button" className={`k-chip${lineFilter === "all" ? " on" : ""}`} aria-pressed={lineFilter === "all"} onClick={() => setLineFilter("all")}>All lines</button>
            {present.map((l) => (
              <button key={l} type="button" className={`k-chip${lineFilter === l ? " on" : ""}`} aria-pressed={lineFilter === l} onClick={() => setLineFilter(l)}>{lineLabel(l) ?? l}</button>
            ))}
          </div>
        );
      })()}

      <AsyncSection state={board} isEmpty={(data) => data.opps.length === 0} emptyTitle="Nothing in the pipeline yet" emptySub="Add the first account below." errorTitle="Couldn't load the pipeline" loadingLabel="Loading the board…">
        {() => (
          <>
            {STAGES.map((s) => {
              const rows = opps
                .filter((o) => o.stage === s.key && (lineFilter === "all" || o.deals?.line === lineFilter) && (!mineOnly || o.rep_id === user?.id))
                .sort((a, b) => (a.next_step_at ?? "9999").localeCompare(b.next_step_at ?? "9999"));
              if (rows.length === 0) return null;
              return (
                <div key={s.key} id={`pipe-stage-${s.key}`} className="pipe-stage">
                  <div className="dops-up-h"><span className="cc-dot" style={{ background: STAGE_COLOR[s.key], marginRight: 6 }} />{s.label} · {rows.length}</div>
                  {rows.map(card)}
                </div>
              );
            })}
          </>
        )}
      </AsyncSection>

      {adding ? (
        <div className="goal-new">
          <div className="pipe-grid">
            <label>Account
              <select value={no.vendorId} onChange={(e) => setNo({ ...no, vendorId: e.target.value })}>
                <option value="">＋ New account…</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}{v.vendor_type ? ` (${v.vendor_type})` : ""}</option>)}
              </select>
            </label>
            {!no.vendorId && (
              <>
                <label>Name<input value={no.newVendor} onChange={(e) => setNo({ ...no, newVendor: e.target.value })} placeholder="Iron Works Gym" maxLength={80} /></label>
                <label>Type
                  <select value={no.newType} onChange={(e) => setNo({ ...no, newType: e.target.value })}>
                    {VENDOR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
              </>
            )}
            <label>Deal <i>({newVendorType ?? "pick a type"})</i>
              <select value={no.dealId} onChange={(e) => setNo({ ...no, dealId: e.target.value })}>
                <option value="">Pick later</option>
                {dealsFor(newVendorType).map((d) => <option key={d.id} value={d.id}>{d.title}{dealTerms(d) ? ` · ${dealTerms(d)}` : ""}</option>)}
              </select>
            </label>
            <label>Rep
              <PersonPick label="Rep" value={{ id: no.repId || null, name: "" }} onChange={(v) => setNo({ ...no, repId: v.id ?? "" })}
                          allowOther={false} allowNone noneLabel="Unassigned" />
            </label>
            <label>Value $<input inputMode="decimal" value={no.value} onChange={(e) => setNo({ ...no, value: e.target.value })} placeholder="500" /></label>
            <label>First step<input value={no.nextStep} onChange={(e) => setNo({ ...no, nextStep: e.target.value })} placeholder="Walk in, ask for the manager" maxLength={120} /></label>
          </div>
          <div className="st-log-btns">
            <button type="button" className="btn-sec btn-sm shrink-0" onClick={() => addOpp()}>Add to the pipeline</button>
            <button type="button" className="st-discuss" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button type="button" className="dl-card st-build" onClick={() => setAdding(true)}>
          <b>＋ New opportunity</b>
          <span>An account, a deal from the table, a rep, a first step.</span>
        </button>
      )}
      {resolve && (
        <VendorResolve name={resolve.name} candidates={resolve.candidates}
          onUse={(c) => { setResolve(null); addOpp({ linkTo: c.id }); }}
          onCreateDistinct={() => { setResolve(null); addOpp({ createDistinct: true }); }}
          onClose={() => setResolve(null)}
        />
      )}
      {askingLost && (
        <PromptSheet
          open
          title="Mark as lost"
          hint="What lost it? One line, for the record."
          placeholder="e.g. went with a competitor on price"
          confirmLabel="Mark lost"
          onCancel={() => setAskingLost(null)}
          onSubmit={async (val) => {
            const o = askingLost;
            setAskingLost(null);
            if (o) await commitStage(o, "lost", val);
          }}
        />
      )}
    </div>
  );
}
