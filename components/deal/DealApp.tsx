"use client";

import "../vision/vision.css";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAsyncData } from "@/lib/useAsyncData";
import { useRealtimeTable } from "@/lib/realtime";
import AsyncSection from "@/components/AsyncSection";
import { Segmented } from "@/components/controls";
import { btn } from "@/components/Button";
import { useAppStable } from "@/components/AppProvider";
import { useAuth } from "@/components/AuthProvider";
import { failureWords } from "@/lib/failureWords";
import { wrote } from "@/lib/wrote";
import { isUuid } from "@/lib/uuid";
import { money } from "@/lib/money";
import { readDeal, type Deal } from "@/lib/dealRead";
import { readVision, type Vision } from "@/lib/visionRead";
import { STAGES, stageLabel, type Stage } from "@/lib/dealStages";
import { openByTopic, TOPIC_WORD } from "@/lib/dealFacts";
import DealFacts from "./DealFacts";
import DealModels from "./DealModels";
import OfferingLibrary from "./OfferingLibrary";
import DealPlanner from "./DealPlanner";
import DealProposal from "./DealProposal";

// THE DEAL (0485) — Business → Pipeline → an opportunity, worked on one screen. Five parts, one job each, each with one
// primary action: the Deal (what it knows — import a meeting), Models (the ways GT3 could run it — add a model),
// Offerings (the library they're built from — add an offering), the Planner (the models side by side — save the
// assumptions) and the Proposal (what the customer's link will say — publish, an owner's act). The address keeps where
// you are (/vision/deal?o=…&tab=…), so Back and a shared link land on the same part.
const TABS = ["deal", "models", "offerings", "planner", "proposal"] as const;
type Tab = (typeof TABS)[number];
const TAB_WORD: Record<Tab, string> = { deal: "Deal", models: "Models", offerings: "Offerings", planner: "Planner", proposal: "Proposal" };

const readPlace = (): { opp: string | null; tab: Tab } => {
  const q = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const o = q.get("o"), t = q.get("tab");
  return { opp: isUuid(o) ? o.toLowerCase() : null, tab: (TABS as readonly string[]).includes(t ?? "") ? (t as Tab) : "deal" };
};

