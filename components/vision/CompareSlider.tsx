"use client";
// BEFORE AND AFTER, ON ONE SLIDER (the Design Studio, 2026-12-16). Two views of the same frame — a customer's photo and
// the design, or one revision and another — stacked, the "after" cut at the slider. The slider is a real range input
// (arrow keys, VoiceOver's adjustable), and dragging anywhere on the frame moves it too.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export type Side = { label: string; tag?: string; node: ReactNode };
export default function CompareSlider({ before, after }: { before: Side; after: Side }) {
  const [at, setAt] = useState(50);
  const box = useRef<HTMLDivElement | null>(null);
  const drag = useRef(false);
  // Where the cut is, as a custom property on the frame (the layer and the rule read it; no style object).
  useLayoutEffect(() => { box.current?.style.setProperty("--at", `${at}%`); }, [at]);
  const follow = (x: number) => { const r = box.current?.getBoundingClientRect(); if (r && r.width > 0) setAt(Math.round(Math.min(100, Math.max(0, ((x - r.left) / r.width) * 100)))); };
  return (
    <div className="ds-cmp">
      <div ref={box} className="ds-cmp-frame"
        onPointerDown={(e) => { drag.current = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); follow(e.clientX); }}
        onPointerMove={(e) => { if (drag.current) follow(e.clientX); }}
        onPointerUp={() => { drag.current = false; }} onPointerCancel={() => { drag.current = false; }}>
        <div className="ds-cmp-layer" aria-hidden={at >= 100}>{before.node}</div>
        <div className="ds-cmp-layer after" aria-hidden={at <= 0}>{after.node}</div>
        <div className="ds-cmp-rule" aria-hidden><span className="ds-cmp-knob">‹ ›</span></div>
        <span className="ds-cmp-tag l">{before.label}{before.tag ? <em> · {before.tag}</em> : null}</span>
        <span className="ds-cmp-tag r">{after.label}{after.tag ? <em> · {after.tag}</em> : null}</span>
      </div>
      <input type="range" min={0} max={100} value={at} onChange={(e) => setAt(Number(e.target.value))} className="ds-cmp-range"
        aria-label={`Compare: ${before.label} on the left, ${after.label} on the right`} aria-valuetext={`${at}% ${before.label}`} />
    </div>
  );
}
