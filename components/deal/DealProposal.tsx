"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAppStable } from "@/components/AppProvider";
import { failureWords } from "@/lib/failureWords";
import { haptic } from "@/lib/haptics";
import { publicOrigin } from "@/lib/native";
import { isStale, publishLink, reviewLink, toConfirm, type LinkDraft, type Review } from "@/lib/sharePublish";
import { toVision, type Vision } from "@/lib/visionRead";
import { leaksIn } from "@/lib/dealProposal";
import type { Deal } from "@/lib/dealRead";
import { ProposalCard, ProposalCompare } from "../vision/ProposalCards";
import Said from "@/components/Said";

const Present = dynamic(() => import("../vision/Present"), { ssr: false });

// THE PROPOSAL (0485) — what the customer's link will carry, read from the database's own answer before anything is
// shared. The approved models ride the Deal Room's link under its publication contract (0472/0478): Preview asks
// vision_share_review what publishing would send (the exact response, its fingerprint, what must be confirmed); the
// screen checks that response against the models (lib/dealProposal leaksIn — internal costs, margins and labour only
// where a row or figure was marked disclosable) and shows it as the partner will see it, slides and all; Publish — an
// owner's act — stores that same response as the link's revision. Edits after that reach the link only when it's
// published again; anything withdrawn leaves it at once.
export default function DealProposal({ d, vision, isOwner, onOpenModels }: { d: Deal; vision: Vision | null; isOwner: boolean; onOpenModels: () => void }) {
  const { toast } = useAppStable();
  const approved = d.models.filter((m) => m.status === "approved");
  const plans = approved.map((m) => vision?.plans.find((p) => p.id === m.plan_id)).filter((p): p is NonNullable<typeof p> => !!p);
  const name = d.opp.vendor?.name ?? "The partner";
  const draft: LinkDraft = {
    label: name, show_asks: false, days: 30,
    program_ids: [...new Set(plans.map((p) => p.program_id))], plan_ids: plans.map((p) => p.id),
    layout_ids: [...new Set(plans.map((p) => p.layout_id).filter((x): x is string => !!x))],
    need_plans: [], money_plans: [], research_plans: [],
  };
  const [review, setReview] = useState<Review | null>(null);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const seen = review ? toVision(review.payload) : null;
  const proposals = seen ? seen.plans.flatMap((p) => (p.proposal ? [{ p: p.proposal }] : [])) : [];
  const leaks = review ? leaksIn(review.payload, d.models) : [];
  const ask = review ? toConfirm(review) : null;

  const preview = async () => {
    if (!supabase) return;
    setBusy(true); setMade(null);
    try { const r = await reviewLink(supabase, null, draft); setReview(r); setConfirmed([]); }
    catch (e) { haptic("error"); toast(failureWords(e as Error, "Couldn't read what the link would send"), "error"); }
    setBusy(false);
  };
  const publish = async () => {
    if (!supabase || !review || !isOwner) return;
    if (leaks.length) { toast("Something internal is in it — fix the model first", "error"); return; }
    if (!review.material.every((id) => confirmed.includes(id))) { toast("Confirm each finding first", "error"); return; }
    setBusy(true);
    try {
      const out = await publishLink(supabase, null, draft, review, review.material);
      const url = `${publicOrigin()}/present#${out.token}`;
      setMade(url); setReview(null);
      try { await navigator.clipboard.writeText(url); toast(`Published and copied — the link for ${name}.`); } catch { toast(`Published — the link for ${name}.`); }
      haptic("success");
    } catch (e) { haptic("error"); toast(isStale(e) ? "It changed since you previewed it — nothing was shared. Preview it again." : failureWords(e as Error, "Couldn't publish"), "error"); }
    setBusy(false);
  };

  if (!approved.length) {
    return (
      <div className="flex flex-col gap-2">
        <p className="vz-card-s">Nothing to propose yet: a model reaches the customer&apos;s link once an owner approves it. Internal costs, margins and labour stay off the link unless a row or figure is marked for the customer.</p>
        <button type="button" className="btn-pri self-start" onClick={onOpenModels}>Go to the models</button>
      </div>
    );
  }
  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="vz-card-s">The link for <b>{name}</b> shows {approved.length === 1 ? "one approved model" : `${approved.length} approved models`}: {approved.map((m) => m.label).join(", ")}{draft.layout_ids?.length ? `, with ${draft.layout_ids.length === 1 ? "its room" : "their rooms"} in 3D` : ""}. No money case, no asks — a partner&apos;s link. It lives 30 days, and can be turned off at once in the vision&apos;s Links.</p>
        {plans.length < approved.length && <p className="vz-card-s">Some approved models&apos; plans couldn&apos;t be read — reload, then preview.</p>}
      </div>
      {!review ? (
        <button type="button" className="btn-pri self-start" onClick={preview} disabled={busy || !plans.length}>{busy ? "Reading…" : "Preview the proposal"}</button>
      ) : (
        <>
          <div className={`vz-insp mpanel flex flex-col gap-1.5 p-3.5`} role="status" aria-label="What's in it">
            {leaks.length === 0
              ? <b className="font-sans text-subhead">Nothing internal in it — costs, margins and labour appear only where you marked them for the customer.</b>
              : <><b className="font-sans text-subhead">Something internal is in it</b><ul className="vz-card-s list-disc pl-4">{leaks.map((l) => <li key={l}>{l}</li>)}</ul></>}
            <span className="vz-card-s">The exact response the link would send · fingerprint {review.fingerprint.slice(0, 12)}</span>
          </div>
          {ask && ask.ids.length > 0 && (
            <fieldset className="flex flex-col gap-1">
              <legend className="font-sans text-subhead font-bold">Confirm before it&apos;s shared</legend>
              {ask.ids.map((id, i) => (
                <label key={id} className="flex min-h-11 items-start gap-2 text-footnote">
                  <input type="checkbox" className="mt-1" checked={confirmed.includes(id)} onChange={(e) => setConfirmed((c) => (e.target.checked ? [...c, id] : c.filter((x) => x !== id)))} />
                  <span>{ask.words[i]}</span>
                </label>
              ))}
            </fieldset>
          )}
          {proposals.map(({ p }) => <div key={p.model_id} className="vz-card"><ProposalCard p={p} /></div>)}
          {proposals.length > 1 && <ProposalCompare ps={proposals.map((x) => x.p)} />}
          <div className="flex flex-wrap gap-2">
            {isOwner
              ? <button type="button" className="btn-pri" onClick={publish} disabled={busy || leaks.length > 0 || !review.material.every((id) => confirmed.includes(id))}>{busy ? "Publishing…" : `Publish to ${name}'s link`}</button>
              : <p className="vz-card-s">An owner publishes the link.</p>}
            <button type="button" className="btn-sec" onClick={() => setPresenting(true)}>See it as they will</button>
            <button type="button" className="btn-ter" onClick={() => setReview(null)}>Back</button>
          </div>
        </>
      )}
      {made && (
        <div className="vz-insp mpanel flex flex-col gap-1.5 p-3.5">
          <Said as="b" className="font-sans text-subhead">Published — the link is copied</Said>
          <span className="vz-card-s break-words">{made}</span>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-sec btn-sm" onClick={() => { void navigator.clipboard.writeText(made).then(() => toast("Copied."), () => toast(made)); }}>Copy the link</button>
            <Link href="/vision?tab=links" className="btn-ter">Manage links</Link>
          </div>
        </div>
      )}
      {presenting && seen && <Present vision={seen} forWhom={name} onExit={() => setPresenting(false)} exitLabel="Done" />}
    </>
  );
}
