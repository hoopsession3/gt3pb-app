// A PARTNER'S LINK (2026-12-15, a café partner's proposal). A link that asks for no money — no asks shown, no money case —
// and whose plans are all partnership-shaped (a partnership, a revenue share, a license fee, none, or a deal still to be
// set) is a proposal to a business partner, not a pitch to an investor. The presenter tells it as one: who GT3 is, what it
// serves, why it works for both, the options, and the next steps — no roadmap, no "being funded", no internal board.
// Decided only from what the link holds, so the owner's preview and the partner's link always tell it the same way.
import type { Vision } from "./visionRead";

const PARTNER_DEALS: ReadonlySet<string> = new Set(["tbd", "partnership", "rev_share", "license_fee", "none"]);

export function isPartnerLink(v: Pick<Vision, "plans" | "asks" | "showAsks" | "cases">): boolean {
  if (!v.plans.length) return false;
  if (v.showAsks && v.asks.length) return false;
  if (v.cases && Object.keys(v.cases).length) return false;
  return v.plans.every((p) => PARTNER_DEALS.has(p.deal));
}

const COUNT = ["No", "One", "Two", "Three", "Four", "Five", "Six"];
/** "Three options." — counted in words up to six, then in digits. */
export const optionsWord = (n: number): string => `${COUNT[n] ?? n} option${n === 1 ? "" : "s"}.`;
