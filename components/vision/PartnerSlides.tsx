"use client";

// A PARTNER'S DECK (lib/visionPartner, 0478) — the slides only a partner's link shows: who GT3 is, the menu, why it works
// for both, each option and its pictures, the next steps, and a picture full screen. Kept out of the presenter's first
// load (components/vision/Present.tsx loads it with next/dynamic only when the link is a partner's), so an investor's
// link, a room's walk-through and the desk's own presenter carry none of it — with its own styles (partner.css).
import "./partner.css";
import { PILLARS, PILLAR_WORD, type Pillar } from "@/lib/vision";
import type { Vision } from "@/lib/visionRead";
import { FORMAT, IMAGE_KIND_WORD, phases, type PlanImage } from "@/lib/visionPlans";
import { optionsWord } from "@/lib/visionPartner";
import { apiUrl } from "@/lib/native";
import { menuOf, sectionsOf, seedMenu, type MenuRow, type Section } from "@/lib/drinks";
import { useEffect, useState } from "react";

type Program = Vision["programs"][number];
export type PartnerKind = "cover" | "about" | "menu" | "value" | "pictures" | "next" | "ways";
export type Picture = { im: PlanImage; plan: string };

// The menu GT3 serves today — the public menu's own words (/api/menu, the Catalog; the code list's menu when it can't be
// read), no prices: what's served, and for how much, is agreed with the partner. Asked for once, when this deck first draws
// (on its cover), so it's there by the menu slide.
let menuAsk: Promise<Section[]> | null = null;
const askMenu = () => (menuAsk ??= fetch(apiUrl("/api/menu")).then((r) => r.json()).then((j: { items?: MenuRow[] | null }) => (j.items?.length ? menuOf(j.items) : seedMenu()))
  .catch(() => seedMenu()).then((d) => sectionsOf(d)));
function useMenu() {
  const [menu, setMenu] = useState<Section[] | null>(null);
  useEffect(() => { let live = true; askMenu().then((m) => { if (live) setMenu(m); }); return () => { live = false; }; }, []);
  return menu;
}

export default function PartnerSlide({ s, vision, forWhom, proposals, running, allPictures, openBig, jumpToPictures, dueWords, pillarLine }: {
  s: { kind: PartnerKind; id?: string }; vision: Vision; forWhom?: string | null; proposals: Program[]; running: Program[];
  allPictures: Picture[]; openBig: (im: PlanImage) => void; jumpToPictures: (planId: string) => void;
  dueWords: (d: string | null) => string | null; pillarLine: Record<Pillar, string>;
}) {
  const menu = useMenu();
  const PILLAR_LINE = pillarLine;
  if (s.kind === "ways") {
    const p = vision.programs.find((x) => x.id === s.id)!;
    const steps = phases(vision.plans.filter((x) => x.program_id === p.id));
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
                <button type="button" className="vp-opt-pic" onClick={() => jumpToPictures(pl.id)} aria-label={`See ${pl.name}`}>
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
      {s.kind === "cover" && (() => {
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
    </>
  );
}

/** The partner's cover over its first picture, full bleed (dimmed; the cover says what the picture is). */
export function PartnerHero({ src }: { src: string }) {
  return (
    <div className="vp-hero" aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- a picture carried inside the link (data: URL) */}
      <img src={src} alt="" />
    </div>
  );
}

/** Full screen (0478): any picture on the link, larger, with the ones before and after it a tap away. */
export function PartnerLightbox({ pics, big, setBig }: { pics: Picture[]; big: number; setBig: (n: number | null) => void }) {
  if (!pics[big]) return null;
  return (
    <div className="vp-lb" role="dialog" aria-modal="true" aria-label="Picture, full screen" onClick={() => setBig(null)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a picture carried inside the link (data: URL) */}
      <img src={pics[big].im.src} alt={pics[big].im.caption ?? pics[big].plan} onClick={(e) => e.stopPropagation()} />
      <div className="vp-lb-bar" onClick={(e) => e.stopPropagation()}>
        <span><b>{IMAGE_KIND_WORD[pics[big].im.kind]}</b> · {pics[big].plan}{pics[big].im.caption ? ` — ${pics[big].im.caption}` : ""}<em>{pics[big].im.label}</em></span>
        <span className="flex gap-2">
          {pics.length > 1 && <button type="button" className="btn-sec btn-sm" aria-label="The picture before" onClick={() => setBig((big - 1 + pics.length) % pics.length)}>‹</button>}
          {pics.length > 1 && <button type="button" className="btn-sec btn-sm" aria-label="The next picture" onClick={() => setBig((big + 1) % pics.length)}>›</button>}
          <button type="button" className="btn-sec btn-sm" onClick={() => setBig(null)}>Close</button>
        </span>
      </div>
    </div>
  );
}
