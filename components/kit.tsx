"use client";

import type { ReactNode } from "react";
import Gt3Mark from "@/components/Gt3Mark";
import Link from "next/link";

// ============================================================
// KIT — Customer Design System v1 (2026-07-14). The app-wide
// standard: every screen is built from these primitives.
//   Masthead      one identity zone; eyebrow = CONTEXT LABEL
//                 only — never a slogan, never a date
//   SectionHeader mono label + italic annotation + hairline
//   InfoRow       lead · body · trailing — a stop and an event
//                 are the same row; only the trailing changes
//   ClosingBeat   every page ends on purpose (mark + sig)
//   Columns       two columns on the desk (a wide screen in
//                 landscape), one everywhere else, in order
//   Segmented, IconButton — the kit's controls, in
//                 components/controls.tsx (a file of their own so
//                 a page that shows none carries none of their code)
//   LiveBadge     THE live indicator (2026-12-16): the breathing
//                 green dot (.livedot, rule 21) and the word "Live".
//                 Nothing else says live — no "LIVE" count, no red
//                 tag, no emoji (css.audit ONE LIVE). Whether a thing
//                 IS live is lib/eventLive's question, never a column.
//   MetricStrip   (components/CrewKpis' KpiStrip) one compact row of
//                 numbers: the value at 22, its words under it, up to
//                 four across a phone — never a 2×2 wall of cards.
// Pills are the kit's too (2026-10-07): .k-count beside words,
// .k-badge on an icon — app/globals.css "PILLS, ONE KIT".
// Buttons are CSS-only tiers: btn-pri (max ONE per screen),
// btn-sec, btn-ter. EmptyState stays its own component: use it
// for a screen's primary "nothing to do" moment (My Day, Team,
// Inbox) — an editorial message beats a blank gap. Dense crew/
// operator boards may still render nothing on an empty list ON
// PURPOSE — a feed you check often (alerts strip, task pointer,
// notes, incident log) says nothing when there's nothing: that's
// the deliberate "silence is the signal" exception, not a gap.
// ============================================================

// eyebrow takes ReactNode (not just string), same reason as SectionHeader's label/annotation below —
// so a caller can pass an EditableCopy element (Craft page's eyebrow is owner-editable copy).
// The masthead's eyebrow names the screen: it is the screen's large title (data-large-title, 2026-10-08) —
// once it has scrolled away, the title bar (components/TitleBar) keeps the screen's name at the top. With
// no eyebrow, the masthead itself is.
export function Masthead({ eyebrow, live = false, right, tone = "dark" }: { eyebrow?: ReactNode; live?: boolean; right?: ReactNode; tone?: "dark" | "light" }) {
  return (
    <>
      <header className={`k-mast${tone === "light" ? " k-mast-light" : ""}`} data-large-title={eyebrow ? undefined : true}>
        <div className="k-lock">
          <Gt3Mark tone="cream" />
          <span className="k-pb">Performance Bar</span>
        </div>
        {right}
      </header>
      {eyebrow && (
        <div className={`k-eyb k-page-eyb${live ? " live" : ""}`} data-large-title>
          {live && <span className="livedot" />}
          {eyebrow}
        </div>
      )}
    </>
  );
}

// label/annotation take ReactNode (not just string) so a caller can pass an EditableCopy element
// in place of a plain string — every existing caller passes a plain string today, which is still
// valid ReactNode, so this is purely additive. Nothing inside this component does string-specific
// work on either prop (no .length, no concatenation) — both are only ever interpolated into JSX.
export function SectionHeader({ label, annotation, right, id }: { label: ReactNode; annotation?: ReactNode; right?: ReactNode; id?: string }) {
  return (
    <div className="k-sec" id={id}>
      <span className="k-sec-lbl">
        {/* Real heading (was a span) — this one component backs every section title app-wide, so it was
            the single highest-leverage a11y gap: screen-reader users had no heading outline anywhere.
            h2 is correct under AppShell's one-per-route h1 (see H1_SKIP); annotation stays outside the
            heading's accessible name since it's supplementary, not part of the label. */}
        <h2 className="l">{label}</h2>
        {annotation && <span className="a">{annotation}</span>}
      </span>
      {right && <span className="k-sec-r">{right}</span>}
    </div>
  );
}

