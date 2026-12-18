// THE PIPELINE'S STAGES (0485, 2026-12-17). The Playbook's enum (0265: lead → warm → sampled → pilot → live → expand,
// + lost) could carry a cooler account from first visit to restock, but not a commercial proposal: there was no place
// for discovery, a solution being shaped, a proposal on the table, a negotiation or a signed agreement. 0485 widens it
// — the pursuit gets the deal's own steps, and live/expand stay the operating book after a launch:
//
//   lead → engagement → discovery → solution → proposal_sent → negotiation → agreement → launch → live → expand  (+ lost)
//
// Existing rows moved once, by meaning: warm (talking) → engagement, sampled (tasted, learning) → discovery, pilot (a
// trial on site) → launch. The database maps the three old words the same way on every write (0485's trigger), so an
// app that still says "warm" during a deploy lands where this one would. Pure: no I/O.

export const STAGES = [
  { key: "lead", label: "Lead", short: "Lead" },
  { key: "engagement", label: "Initial engagement", short: "Engaged" },
  { key: "discovery", label: "Discovery", short: "Discovery" },
  { key: "solution", label: "Solution development", short: "Solution" },
  { key: "proposal_sent", label: "Proposal submitted", short: "Proposal" },
  { key: "negotiation", label: "Negotiation", short: "Negotiation" },
  { key: "agreement", label: "Agreement", short: "Agreement" },
  { key: "launch", label: "Operational launch", short: "Launch" },
  { key: "live", label: "Live", short: "Live" },
  { key: "expand", label: "Expand", short: "Expand" },
  { key: "lost", label: "Lost", short: "Lost" },
] as const;
export type Stage = (typeof STAGES)[number]["key"];
export const STAGE_KEYS: readonly Stage[] = STAGES.map((s) => s.key);

/** The three words 0265 used that 0485 retired, and where each one's rows went. */
export const LEGACY_STAGE: Readonly<Record<string, Stage>> = { warm: "engagement", sampled: "discovery", pilot: "launch" };

/** A stage as read from a row: a current word as it is, a retired one where 0485 moved it, anything else a lead. */
export function stageOf(v: string | null | undefined): Stage {
  if (v && (STAGE_KEYS as readonly string[]).includes(v)) return v as Stage;
  if (v && LEGACY_STAGE[v]) return LEGACY_STAGE[v];
  return "lead";
}

/** The working funnel: everything before an agreement is pursuit (its number is pipeline value). */
export const PURSUIT: readonly Stage[] = ["lead", "engagement", "discovery", "solution", "proposal_sent", "negotiation"];
/** Signed and being stood up — not pipeline value any more, not yet the operating book. */
export const COMMITTED: readonly Stage[] = ["agreement", "launch"];
/** The operating book: their number is MRR. */
export const OPERATING: readonly Stage[] = ["live", "expand"];

/** Where a stage sits on the way: lost is off the line (-1). */
export const stageRank = (s: Stage): number => (s === "lost" ? -1 : STAGE_KEYS.indexOf(s));
export const stageLabel = (s: string | null | undefined): string => STAGES.find((x) => x.key === stageOf(s))?.label ?? "Lead";

/** Each stage's hue, worn as a rail chip's dot and a card's left edge (the pursuit warms toward gold, the book greens). */
export const STAGE_COLOR: Record<Stage, string> = {
  lead: "#8a8f5a", engagement: "#9aa83a", discovery: "#a9a23a", solution: "#b8902f", proposal_sent: "#c08530",
  negotiation: "#c9762b", agreement: "#a8843f", launch: "#7f9a4f", live: "#5b9a6b", expand: "#3f8f7f", lost: "#9a8f7c",
};

/** What a proposal's step does to the account's stage — forward only (0485 restates advance_proposal the same way). */
export function stageAfterProposal(current: Stage, to: "sent" | "negotiating" | "won" | "lost"): Stage {
  const r = stageRank(current);
  if (to === "lost") return "lost";
  if (current === "lost") return current;
  if (to === "sent") return r < stageRank("proposal_sent") ? "proposal_sent" : current;
  if (to === "negotiating") return r < stageRank("negotiation") ? "negotiation" : current;
  return r < stageRank("agreement") ? "agreement" : current;
}
