// WHAT A DEAL KNOWS (0485). Every fact on an opportunity — a contact, a requirement, an open question, a decision, a
// dependency, a next action, a document, a proposed offering — is one row in deal_facts, and every one says how far it
// can be trusted: what the customer confirmed, what GT3 assumed, what GT3 proposed, or what is still unresolved. Meetings
// are the house's meeting_notes (opportunity_id, since 0175); tasks are the house's task engine (event_tasks, owned by the
// meeting they came from). Pure: the words and the order.

export const FACT_KINDS = ["contact", "requirement", "question", "decision", "dependency", "next_action", "document", "offering"] as const;
export type FactKind = (typeof FACT_KINDS)[number];
export const FACT_WORD: Record<FactKind, { one: string; many: string }> = {
  contact: { one: "Contact", many: "Contacts" },
  requirement: { one: "Requirement", many: "Requirements" },
  question: { one: "Open question", many: "Open questions" },
  decision: { one: "Decision", many: "Decisions" },
  dependency: { one: "Dependency", many: "Dependencies" },
  next_action: { one: "Next action", many: "Next actions" },
  document: { one: "Document", many: "Documents" },
  offering: { one: "Proposed offering", many: "Proposed offerings" },
};

export const PROVENANCES = ["confirmed", "assumption", "proposed", "unresolved"] as const;
export type Provenance = (typeof PROVENANCES)[number];
export const PROVENANCE_WORD: Record<Provenance, string> = {
  confirmed: "Customer-confirmed", assumption: "GT3 assumption", proposed: "Proposed term", unresolved: "Unresolved dependency",
};
/** The kit's tag tone for each — confirmed reads settled, an open dependency reads as a warning. */
export const PROVENANCE_TAG: Record<Provenance, string> = {
  confirmed: "k-tag ok", assumption: "k-tag", proposed: "k-tag gold", unresolved: "k-tag warn",
};

export const TOPICS = ["permitting", "food_handling", "commissary", "equipment", "staffing", "pos", "commercial", "facility", "menu", "other"] as const;
export type Topic = (typeof TOPICS)[number];
export const TOPIC_WORD: Record<Topic, string> = {
  permitting: "Permitting", food_handling: "Food handling", commissary: "Commissary", equipment: "Equipment", staffing: "Staffing",
  pos: "POS", commercial: "Commercial", facility: "Facility", menu: "Menu", other: "Other",
};

export type Fact = {
  id: string; opportunity_id: string; kind: FactKind; title: string; body: string | null; provenance: Provenance;
  topic: Topic | null; status: "open" | "done" | "dropped"; due_on: string | null; url: string | null;
  role: string | null; email: string | null; phone: string | null;
  meeting_note_id: string | null; offering_id: string | null; sort: number; created_at: string;
};

/** A link a document fact may hold: http(s) only (0485 says the same). */
export const isDocUrl = (u: string | null | undefined): boolean => !!u && /^https?:\/\/[^\s]+$/i.test(u.trim()) && u.trim().length <= 600;

/** The facts of one kind, open first, then the order they were put in. */
export function factsOf(all: readonly Fact[], kind: FactKind): Fact[] {
  const rank = (f: Fact) => (f.status === "open" ? 0 : f.status === "done" ? 1 : 2);
  return all.filter((f) => f.kind === kind).sort((a, b) => rank(a) - rank(b) || a.sort - b.sort || a.created_at.localeCompare(b.created_at));
}

/** How much of what the deal stands on is still open: unresolved facts and open questions/dependencies, by topic. */
export function openByTopic(all: readonly Fact[]): { topic: Topic; n: number }[] {
  const m = new Map<Topic, number>();
  for (const f of all) {
    if (f.status !== "open") continue;
    if (!(f.provenance === "unresolved" || f.kind === "question" || f.kind === "dependency")) continue;
    const t = f.topic ?? "other";
    m.set(t, (m.get(t) ?? 0) + 1);
  }
  return TOPICS.filter((t) => m.has(t)).map((t) => ({ topic: t, n: m.get(t)! }));
}