// TWO COLUMNS ON THE DESK (2026-10-09, redesign 5, approved). On a wide screen in landscape the console and
// /office lay a section's groups in two columns, arranged by hand: <Columns><Column>…</Column><Column>…</Column>
// </Columns>. Anywhere else — a phone, an iPad held upright, the frame — neither is a box at all (display:
// contents, app/tailwind.css desk-cols), so the page is the one column it always was, in the order it is written:
// the first column's groups, then the second's. Write them in the order a phone reads them, and split where the
// desk reads best side by side; a group that wants the full width (a calendar, a strip of numbers) stands
// outside the Columns, above or between them.
export function Columns({ children }: { children: ReactNode }) {
  return <div className="desk-cols">{children}</div>;
}
export function Column({ children }: { children: ReactNode }) {
  return <div className="desk-col">{children}</div>;
}

// One row for anything scheduled or listed. `lead` is the mono context column
// (day over date, or a label); `sub` is the Fraunces-italic second line.
export function InfoRow({ lead, leadSub, name, nameExtra, sub, meta, trailing, live = false, onClick, bodyClick, ariaLabel, expanded }: {
  lead?: string; leadSub?: string;
  name: ReactNode; nameExtra?: ReactNode; sub?: ReactNode; meta?: ReactNode;
  trailing?: ReactNode; live?: boolean;
  /** whole row is one button (use when the trailing slot is NOT interactive) */
  onClick?: () => void;
  /** only the body zone is tappable (use when the trailing slot holds its own button) */
  bodyClick?: () => void;
  ariaLabel?: string; expanded?: boolean;
}) {
  const cls = `k-row${live ? " now" : ""}${onClick ? " tap" : ""}`;
  const bodyProps = bodyClick
    ? {
        role: "button" as const, tabIndex: 0, "aria-expanded": expanded, "aria-label": ariaLabel,
        onClick: bodyClick,
        onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); bodyClick(); } },
        style: { cursor: "pointer" as const },
      }
    : {};
  const body = (
    <>
      {(lead || leadSub) && (
        <div className="k-lead">{lead}{leadSub && <b>{leadSub}</b>}</div>
      )}
      <div className="k-bd" {...bodyProps}>
        <div className="k-nm">{name}{live && <LiveBadge />}{nameExtra}</div>
        {sub && <div className="k-rsub">{sub}</div>}
        {meta && <div className="k-meta">{meta}</div>}
      </div>
      {trailing && <div className="k-tr">{trailing}</div>}
    </>
  );
  if (onClick) {
    return (
      <button type="button" className={cls} onClick={onClick} aria-label={ariaLabel} aria-expanded={expanded}>
        {body}
      </button>
    );
  }
  return <div className={cls}>{body}</div>;
}

export function ClosingBeat() {
  return (
    <div className="k-beat">
      <div className="rule" />
      <Gt3Mark tone="cream" />
      <div className="sig">Carolinas, Georgia</div>
      {/* the legal footer (2026-08-01 enterprise round P5) — quiet, but present on every page. Links that move
          within the app (2026-10-08): a plain <a> loaded the whole site again for a page of text, and lost Back's
          name for where it came from (lib/appHistory). */}
      <div className="k-legal"><Link href="/privacy">Privacy</Link><span aria-hidden> · </span><Link href="/terms">Terms</Link></div>
    </div>
  );
}

// THE LIVE INDICATOR — one, everywhere (2026-12-16, the readiness round). The readiness screen said live three ways at
// once (a red "LIVE" count by the title, a red dot-and-word tag on the card, "· LIVE" in the task line) and the kit a
// fourth (a green mono tag in InfoRow). It is this now: the breathing dot and the word. `dot` alone, where a row has no
// room for the word, keeps the word for a screen reader.
export function LiveBadge({ dot = false, label = "Live" }: { dot?: boolean; label?: string }) {
  return (
    <span className={`k-live${dot ? " dot" : ""}`} data-live>
      <span className="livedot" aria-hidden />
      {dot ? <span className="sr-only">{label}</span> : label}
    </span>
  );
}
