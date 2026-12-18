"use client";
// THE DESIGN'S WORDS, OVER THE PICTURE (the Design Studio, 2026-12-16). Signs and menu text are drawn as vector text
// on top of the view — never painted into it — so they stay editable, sharp at any size, and a picture saved from the
// design carries none of them (lib/designStudio/publish sends them as the picture's caption, as text).
import type { Sign } from "@/lib/designStudio/model";

export default function SignOverlay({ signs }: { signs: readonly Sign[] }) {
  if (!signs.length) return null;
  const main = signs.find((s) => s.surface !== "menu_board") ?? null;
  const menus = signs.filter((s) => s.surface === "menu_board");
  const rest = signs.filter((s) => s !== main && s.surface !== "menu_board");
  return (
    <div className="ds-signs" aria-label="Signs in this design">
      {main && (
        <svg className="ds-sign-main" viewBox="0 0 400 64" role="img" aria-label={`${main.text}${main.tagline ? ` — ${main.tagline}` : ""}`}>
          <rect x="1" y="1" width="398" height="62" rx="6" className="ds-sign-plate" />
          <text x="200" y={main.tagline ? 30 : 39} textAnchor="middle" className="ds-sign-t" textLength={main.text.length > 22 ? 370 : undefined} lengthAdjust="spacingAndGlyphs">{main.text}</text>
          {main.tagline && <text x="200" y="51" textAnchor="middle" className="ds-sign-s">{main.tagline}</text>}
        </svg>
      )}
      {menus.map((m) => {
        const lines = m.lines ?? [];
        const h = 34 + lines.length * 18;
        return (
          <svg key={m.id} className="ds-sign-menu" viewBox={`0 0 200 ${h}`} role="img" aria-label={`${m.text}: ${lines.join(", ")}`}>
            <rect x="1" y="1" width="198" height={h - 2} rx="6" className="ds-sign-plate" />
            <text x="12" y="24" className="ds-sign-mh">{m.text}</text>
            {lines.map((l, i) => <text key={i} x="12" y={44 + i * 18} className="ds-sign-ml">{l}</text>)}
          </svg>
        );
      })}
      {rest.length > 0 && (
        <div className="ds-sign-rest">
          {rest.map((s) => <span key={s.id} className="ds-sign-chip">{s.text}</span>)}
        </div>
      )}
    </div>
  );
}
