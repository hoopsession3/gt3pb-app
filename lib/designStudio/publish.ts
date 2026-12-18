// APPROVAL AND PUBLICATION INTO THE DEAL ROOM (2026-12-16). Pure. The studio doesn't make a second way out of GT3: an
// approved revision reaches a partner as ONE OF ITS PLAN'S PICTURES (0478), and so under the Deal Room's publication
// contract (0472/0478) — a link serves the reviewed, published revision; a new picture reaches it only when the link is
// reviewed and published again; a picture deleted leaves every link at once; turning a link off ends it.
//
//   draft     — the design as it is being edited. Nothing of it is on any link.
//   approved  — an owner or admin approved one saved revision (by hash). Edits after that stay inside GT3.
//   published — the approved revision's picture is the plan's studio picture. A link shows it after it is republished.
//
// The picture carries no words: a sign's text travels as the picture's caption (text the link's review reads), never as
// pixels. Publishing a newer approved revision takes the older picture off (off every link at once); the newer one shows
// on a link once that link is republished.
import { contentHash, validateDoc, type DesignDoc } from "./model";
import { measuredClaim } from "./references";

export type Approval = { id: string; revision_hash: string; approved_at: string; plan_image_id: string | null; published_at: string | null };
export type StudioRender = { id: string; revision_hash: string; kind: "geometric" | "concept"; data_url: string | null; provenance: { model?: string | null; prompt_hash?: string | null } };

/** Why a revision can't be approved (empty: it can). `working` is the document on screen; `head` the saved revision. */
export function approvalProblems(a: { working: DesignDoc; head: { hash: string; body: DesignDoc } | null; renders: readonly StudioRender[] }): string[] {
  if (!a.head) return ["Save the design first — only a saved revision can be approved."];
  const p: string[] = [];
  if (contentHash(a.working) !== a.head.hash) p.push("There are unsaved changes — save them (or undo them) first.");
  if (contentHash(a.head.body) !== a.head.hash) p.push("The saved revision doesn't match its fingerprint — save it again.");
  const bad = validateDoc(a.head.body);
  if (bad.length) p.push(`The design isn't sound: ${bad[0]}.`);
  if (!a.renders.some((r) => r.revision_hash === a.head!.hash && r.data_url)) p.push("Make a picture of this revision first — that picture is what a partner sees.");
  return p;
}
/** What the approver is told but not stopped by. */
export function approvalNotes(doc: DesignDoc): string[] {
  const n: string[] = [];
  const m = measuredClaim(doc.room.measured, doc.references);
  if (m) n.push(m);
  if (!doc.room.measured) n.push("The room isn't measured: the picture is labelled illustrative.");
  if (doc.references.some((r) => r.provenance === "conceptual")) n.push("It was drawn against a conceptual reference.");
  return n;
}

/** Why an approved revision's picture can't be published to the plan (empty: it can). */
export function publishProblems(a: { approval: Approval | null; render: StudioRender | null; planId: string | null }): string[] {
  if (!a.approval) return ["Approve a revision first."];
  const p: string[] = [];
  if (!a.planId) p.push("Choose the plan this design is for — the Deal Room shows a plan's pictures.");
  if (!a.render || !a.render.data_url) p.push("There's no picture of the approved revision.");
  else if (a.render.revision_hash !== a.approval.revision_hash) p.push("That picture isn't of the approved revision.");
  else if (a.render.kind === "concept" && !(a.render.provenance.model && a.render.provenance.prompt_hash)) p.push("A concept picture must say how it was made.");
  return p;
}

const short = (h: string) => h.slice(0, 8);
/** The plan picture (0478's vision_plan_images row) an approved revision becomes. The words are the caption, never pixels. */
export function planImageRow(a: { approval: Approval; render: StudioRender; doc: DesignDoc; planId: string }) {
  const label = `Rendered from the studio design, approved revision ${short(a.approval.revision_hash)} — ${a.doc.room.measured ? "drawn to a measured room" : "illustrative until measured"}`;
  const words = a.doc.signs.map((s) => [s.text, ...(s.lines ?? [])].filter(Boolean).join(" · ")).filter(Boolean);
  const caption = words.length ? `Signs: ${words.join(" / ")}` : null;
  return {
    plan_id: a.planId, kind: a.render.kind === "concept" ? "concept" as const : "render" as const,
    label: label.slice(0, 160), caption: caption ? (caption.length > 200 ? `${caption.slice(0, 199)}…` : caption) : null, data_url: a.render.data_url!,
  };
}

export type PublicationState = { state: "draft" | "approved" | "published"; published: string | null; approved: string | null; says: string[] };
/** What is on the plan now and what is approved, said apart: revision A can be the plan's picture while B is approved. */
export function publicationState(a: { working: DesignDoc; approvals: readonly Approval[] }): PublicationState {
  const by = [...a.approvals].sort((x, y) => (x.approved_at < y.approved_at ? 1 : x.approved_at > y.approved_at ? -1 : 0));
  const latest = by[0] ?? null, onPlan = by.find((x) => x.plan_image_id) ?? null;
  if (!latest) return { state: "draft", published: null, approved: null, says: ["Draft — not approved. Nothing from this design is on any link."] };
  const says: string[] = [];
  if (onPlan) says.push(`Revision ${short(onPlan.revision_hash)} is the plan's picture. A link shows it after the link is reviewed and published again (Links).`);
  if (!onPlan || onPlan.id !== latest.id) says.push(onPlan
    ? `Revision ${short(latest.revision_hash)} is approved and not published yet — publishing it replaces ${short(onPlan.revision_hash)} on the plan.`
    : `Revision ${short(latest.revision_hash)} is approved — not on any link yet.`);
  if (contentHash(a.working) !== latest.revision_hash) says.push("Changes since the approved revision stay inside GT3 until they are approved and published.");
  return { state: onPlan ? "published" : "approved", published: onPlan?.revision_hash ?? null, approved: latest.revision_hash, says };
}
