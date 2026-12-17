// THE STUDIO'S READS AND WRITES (0481, held — 2026-12-16). Owners and admins, through the browser's client under row
// security; nothing here needs a server key. The rules are the pure modules': a revision is saved by saveStep (insert,
// or move the head to an identical earlier one), restored by moving the head, verified on every read; an approved
// revision is published as one of its plan's pictures (0478), so a link shows it only once it is republished.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "../database.types";
import { contentHash, type DesignDoc } from "./model";
import { saveStep, verified, type StoredRevision } from "./revisions";
import { planImageRow, type Approval, type StudioRender } from "./publish";
import type { ReferenceInput } from "./references";

type SB = SupabaseClient<Database>;
export type DesignRow = { id: string; name: string; layout_id: string | null; plan_id: string | null; head_hash: string | null; updated_at: string };
export type ReferenceRow = ReferenceInput & { id: string; created_at: string };
export type Loaded = { revisions: (StoredRevision & { ok: boolean })[]; references: ReferenceRow[]; renders: (StudioRender & { camera: string | null; created_at: string })[]; approvals: Approval[] };
// arrives-with: 0481 — every read and write here names 0481's tables; until it is applied each one fails, `missing` knows
// that failure, and the studio says NOT_YET in place of the designs (The store above it is untouched).
// Publishing writes a plan picture (0478, applied in production — the live ledger, 2026-12-17); a write that fails says so in plain words.
/** Said when the tables aren't there yet (0481 is held). */
export const NOT_YET = "The design studio's records arrive with database change 0481 (held until it is approved).";
export const missing = (m: string | undefined) => !!m && /design_|does not exist|schema cache/i.test(m);
const DOC_COLS = "id, name, layout_id, plan_id, head_hash, updated_at";

