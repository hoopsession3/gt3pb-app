// A DESIGN'S REVISIONS, COMPARED (2026-12-16). Pure. A revision is content-addressed (its hash is sha256 of the document's
// stable JSON — model.ts), so:
//   · SAVE makes a revision whose parent is the head; saving a document identical to an earlier revision is that revision
//     (no copy): the head moves to it.
//   · RESTORE moves the head to an earlier revision — nothing is deleted or rewritten; the next save is its child.
//   · DUPLICATE starts a new design from a revision (a new name, so a new hash; its first revision has no parent).
//   · COMPARE says what changed between two documents, object by object, in words a person reads.
//   · A RENDER (a picture made from a revision) is CURRENT while the head is its revision, OUTDATED after any change.
import { contentHash, type Camera, type DesignDoc, type DesignObject, type Render, type Sign } from "./model";

export type StoredRevision = { hash: string; parent_hash: string | null; note: string | null; body: DesignDoc; created_at: string };

/** A stored revision is trusted only when its body hashes to its name (the database can't recompute the app's hash). */
export const verified = (r: Pick<StoredRevision, "hash" | "body">) => { try { return contentHash(r.body) === r.hash; } catch { return false; } };

/** What saving `doc` over `head` does: nothing (it IS the head), move the head to an existing revision, or insert one. */
export function saveStep(doc: DesignDoc, head: string | null, known: readonly Pick<StoredRevision, "hash">[]): { kind: "same" } | { kind: "move"; hash: string } | { kind: "insert"; hash: string; parent: string | null } {
  const hash = contentHash(doc);
  if (hash === head) return { kind: "same" };
  if (known.some((r) => r.hash === hash)) return { kind: "move", hash };
  return { kind: "insert", hash, parent: head };
}
/** Restore: the head moves to a revision this design already has. */
export function restoreStep(target: string, known: readonly Pick<StoredRevision, "hash">[], head: string | null): { ok: true; hash: string } | { ok: false; reason: string } {
  if (!known.some((r) => r.hash === target)) return { ok: false, reason: "that revision isn't one of this design's" };
  if (target === head) return { ok: false, reason: "that revision is already the current one" };
  return { ok: true, hash: target };
}
/** Duplicate: the revision's document under a new name (so a new hash), ready to be a new design's first revision. */
export function duplicateDoc(doc: DesignDoc, name: string): DesignDoc {
  const n = name.trim().slice(0, 160) || `${doc.name} (copy)`;
  return { ...JSON.parse(JSON.stringify(doc)), name: n };
}
/** The chain from the head back to the first revision (a restore makes a tree; this is the head's own line). */
export function lineage(revisions: readonly StoredRevision[], head: string | null): StoredRevision[] {
  const by = new Map(revisions.map((r) => [r.hash, r])), out: StoredRevision[] = [], seen = new Set<string>();
  let at = head;
  while (at && by.has(at) && !seen.has(at)) { seen.add(at); const r = by.get(at)!; out.push(r); at = r.parent_hash; }
  return out;
}

// ── compare ───────────────────────────────────────────────────────────────────────────────────────────────────────
export type ObjectChange = { id: string; label: string; fields: string[] };
export type DocDiff = {
  same: boolean;
  added: { id: string; label: string }[]; removed: { id: string; label: string }[]; changed: ObjectChange[];
  room: boolean; lighting: string[]; signs: string[]; cameras: string[]; references: string[]; constraints: boolean;
  says: string[];
};
const nameOf = (o: Pick<DesignObject, "label" | "kind">) => o.label ?? o.kind.replace(/_/g, " ");
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const OBJECT_FIELDS: [keyof DesignObject, string][] = [["x_in", "moved"], ["rot_deg", "turned"], ["w_in", "resized"], ["d_in", "resized"], ["h_in", "resized"], ["kind", "replaced"], ["material", "material"], ["label", "renamed"], ["library_ref", "library item"]];
export function diffDocs(a: DesignDoc, b: DesignDoc): DocDiff {
  const A = new Map(a.objects.map((o) => [o.id, o])), B = new Map(b.objects.map((o) => [o.id, o]));
  const added = b.objects.filter((o) => !A.has(o.id)).map((o) => ({ id: o.id, label: nameOf(o) }));
  const removed = a.objects.filter((o) => !B.has(o.id)).map((o) => ({ id: o.id, label: nameOf(o) }));
  const changed: ObjectChange[] = [];
  for (const o of b.objects) {
    const p = A.get(o.id); if (!p) continue;
    const f = new Set<string>();
    for (const [k, w] of OBJECT_FIELDS) if (!eq(p[k], o[k]) || (k === "x_in" && p.y_in !== o.y_in)) f.add(w);
    if (f.size) changed.push({ id: o.id, label: nameOf(o), fields: [...f] });
  }
  const lighting: string[] = [];
  if (a.lighting.warmthK !== b.lighting.warmthK) lighting.push(`warmth ${a.lighting.warmthK} K → ${b.lighting.warmthK} K`);
  if (a.lighting.level !== b.lighting.level) lighting.push(`level ${a.lighting.level} → ${b.lighting.level}`);
  const keyed = <T extends { id: string }>(x: readonly T[], y: readonly T[], word: (t: T) => string) => {
    const X = new Map(x.map((t) => [t.id, t])), Y = new Map(y.map((t) => [t.id, t])), out: string[] = [];
    for (const t of y) if (!X.has(t.id)) out.push(`added ${word(t)}`); else if (!eq(X.get(t.id), t)) out.push(`changed ${word(t)}`);
    for (const t of x) if (!Y.has(t.id)) out.push(`removed ${word(t)}`);
    return out;
  };
  const signs = keyed<Sign>(a.signs, b.signs, (s) => `the ${s.surface.replace(/_/g, " ")} sign ("${s.text}")`);
  const cameras = keyed<Camera>(a.cameras, b.cameras, (c) => `the ${c.label} view`);
  if (a.activeCamera !== b.activeCamera) cameras.push(`shown from ${b.cameras.find((c) => c.id === b.activeCamera)?.label ?? "no saved view"}`);
  const references = keyed(a.references, b.references, (r) => `${r.label} (${r.provenance})`);
  const room = !eq(a.room, b.room) || a.name !== b.name, constraints = !eq(a.constraints, b.constraints);
  const says: string[] = [];
  if (room) says.push("The room or the design's name changed.");
  if (added.length) says.push(`Added ${added.map((o) => o.label).join(", ")}.`);
  if (removed.length) says.push(`Removed ${removed.map((o) => o.label).join(", ")}.`);
  for (const c of changed) says.push(`${c.label[0].toUpperCase()}${c.label.slice(1)}: ${c.fields.join(", ")}.`);
  if (lighting.length) says.push(`Lighting: ${lighting.join(", ")}.`);
  for (const s of [...signs, ...cameras, ...references]) says.push(`${s[0].toUpperCase()}${s.slice(1)}.`);
  if (constraints) says.push("The design's rules changed.");
  const same = !says.length;
  return { same, added, removed, changed, room, lighting, signs, cameras, references, constraints, says };
}

// ── renders ───────────────────────────────────────────────────────────────────────────────────────────────────────
export type RenderState = "current" | "outdated";
/** Each render, current (made from the head) or outdated (made from any other revision — the design has changed since). */
export const renderStates = <R extends Pick<Render, "revisionHash">>(renders: readonly R[], head: string | null): (R & { state: RenderState })[] =>
  renders.map((r) => ({ ...r, state: r.revisionHash === head ? "current" : "outdated" }));
