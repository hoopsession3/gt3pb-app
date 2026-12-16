"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { HORIZONS, HORIZON_WORD, PILLARS, PILLAR_WORD, ASK_WORD, askTotals, board, kindOf, shortMoney, whenWords, type Layout, type Pillar } from "@/lib/vision";
import type { Vision } from "@/lib/visionRead";
import { MODE_SAYS, MODE_WORD, PRESENT_MODES, caseParts, type CasePart, type PresentMode } from "@/lib/visionPresent";
import Store3D from "./Store3D";
import { CapitalBar } from "./Roadmap";
import { DEAL_WORD, FORMAT, IMAGE_KIND_WORD, phases, type PlanImage } from "@/lib/visionPlans";
import FlowBar, { figuresOf } from "./FlowBar";
import { useFlow, type Speed } from "./useFlow";
import dynamic from "next/dynamic";
import { propositionHas } from "@/lib/propositionHas";
import More from "./More";
import { isPartnerLink, optionsWord } from "@/lib/visionPartner";
import { apiUrl } from "@/lib/native";
import { menuOf, sectionsOf, seedMenu, type MenuRow, type Section } from "@/lib/drinks";

// A plan's case (R57) draws the money's engine and its chart — loaded only when a case slide is reached.
const CaseSlide = dynamic(() => import("./CaseSlide"), { ssr: false, loading: () => <p className="vp-lede">Loading the numbers…</p> });
// The room's own plan, drawn to scale (IMS8 P6) — the Studio's renderer, read-only, loaded only when asked for.
const Proposition = dynamic(() => import("./Proposition"), { ssr: false, loading: () => <p className="vp-lede">Loading the numbers…</p> });
const RoomToScale = dynamic(() => import("./RoomToScale"), { ssr: false, loading: () => <p className="vp-lede">Drawing the plan…</p> });

/** An ask's amount on a slide (0471): the amount, "None needed" (a confirmed $0) or "Being priced" (not set) — never $0. */
const askWord = (cents: number | null) => (cents ? shortMoney(cents) : cents === 0 ? "None needed" : "Being priced");
/** A need's date, as written (a calendar day, read as one — never shifted by the viewer's time zone). */
const dueWords = (d: string | null) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : null);

// THE PRESENTER (R52) — "pull the app up and show someone". The plan as a story, full screen, in its own dark room:
// the four pillars, the board, each program and why, the store in 3D with the reason for each thing in it, and where
// capital may be needed. Tap the right side (or →) for the next, the left (or ←) for the one before; swipe works too.
// The same screen opens from a private link (app/present) for someone who isn't in the room.
type Slide =
  | { kind: "cover" } | { kind: "proposition" } | { kind: "board" } | { kind: "program"; id: string } | { kind: "ways"; id: string } | { kind: "case"; id: string; part?: CasePart } | { kind: "store"; id: string } | { kind: "capital" } | { kind: "end" }
  // A partner's link (lib/visionPartner): who GT3 is, what it serves, why it works for both, and the next steps.
  | { kind: "about" } | { kind: "menu" } | { kind: "value"; id: string } | { kind: "next" } | { kind: "pictures"; id: string };
const PILLAR_LINE: Record<Pillar, string> = {
  stillness: "Room to slow down.", light: "Daylight, and nothing to hide.", fuel: "Clean fuel — cold extracted, every ingredient named.", movement: "A reason to move, every day.",
};

/** Pitch: each case told in parts, one message a slide (the ask and return, cash and the scenarios, the risks, the evidence). */
function toldInParts(slides: Slide[], cases: Vision["cases"]): Slide[] {
  return slides.flatMap((x) => (x.kind === "case" && cases?.[x.id] ? caseParts(cases[x.id]).map((part) => ({ kind: "case" as const, id: x.id, part })) : [x]));
}