export async function listDesigns(sb: SB, layoutId: string): Promise<DesignRow[]> {
  const { data, error } = await sb.from("design_documents").select(DOC_COLS).eq("layout_id", layoutId).order("updated_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as DesignRow[];
}
export async function loadDesign(sb: SB, id: string): Promise<Loaded> {
  const [r, f, n, a] = await Promise.all([
    sb.from("design_revisions").select("hash, parent_hash, note, body, created_at").eq("document_id", id).order("created_at"),
    sb.from("design_references").select("id, role, provenance, label, caption, data_url, created_at").eq("document_id", id).order("created_at"),
    sb.from("design_renders").select("id, revision_hash, kind, camera, data_url, provenance, created_at").eq("document_id", id).order("created_at", { ascending: false }),
    sb.from("design_approvals").select("id, revision_hash, approved_at, plan_image_id, published_at").eq("document_id", id).order("approved_at", { ascending: false }),
  ]);
  const err = r.error ?? f.error ?? n.error ?? a.error;
  if (err) throw err;
  return {
    revisions: (r.data ?? []).map((x) => { const s = { hash: x.hash, parent_hash: x.parent_hash, note: x.note, body: x.body as unknown as DesignDoc, created_at: x.created_at }; return { ...s, ok: verified(s) }; }),
    references: (f.data ?? []) as ReferenceRow[],
    renders: (n.data ?? []).map((x) => ({ ...x, kind: x.kind as StudioRender["kind"], provenance: (x.provenance ?? {}) as StudioRender["provenance"] })),
    approvals: (a.data ?? []) as Approval[],
  };
}

const insertRevision = async (sb: SB, documentId: string, doc: DesignDoc, parent: string | null, note: string) => {
  const { error } = await sb.from("design_revisions").insert({ document_id: documentId, hash: contentHash(doc), parent_hash: parent, body: doc as unknown as Json, note: note.slice(0, 200) || null });
  if (error) throw error;
};
export const HEAD_MOVED = "This design was saved somewhere else since you opened it — nothing was overwritten. Reload it, then make your change again.";
/** Compare-and-set: the head moves only from the one this screen read; if another save moved it first, nothing changes. */
const setHead = async (sb: SB, id: string, hash: string, expected: string | null) => {
  const q = sb.from("design_documents").update({ head_hash: hash }).eq("id", id);
  const { data, error } = await (expected === null ? q.is("head_hash", null) : q.eq("head_hash", expected)).select("id");
  if (error) throw error;
  if (!data?.length) throw Object.assign(new Error(HEAD_MOVED), { code: "head_moved" });
};

/** A new design and its first revision (from a Store room, or a duplicate of another design's revision). */
export async function createDesign(sb: SB, a: { name: string; layoutId: string | null; planId: string | null; doc: DesignDoc; note: string }): Promise<string> {
  const { data, error } = await sb.from("design_documents").insert({ name: a.name.slice(0, 160), layout_id: a.layoutId, plan_id: a.planId }).select("id").single();
  if (error) throw error;
  await insertRevision(sb, data.id, a.doc, null, a.note);
  await setHead(sb, data.id, contentHash(a.doc), null);
  return data.id;
}
/** Save the document over the head: nothing, a move of the head to an identical revision, or a new revision. */
export async function saveRevision(sb: SB, design: DesignRow, doc: DesignDoc, note: string, known: readonly { hash: string }[]): Promise<string> {
  const step = saveStep(doc, design.head_hash, known);
  if (step.kind === "same") return design.head_hash!;
  if (step.kind === "insert") await insertRevision(sb, design.id, doc, step.parent, note);
  await setHead(sb, design.id, step.hash, design.head_hash);
  if (doc.name !== design.name) { const { error } = await sb.from("design_documents").update({ name: doc.name.slice(0, 160) }).eq("id", design.id); if (error) throw error; }
  return step.hash;
}
export const restoreRevision = (sb: SB, designId: string, hash: string, expected: string | null) => setHead(sb, designId, hash, expected);
export async function setPlan(sb: SB, designId: string, planId: string | null) {
  const { error } = await sb.from("design_documents").update({ plan_id: planId }).eq("id", designId);
  if (error) throw error;
}

export async function addReference(sb: SB, documentId: string, r: ReferenceInput): Promise<string> {
  const { data, error } = await sb.from("design_references").insert({ document_id: documentId, role: r.role, provenance: r.provenance, label: r.label.trim(), caption: r.caption?.trim() || null, data_url: r.data_url }).select("id").single();
  if (error) throw error;
  return data.id;
}
export async function removeReference(sb: SB, id: string) { const { error } = await sb.from("design_references").delete().eq("id", id); if (error) throw error; }

/** A picture of a saved revision (geometric: drawn from the design, no words in it). */
export async function addRender(sb: SB, documentId: string, revisionHash: string, camera: string | null, dataUrl: string) {
  const { error } = await sb.from("design_renders").insert({ document_id: documentId, revision_hash: revisionHash, kind: "geometric", camera, data_url: dataUrl });
  if (error) throw error;
}
export async function approve(sb: SB, documentId: string, revisionHash: string, note: string) {
  const { error } = await sb.from("design_approvals").insert({ document_id: documentId, revision_hash: revisionHash, note: note.slice(0, 200) || null });
  if (error) throw error;
}
/** The approved revision becomes its plan's studio picture — ONE database statement (0481's design_publish): the picture
 *  made from the render's own bytes, the approval marked, an earlier studio picture of this design taken off the plan (so
 *  every link, at once — 0478), all or nothing; asked again it answers the same picture. A link shows the new one when it
 *  is republished. */
export async function publishToPlan(sb: SB, a: { approval: Approval; render: StudioRender; doc: DesignDoc; planId: string }) {
  const row = planImageRow({ approval: a.approval, render: a.render, doc: a.doc, planId: a.planId });
  const { data, error } = await sb.rpc("design_publish", { p_approval: a.approval.id, p_render: a.render.id, p_label: row.label, p_caption: row.caption });
  if (error) throw error;
  return data;
}
