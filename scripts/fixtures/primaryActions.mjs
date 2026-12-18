// ONE PRIMARY A REGION (DUO rule 45; docs/DESIGN-STANDARD.md rule 29: "btn-pri, max ONE per screen") — a reusable check,
// run on the painted page by scripts/smoke.console.mjs (every console section and vision visit) and scripts/smoke.ui.mjs
// (every customer route). A primary is the kit's filled button (.btn-pri — components/Button kind="primary"), visible and
// enabled. A REGION is what a person reads as one place: an open sheet or dialog, a <form>, a panel (.mpanel), a card
// section (<section>), a block a screen names as one ([data-region] — a card of its own, the studio), else the screen. Two primaries in one region is two answers to "what do I do here?".
// Returns the regions that break it: [{ region, n, words }].
export const PRIMARIES = () => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !el.closest("[inert], [aria-hidden=true]"); };
  const regionOf = (el) => el.closest("[role=dialog], .sheet2, form, .mpanel, [data-region], section") ?? document.body;
  const label = (el) => {
    if (el === document.body) return "the screen";
    const name = el.getAttribute("aria-label") || el.getAttribute("data-region") || el.querySelector("h1, h2, h3, .mpanel-h, legend")?.textContent || el.className || el.tagName;
    return `${el.tagName.toLowerCase()} "${String(name).trim().replace(/\s+/g, " ").slice(0, 50)}"`;
  };
  const byRegion = new Map();
  for (const b of document.querySelectorAll(".btn-pri")) {
    if (!vis(b) || b.disabled || b.getAttribute("aria-disabled") === "true") continue;
    const r = regionOf(b);
    byRegion.set(r, [...(byRegion.get(r) ?? []), (b.textContent || b.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 30)]);
  }
  return [...byRegion].filter(([, w]) => w.length > 1).map(([r, w]) => ({ region: label(r), n: w.length, words: w }));
};