export default function Present({ vision, onExit, forWhom, exitLabel = "Done", initialMode = "pitch" }: { vision: Vision; onExit?: () => void; forWhom?: string | null; exitLabel?: string; initialMode?: PresentMode }) {
  const cols = useMemo(() => board(vision.programs), [vision.programs]);
  const asksOf = useCallback((id: string) => vision.asks.filter((a) => a.program_id === id), [vision.asks]);
  const partner = useMemo(() => isPartnerLink(vision), [vision]);
  // A partner sees the menu GT3 serves today — the public menu's own words (/api/menu, the Catalog; the code list's menu
  // when it can't be read), no prices: what's served, and for how much, is agreed with the partner.
  const [menu, setMenu] = useState<Section[] | null>(null);
  useEffect(() => {
    if (!partner) return;
    let live = true;
    fetch(apiUrl("/api/menu")).then((r) => r.json()).then((j: { items?: MenuRow[] | null }) => j.items?.length ? menuOf(j.items) : seedMenu())
      .catch(() => seedMenu()).then((d) => { if (live) setMenu(sectionsOf(d)); });
    return () => { live = false; };
  }, [partner]);
  const proposals = useMemo(() => vision.programs.filter((p) => vision.plans.some((x) => x.program_id === p.id)), [vision]);
  const running = useMemo(() => vision.programs.filter((p) => p.status === "live" && !vision.plans.some((x) => x.program_id === p.id)), [vision]);
  const base = useMemo<Slide[]>(() => {
    if (partner) {
      const out: Slide[] = [{ kind: "cover" }, { kind: "about" }, { kind: "menu" }];
      for (const p of proposals) {
        if (p.why) out.push({ kind: "value", id: p.id });
        out.push({ kind: "ways", id: p.id });
        // 0478: each option's pictures, in the options' order — what it could look like
        for (const pl of phases(vision.plans.filter((x) => x.program_id === p.id)).flatMap((x) => x.plans)) if (pl.images?.length) out.push({ kind: "pictures", id: pl.id });
      }
      for (const l of vision.layouts) if (l.items.length) out.push({ kind: "store", id: l.id });
      out.push({ kind: "next" });
      return out;
    }
    // IMS8 P12: the proposition straight after the cover, when the link holds anything to answer it with.
    const pr = { has: propositionHas(vision) };
    const out: Slide[] = [{ kind: "cover" }, ...(pr.has.sought || pr.has.uses || pr.has.terms || pr.has.milestones ? [{ kind: "proposition" as const }] : []), { kind: "board" }];
    const shownRooms = new Set<string>();
    for (const h of HORIZONS) for (const p of cols[h]) {
      if (h === "now" && !p.why) continue;
      out.push({ kind: "program", id: p.id });
      if (vision.plans.some((x) => x.program_id === p.id)) out.push({ kind: "ways", id: p.id });
      // Each plan with an approved case (its baseline — on a link, only where an owner chose to show it), in phase order.
      for (const pl of vision.plans.filter((x) => x.program_id === p.id).sort((a, b) => a.phase - b.phase || a.sort - b.sort)) if (vision.cases?.[pl.id]) out.push({ kind: "case", id: pl.id });
      const room = vision.layouts.find((l) => l.id === p.layout_id);
      if (room && room.items.length && !shownRooms.has(room.id)) { out.push({ kind: "store", id: room.id }); shownRooms.add(room.id); }
    }
    for (const l of vision.layouts) if (!shownRooms.has(l.id) && l.items.length) out.push({ kind: "store", id: l.id });
    if (vision.showAsks && vision.asks.length) out.push({ kind: "capital" });
    out.push({ kind: "end" });
    return out;
  }, [cols, vision, partner, proposals]);
  // IP1: three ways to show it. Pitch tells each case in parts, one message a slide; Explore and Diligence keep the case
  // whole on one slide (its levers, its drill-down). The modes appear only when there's a case to show.
  const [mode, setMode] = useState<PresentMode>(initialMode);
  const hasCase = base.some((x) => x.kind === "case");
  const slides = useMemo(() => (mode === "pitch" ? toldInParts(base, vision.cases) : base), [base, mode, vision.cases]);
  const [at, setAt] = useState(0);
  // Full screen (0478): any picture on the link, larger, with the ones before and after it a tap away.
  const allPictures = useMemo(() => vision.plans.flatMap((pl) => (pl.images ?? []).map((im) => ({ im, plan: pl.name }))), [vision.plans]);
  const [big, setBig] = useState<number | null>(null);
  const openBig = (im: PlanImage) => setBig(Math.max(0, allPictures.findIndex((x) => x.im.id === im.id && x.im.src === im.src)));
  const jumpTo = (want: (x: Slide) => boolean) => { const i = slides.findIndex(want); if (i >= 0) { setAt(i); setFocus(0); } };
  const [focus, setFocus] = useState(0);
  // No haptics on slides (IP1 — nothing decorative in front of a guest).
  const go = useCallback((d: number) => { setAt((i) => Math.max(0, Math.min(slides.length - 1, i + d))); setFocus(0); }, [slides.length]);
  // Changing the way keeps the place: the same slide (or the same case) in the other list.
  const switchTo = (m: PresentMode) => {
    if (m === mode) return;
    const cur = slides[at];
    const next = m === "pitch" ? toldInParts(base, vision.cases) : base;
    const same = (x: Slide) => x.kind === cur.kind && ("id" in x ? x.id : null) === ("id" in cur ? cur.id : null);
    const idx = next.findIndex(same);
    setMode(m); setAt(idx < 0 ? Math.min(at, next.length - 1) : idx); setFocus(0);
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.("input, select, textarea")) return; // a lever in Explore keeps its arrows
      if (big !== null) {
        const len = Math.max(1, allPictures.length);
        if (e.key === "Escape") setBig(null);
        else if (e.key === "ArrowRight") setBig((big + 1) % len);
        else if (e.key === "ArrowLeft") setBig((big - 1 + len) % len);
        e.preventDefault(); return;
      }
      if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") { e.preventDefault(); go(1); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); go(-1); }
      else if (e.key === "Escape" && onExit) onExit();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [go, onExit, big, allPictures.length]);

  const swipe = useRef<{ x: number; y: number } | null>(null);
  const s = slides[at];
  const total = askTotals(vision.asks);

  // Full screen means the window's: drawn at the top of the document, so no frame, stage or transformed parent around the
  // page (the desk's canvas, the phone frame on a desktop) can hold it in (R53 — on a desktop it was clipped to the frame).
  const mounted = useSyncExternalStore(noop, () => true, () => false);
  if (!mounted) return null;
  return createPortal(
    <div className="vp" role="dialog" aria-modal="true" aria-label="The plan, presented">
      <div className="vp-bar">
        {onExit ? <button type="button" className="btn-sec btn-sm" onClick={onExit}>{exitLabel}</button> : partner ? <span className="vp-brand">GT3 Performance Bar</span> : <span />}
        {partner ? (
          <div className="vp-prog vp-prog-nav" role="navigation" aria-label="Slides">{slides.map((_, i) => <button key={i} type="button" className={i <= at ? "on" : undefined} aria-label={`Slide ${i + 1} of ${slides.length}`} aria-current={i === at ? "step" : undefined} onClick={() => { setAt(i); setFocus(0); }} />)}</div>
        ) : <div className="vp-prog" aria-hidden="true">{slides.map((_, i) => <i key={i} className={i <= at ? "on" : undefined} />)}</div>}
        <span className="flex gap-2">
          <button type="button" className="btn-sec btn-sm" onClick={() => go(-1)} disabled={at === 0} aria-label="The one before">‹</button>
          <button type="button" className="btn-sec btn-sm" onClick={() => go(1)} disabled={at === slides.length - 1} aria-label="Next">›</button>
        </span>
      </div>
      {hasCase && (
        <div className="vp-modes" role="radiogroup" aria-label="How to show it">
          {PRESENT_MODES.map((m) => <button key={m} type="button" role="radio" aria-checked={mode === m} title={MODE_SAYS[m]} className={mode === m ? "on" : undefined} onClick={() => switchTo(m)}>{MODE_WORD[m]}</button>)}
        </div>
      )}
      {/* 0478: a partner's cover sits over its first picture, full bleed (dimmed; the cover says what the picture is) */}
      {partner && s.kind === "cover" && allPictures[0] && <div className="vp-hero" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element -- a picture carried inside the link (data: URL) */}
        <img src={allPictures[0].im.src} alt="" />
      </div>}
      <div className="vp-stage"
        onPointerDown={(e) => { swipe.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={(e) => {
          const st = swipe.current; swipe.current = null;
          if (!st || (e.target as HTMLElement).closest("canvas, button, a, input, label, summary, details, .vp-drill, .vp-explore, .vz-chart, .vz-cmp-wrap, .vp-month, .vp-scn, .vp-plan")) return;
          const dx = e.clientX - st.x;
          if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
          else if (Math.abs(dx) < 8 && Math.abs(e.clientY - st.y) < 8) go(e.clientX > window.innerWidth / 3 ? 1 : -1);
        }}>
        <div className="vp-slide" key={`${mode}:${at}`}>
          {s.kind === "cover" && partner && (() => {
            const p = proposals[0];
            const hero = allPictures[0]?.im;
            return (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element -- the brand's own wordmark (see the cover below) */}
                <img className="vp-mark" src="/gt3-pb-wordmark.png" width={440} height={248} alt="GT3 Performance Bar" />
                <p className="vp-eyebrow">{forWhom ? `A proposal prepared for ${forWhom}` : "A partnership proposal"}</p>
                <h1 className="vp-title">{p ? p.title : "Working together."}</h1>
                {p?.summary && <p className="vp-lede">{p.summary}</p>}
                <p className="vp-note">Proposals to talk through together — nothing here is agreed until both sides put it in writing.</p>
                {hero && <p className="vp-note vp-hero-label">Background: {IMAGE_KIND_WORD[hero.kind].toLowerCase()} — {hero.label}</p>}
              </>
            );
          })()}
          {s.kind === "about" && (
            <>
              <p className="vp-eyebrow">Who GT3 is</p>
              <h2 className="vp-title">Clean fuel. Every day. Everywhere people move.</h2>
              <p className="vp-lede">People want clean coffee, and they want it every day. Everything GT3 makes stands on four pillars — and says plainly what goes into the cup.</p>
              <div className="vp-pillars">{PILLARS.map((x) => <span key={x} className="vp-pillar"><i className={`pz-${x}`} />{PILLAR_WORD[x]} — {PILLAR_LINE[x]}</span>)}</div>
              {running.length > 0 && (
                <div className="vp-col">
                  <b>Running today</b>
                  {running.map((p) => <div key={p.id} className="vp-chip">{p.emoji ? `${p.emoji} ` : ""}{p.title}{p.summary && <div className="vp-chip-s">{p.summary}</div>}</div>)}
                </div>
              )}
            </>
          )}
          {s.kind === "menu" && (
            <>
              <p className="vp-eyebrow">What GT3 serves</p>
              <h2 className="vp-title">The menu.</h2>
              {!menu ? <p className="vp-lede">Opening the menu…</p> : (
                <div className="vp-menu grid grid-cols-1 min-[700px]:grid-cols-3 gap-4">
                  {menu.map((sec) => (
                    <div key={sec.line} className="vp-col">
                      <b>{sec.line}</b>
                      {sec.drinks.map((d) => <div key={d.slug} className="vp-chip">{d.name}{d.lines[0] && <div className="vp-chip-s">{d.lines[0]}</div>}</div>)}
                    </div>
                  ))}
                </div>
              )}
              <p className="vp-note">GT3&apos;s menu today. What&apos;s served in your space is chosen together.</p>
            </>
          )}
          {s.kind === "value" && (() => {
            const p = vision.programs.find((x) => x.id === s.id)!;
            return (
              <>
                <p className="vp-eyebrow">Why it works for both</p>
                <h2 className="vp-title">{p.emoji ? `${p.emoji} ` : ""}{p.title}</h2>
                {(() => {
                  // "For the partner: …" — a line led by a short label reads as its own card; anything else stays a paragraph.
                  const lines = p.why!.split(/\n+/).map((x) => x.trim()).filter(Boolean).map((x) => { const m = /^([^:]{2,40}):\s+(.+)$/.exec(x); return m ? { head: m[1], body: m[2] } : { head: null, body: x }; });
                  return lines.every((l) => l.head) ? (
                    <div className="vp-opts grid grid-cols-1 min-[900px]:grid-cols-3 gap-4">
                      {lines.map((l, i) => <div key={i} className="vp-opt"><span className="vp-opt-n">{l.head}</span><p>{l.body}</p></div>)}
                    </div>
                  ) : lines.map((l, i) => <p key={i} className="vp-lede">{l.head ? `${l.head}: ` : ""}{l.body}</p>);
                })()}
              </>
            );
          })()}
          {s.kind === "pictures" && (() => {
            const pl = vision.plans.find((x) => x.id === s.id)!;
            const opts = proposals.flatMap((p) => phases(vision.plans.filter((x) => x.program_id === p.id)).flatMap((x) => x.plans));
            const n = opts.findIndex((x) => x.id === pl.id) + 1;
            const ims = pl.images ?? [];
            return (
              <>
                <p className="vp-eyebrow">{n > 0 ? `Option ${n} · ` : ""}What it could look like</p>
                <h2 className="vp-title">{FORMAT[pl.format].mark} {pl.name}</h2>
                <div className={`vp-pics${ims.length === 2 ? " two" : ""}`}>
                  {ims.map((im, i) => (
                    <figure key={im.id} className="vp-pic">
                      <button type="button" onClick={() => openBig(im)} aria-label={`Full screen: ${im.caption ?? pl.name}`}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- a picture carried inside the link (data: URL) */}
                        <img src={im.src} alt={im.caption ?? pl.name} />
                        <span className="vp-pic-kind" data-kind={im.kind}>{IMAGE_KIND_WORD[im.kind]}</span>
                        <span className="vp-pic-full" aria-hidden="true">⤢</span>
                      </button>
                      <figcaption>{ims.length === 2 && <b>{i === 0 ? "First" : "Then"} · </b>}{im.caption}<span>{im.label}</span></figcaption>
                    </figure>
                  ))}
                </div>
              </>
            );
          })()}
          {s.kind === "next" && (() => {
            const shown = new Set(proposals.map((p) => p.id));
            const mine = new Set(vision.plans.filter((x) => shown.has(x.program_id)).map((x) => x.id));
            const next = vision.needs.filter((n) => mine.has(n.plan_id) && !n.done_on).sort((a, b) => (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999") || a.sort - b.sort)
              .filter((n, i, all) => all.findIndex((m) => m.label.trim().toLowerCase() === n.label.trim().toLowerCase()) === i);
            return (
              <>
                <p className="vp-eyebrow">Next steps</p>
                <h2 className="vp-title">Let&apos;s talk it through.</h2>
                {next.length > 0 && <ul className="vp-next">{next.map((n, i) => <li key={n.id ?? i}><span>{n.label}</span>{dueWords(n.due_on) && <b>by {dueWords(n.due_on)}</b>}</li>)}</ul>}
                <p className="vp-note">Proposals, not agreed terms: nothing here is a commitment until both sides agree it in writing.</p>
                {/* eslint-disable-next-line @next/next/no-img-element -- the brand's own wordmark */}
                <img className="vp-mark vp-mark-end" src="/gt3-pb-wordmark.png" width={440} height={248} alt="GT3 Performance Bar" />
              </>
            );
          })()}
          {s.kind === "cover" && !partner && (
            <>
              {/* IMS8 P6: the approved Performance Bar wordmark itself (public/gt3-pb-wordmark.png, white on transparent — the
                  brand's own pixels, never redrawn), on the presenter's dark room. */}
              {/* eslint-disable-next-line @next/next/no-img-element -- the brand's own wordmark, one fixed 440×248 file sized by CSS; the presenter is a portal */}
              <img className="vp-mark" src="/gt3-pb-wordmark.png" width={440} height={248} alt="GT3 Performance Bar" />
              {forWhom && <p className="vp-eyebrow">For {forWhom}</p>}
              <h1 className="vp-title">What&apos;s next.</h1>
              <p className="vp-lede">People want clean coffee, and they want it every day. Everything we build stands on four pillars — and says plainly what goes into the cup.</p>
              <div className="vp-pillars">{PILLARS.map((p) => <span key={p} className="vp-pillar"><i className={`pz-${p}`} />{PILLAR_WORD[p]}</span>)}</div>
            </>
          )}
          {s.kind === "proposition" && <Proposition vision={vision} />}
          {s.kind === "board" && (
            <>
              <p className="vp-eyebrow">The roadmap</p>
              <h2 className="vp-title">Now. Next. Later.</h2>
              <div className="vp-cols grid-cols-1 min-[700px]:grid-cols-3">
                {HORIZONS.map((h) => (
                  <div key={h} className="vp-col">
                    <b>{HORIZON_WORD[h]}</b>
                    {cols[h].map((p) => <div key={p.id} className="vp-chip">{p.emoji ? `${p.emoji} ` : ""}{p.title}</div>)}
                  </div>
                ))}
              </div>
            </>
          )}
          {s.kind === "program" && (() => {
            const p = vision.programs.find((x) => x.id === s.id)!;
            const asks = asksOf(p.id), t = askTotals(asks);
            const when = whenWords(p.start_on, p.target_on);
            return (
              <>
                <p className="vp-eyebrow">{HORIZON_WORD[p.horizon]} · {p.lane}{when ? ` · ${when}` : ""}</p>
                <h2 className="vp-title">{p.emoji ? `${p.emoji} ` : ""}{p.title}</h2>
                {p.summary && <p className="vp-lede">{p.summary}</p>}
                {p.why && <p className="vp-lede">{p.why}</p>}
                {p.pillars.length > 0 && <div className="vp-pillars">{p.pillars.map((x) => <span key={x} className="vp-pillar"><i className={`pz-${x}`} />{PILLAR_WORD[x]} — {PILLAR_LINE[x]}</span>)}</div>}
                {vision.showAsks && asks.length > 0 && (
                  <div>
                    <p className="vp-eyebrow">{t.total > 0 ? `Where capital helps · ${shortMoney(t.total)}` : t.unset > 0 ? "Partners wanted · being priced" : "No capital needed"}</p>
                    {asks.map((a, i) => (
                      <div key={i} className="vp-ask"><span>{a.label}</span><b>{askWord(a.amount_cents)}</b><span>{ASK_WORD[a.state]}{a.note ? ` · ${a.note}` : ""}</span></div>
                    ))}
                  </div>
                )}
                {(() => {
                  // IMS8 P6: what comes next, from the plans' own open needs (only those the link was given), soonest first.
                  const mine = new Set(vision.plans.filter((x) => x.program_id === p.id).map((x) => x.id));
                  // Every one of them: the first four, and the rest on asking — never cut without being counted.
                  const next = vision.needs.filter((n) => mine.has(n.plan_id) && !n.done_on).sort((a, b) => (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999") || a.sort - b.sort);
                  return next.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <p className="vp-eyebrow">Next steps · {next.length}</p>
                      <ul className="vp-next"><More items={next} first={4} word={next.length - 4 === 1 ? "step" : "steps"} render={(n, i) => <li key={n.id ?? i}><span>{n.label}</span>{dueWords(n.due_on) && <b>by {dueWords(n.due_on)}</b>}</li>} /></ul>
                    </div>
                  );
                })()}
              </>
            );
          })()}
          {s.kind === "ways" && (() => {
            const p = vision.programs.find((x) => x.id === s.id)!;
            const steps = phases(vision.plans.filter((x) => x.program_id === p.id));
            if (partner) {
              const opts = steps.flatMap((x) => x.plans);
              return (
                <>
                  <p className="vp-eyebrow">Ways to work together</p>
                  <h2 className="vp-title">{optionsWord(opts.length)}</h2>
                  <p className="vp-lede">{opts.length > 1 ? "Each can stand on its own. They're starting points to talk through, not offers." : "A starting point to talk through, not an offer."}</p>
                  <div className="vp-opts grid grid-cols-1 min-[900px]:grid-cols-3 gap-4">
                    {opts.map((pl, i) => (
                      <div key={pl.id} className="vp-opt">
                        {pl.images?.[0] && (
                          <button type="button" className="vp-opt-pic" onClick={() => jumpTo((x) => x.kind === "pictures" && x.id === pl.id)} aria-label={`See ${pl.name}`}>
                            {/* eslint-disable-next-line @next/next/no-img-element -- a picture carried inside the link (data: URL) */}
                            <img src={pl.images[0].src} alt="" />
                            <span>{IMAGE_KIND_WORD[pl.images[0].kind]}</span>
                          </button>
                        )}
                        <span className="vp-opt-n">Option {i + 1}</span>
                        <h3>{FORMAT[pl.format].mark} {pl.name}</h3>
                        {pl.summary && <p>{pl.summary}</p>}
                        {pl.gate && <p className="vp-opt-gate"><b>Starts when</b> {pl.gate}</p>}
                      </div>
                    ))}
                  </div>
                </>
              );
            }
            return (
              <>
                <p className="vp-eyebrow">{p.title} · the ways in</p>
                <h2 className="vp-title">Step by step.</h2>
                <p className="vp-lede">Each step earns the next: start small, and build the full room once demand is proven.</p>
                <div className="vp-steps grid-cols-1 min-[700px]:grid-cols-none min-[700px]:grid-flow-col min-[700px]:auto-cols-fr">
                  {steps.map(({ phase, plans: ps }) => (
                    <div key={phase} className="vp-col">
                      <b>Phase {phase}</b>
                      {ps.map((pl) => (
                        <div key={pl.id} className="vp-chip">
                          <div>{FORMAT[pl.format].mark} {pl.name}</div>
                          <div className="vp-chip-s">{[FORMAT[pl.format].name !== pl.name ? FORMAT[pl.format].name : null, pl.sqft ? `${pl.sqft.toLocaleString("en-US")} sq ft` : null, pl.deal !== "tbd" ? DEAL_WORD[pl.deal] : null].filter(Boolean).join(" · ") || "Size and deal to be set"}</div>
                          {/* 2026-12-15: the plan's own words — who does what — belong on the pitch: without them a partner saw a
                              format and a gate but not the proposal itself. */}
                          {pl.summary && <div className="vp-chip-s">{pl.summary}</div>}
                          {pl.gate && <div className="vp-chip-s"><b>Goes when</b> {pl.gate}</div>}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </>
            );
          })()}
          {s.kind === "case" && (() => {
            const pl = vision.plans.find((x) => x.id === s.id)!;
            return <CaseSlide key={`${s.id}:${mode}`} plan={pl} c={vision.cases![s.id]} room={vision.layouts.find((l) => l.id === pl.layout_id) ?? null} part={mode === "pitch" ? s.part : "all"} mode={mode} />;
          })()}
          {s.kind === "store" && (() => {
            const l = vision.layouts.find((x) => x.id === s.id)!;
            // the options this room is drawn for, named on its slide (a partner's link: which way in they're looking at)
            const usedBy = vision.plans.filter((x) => x.layout_id === l.id).map((x) => x.name);
            return <TourSlide layout={l} focus={focus} setFocus={setFocus} usedBy={partner ? usedBy : []} />;
          })()}
          {s.kind === "capital" && (
            <>
              <p className="vp-eyebrow">Where we need capital</p>
              <div className="vp-big">{total.total > 0 ? shortMoney(total.total) : total.unset > 0 ? "Partners wanted" : "No capital needed"}</div>
              <CapitalBar t={total} dark />
              {vision.programs.filter((p) => asksOf(p.id).length).map((p) => {
                const t = askTotals(asksOf(p.id));
                return <div key={p.id} className="vp-ask"><span>{p.emoji ? `${p.emoji} ` : ""}{p.title}</span><b>{t.total ? shortMoney(t.total) : t.unset ? "Being priced" : "None needed"}</b><span>{t.open ? `${shortMoney(t.open)} open` : t.total ? "Fully committed" : t.unset ? "Amounts being set" : "Nothing to raise"}</span></div>;
              })}
            </>
          )}
          {s.kind === "end" && (
            <>
              <p className="vp-eyebrow">GT3 Performance Bar</p>
              <h2 className="vp-title">Clean fuel. Every day. Everywhere people move.</h2>
              <p className="vp-lede">Questions welcome. The plan changes as we learn.</p>
            </>
          )}
        </div>
      </div>
      {/* IP1.4: said once, on the first slide — on a phone the line took room under every slide after it. */}
      {big !== null && allPictures[big] && (
        <div className="vp-lb" role="dialog" aria-modal="true" aria-label="Picture, full screen" onClick={() => setBig(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a picture carried inside the link (data: URL) */}
          <img src={allPictures[big].im.src} alt={allPictures[big].im.caption ?? allPictures[big].plan} onClick={(e) => e.stopPropagation()} />
          <div className="vp-lb-bar" onClick={(e) => e.stopPropagation()}>
            <span><b>{IMAGE_KIND_WORD[allPictures[big].im.kind]}</b> · {allPictures[big].plan}{allPictures[big].im.caption ? ` — ${allPictures[big].im.caption}` : ""}<em>{allPictures[big].im.label}</em></span>
            <span className="flex gap-2">
              {allPictures.length > 1 && <button type="button" className="btn-sec btn-sm" aria-label="The picture before" onClick={() => setBig((big - 1 + allPictures.length) % allPictures.length)}>‹</button>}
              {allPictures.length > 1 && <button type="button" className="btn-sec btn-sm" aria-label="The next picture" onClick={() => setBig((big + 1) % allPictures.length)}>›</button>}
              <button type="button" className="btn-sec btn-sm" onClick={() => setBig(null)}>Close</button>
            </span>
          </div>
        </div>
      )}
      {at === 0 && <p className="vp-tap">Tap or swipe · ← → on a keyboard</p>}
    </div>,
    document.body,
  );
}
const noop = () => () => {};
/** A room drawn before its space was measured is named so: "Illustrative — …" (or "Illustrative: …"). */
const upFirst = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
const ILLUSTRATIVE = /^illustrative\b\s*[—:–-]?\s*/i;

// The store, on its slide: the reason for each thing in it, one at a time — and, a tap away, the room with guests moving
// through it, the way it would run on a busy morning.
function TourSlide({ layout: l, focus, setFocus, usedBy = [] }: { layout: Layout; focus: number; setFocus: (f: (n: number) => number) => void; usedBy?: string[] }) {
  const [flowOn, setFlowOn] = useState(false);
  const [perHour, setPerHour] = useState(60);
  const [speed, setSpeed] = useState<Speed>(30);
  const flow = useFlow(l, flowOn, perHour, speed);
  const figures = useMemo(() => figuresOf(flow), [flow]);
  const tour = l.items.filter((i) => i.why);
  const cur = flowOn ? undefined : tour[focus % Math.max(1, tour.length)];
  const sqft = Math.round((l.width_in * l.depth_in) / 144);
  const illustrative = ILLUSTRATIVE.test(l.name);
  // IMS8 P6: the room in 3D, or its own plan drawn to scale — the same geometry, the Studio's renderer, read-only.
  const [view, setView] = useState<"3d" | "plan">("3d");
  return (
    <>
      {/* 2026-12-15: a room named "Illustrative …" was drawn before the space was measured (a concept for a partner's café):
          it says so, and states no square footage — its size is a placeholder, not the partner's room. */}
      <p className="vp-eyebrow">{illustrative ? "Illustrative layout · not measured" : `The room · ${sqft.toLocaleString()} sq ft`}{usedBy.length ? ` · ${usedBy.join(" · ")}` : ""}</p>
      <h2 className="vp-title">{illustrative ? upFirst(l.name.replace(ILLUSTRATIVE, "")) || l.name : l.name}</h2>
      {illustrative && <p className="vp-note">Drawn to show the idea, not the actual space: sizes and positions are placeholders until the space is measured.</p>}
      <div className="vp-modes self-start" role="radiogroup" aria-label="How to see the room">
        <button type="button" role="radio" aria-checked={view === "3d"} className={view === "3d" ? "on" : undefined} onClick={() => setView("3d")}>In 3D</button>
        <button type="button" role="radio" aria-checked={view === "plan"} className={view === "plan" ? "on" : undefined} onClick={() => setView("plan")}>The plan, to scale</button>
      </div>
      <div className="vp-tour grid-cols-1 min-[860px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        {view === "plan" ? <RoomToScale layout={l} /> : <Store3D layout={l} selected={cur?.id ?? null} focus={cur?.id ?? null} spin={!cur} figures={figures} heat={flow?.heat} label={`${l.name}, in 3D`} />}
        <div className="vp-why" key={cur?.id ?? "flow"}>
          {cur && (
            <>
              <p className="vp-eyebrow">{focus % tour.length + 1} of {tour.length}</p>
              <h3>{cur.label || kindOf(cur.kind).name}</h3>
              <p>{cur.why}</p>
              {cur.pillars.length > 0 && <div className="vp-pillars">{cur.pillars.map((x) => <span key={x} className="vp-pillar"><i className={`pz-${x}`} />{PILLAR_WORD[x]}</span>)}</div>}
              <span className="flex gap-2 mt-2">
                <button type="button" className="k-chip" onClick={() => setFocus((f) => (f - 1 + tour.length) % tour.length)}>‹ Before</button>
                <button type="button" className="k-chip" onClick={() => setFocus((f) => (f + 1) % tour.length)}>The next thing ›</button>
              </span>
            </>
          )}
          {flowOn && (
            <>
              <p className="vp-eyebrow">A busy morning · {perHour} guests an hour</p>
              <h3>The flow</h3>
              <p>In the door, a turn at the counter, a pour at the taps — then a seat, or a bottle and back out moving.</p>
            </>
          )}
          {/* an illustrative room runs no guest flow: guests an hour is a capacity claim its placeholder size can't support */}
          {!illustrative && <div className="mt-2">
            <FlowBar compact on={flowOn} onToggle={() => setFlowOn((o) => !o)} perHour={perHour} onPerHour={setPerHour} speed={speed} onSpeed={setSpeed} frame={flow} />
          </div>}
        </div>
      </div>
    </>
  );
}