export default function DealApp({ isOwner }: { isOwner: boolean }) {
  const [place, setPlace] = useState(readPlace);
  const { opp: oppId, tab } = place;
  const setTab = useCallback((t: Tab) => setPlace((p) => ({ ...p, tab: t })), []);
  useEffect(() => {
    if (!oppId) return;
    const want = `/vision/deal?o=${oppId}${tab === "deal" ? "" : `&tab=${tab}`}`;
    if (`${window.location.pathname}${window.location.search}` !== want) window.history.replaceState(window.history.state, "", want);
  }, [oppId, tab]);
  useEffect(() => {
    const back = () => setPlace(readPlace());
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const deal = useAsyncData(async (): Promise<Deal | null> => (supabase && oppId ? readDeal(supabase, oppId) : null), [oppId]);
  const vision = useAsyncData(async (): Promise<Vision | null> => (supabase ? readVision(supabase) : null), []);
  const reloadAll = useCallback(async () => { await Promise.all([deal.reload(), vision.reload()]); }, [deal, vision]);
  useRealtimeTable(["deal_facts", "deal_models", "deal_model_offerings", "offerings", "offering_items", "meeting_notes", "opportunities"], deal.reload);

  if (!oppId) {
    return (
      <div className="vz">
        <p className="vz-sub">Open a deal from the pipeline: Business → Plan → Leads, then a card&apos;s <b>Open the deal</b>.</p>
        <Link href="/crew?s=plan&t=leads" className={btn("primary", { className: "self-start" })}>Go to the pipeline</Link>
      </div>
    );
  }
  return (
    <div className="vz" id="deal-app">
      <AsyncSection state={deal} isEmpty={(d) => !d} emptyTitle="No such deal" emptySub="It may have been removed from the pipeline." loadingLabel="Opening the deal…" errorTitle="Couldn't open the deal" errorSub="This is not an empty deal — we couldn't read it just now.">
        {(d) => d && (
          <>
            <DealHead d={d} onSaved={deal.reload} />
            {d.missing ? (
              <div className="vz-insp mpanel flex flex-col gap-2 p-3.5">
                <b className="font-sans text-body">The deal&apos;s workspace arrives with the next database update</b>
                <p className="vz-sub">Facts, operating models, the offering library and the proposal need migration 0485 (held until it&apos;s approved). The pipeline card works as before.</p>
              </div>
            ) : (
              <>
                {/* A choice of part, as the vision's own row is (a swipe on these screens edits fields and scrolls tables). */}
                <Segmented label="This deal" kind="choice" value={tab} onChange={setTab}
                  options={TABS.map((t) => ({ key: t, label: TAB_WORD[t] }))} />
                <div id="deal-part" aria-label={TAB_WORD[tab]} className="flex flex-col gap-3">
                  {tab === "deal" && <DealFacts d={d} onSaved={deal.reload} />}
                  {tab === "models" && <DealModels d={d} vision={vision.data ?? null} isOwner={isOwner} onSaved={reloadAll} onPlan={() => setTab("planner")} />}
                  {tab === "offerings" && <OfferingLibrary d={d} onSaved={deal.reload} />}
                  {tab === "planner" && <DealPlanner d={d} onSaved={deal.reload} />}
                  {tab === "proposal" && <DealProposal d={d} vision={vision.data ?? null} isOwner={isOwner} onOpenModels={() => setTab("models")} />}
                </div>
              </>
            )}
          </>
        )}
      </AsyncSection>
    </div>
  );
}

/** Who it's with, where it stands, and what's still open — the stage moves here, as on the pipeline card. */
function DealHead({ d, onSaved }: { d: Deal; onSaved: () => void }) {
  const { toast } = useAppStable();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const open = openByTopic(d.facts);
  const move = async (to: Stage) => {
    if (!supabase || to === d.opp.stage) return;
    setBusy(true);
    const now = new Date().toISOString();
    const p = { stage: to, updated_at: now, ...(to === "live" ? { won_at: now } : {}), ...(to === "lost" ? { lost_at: now } : {}) };
    const { error } = await supabase.from("opportunities").update(p).eq("id", d.opp.id);
    setBusy(false);
    if (error) { toast(failureWords(error, "Couldn't move the deal"), "error"); return; }
    // The pursuit's record: the same thread the pipeline card writes its stage moves into.
    if (user) void supabase.from("comments").insert({ strategy_key: `opp:${d.opp.id}`, body: `→ ${stageLabel(to)}`, author_id: user.id }).then((r) => wrote(r, toast, "Couldn't write the move to the pursuit's record"));
    toast(`Moved to ${stageLabel(to)}`);
    onSaved();
  };
  return (
    <div className="vz-top">
      <div className="flex min-w-0 flex-col gap-1">
        <Link href="/crew?s=plan&t=leads" className="btn-ter self-start">‹ Pipeline</Link>
        <h1 className="vz-h">{d.opp.vendor?.name ?? "A deal"}</h1>
        <p className="vz-sub">
          {stageLabel(d.opp.stage)}{d.opp.vendor?.vendor_type ? ` · ${d.opp.vendor.vendor_type}` : ""}{d.opp.value_cents ? ` · ${money(d.opp.value_cents)}` : ""}
          {d.models.length ? ` · ${d.models.length} model${d.models.length === 1 ? "" : "s"}` : ""}
        </p>
        {open.length > 0 && <p className="vz-card-s">Still open: {open.map((o) => `${TOPIC_WORD[o.topic]} ${o.n}`).join(" · ")}</p>}
      </div>
      <label className="flex min-w-0 flex-col gap-1 text-footnote">Stage
        <select value={d.opp.stage} disabled={busy} onChange={(e) => void move(e.target.value as Stage)} aria-label="The deal's stage">
          {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
      </label>
    </div>
  );
}
