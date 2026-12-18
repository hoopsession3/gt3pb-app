// UNDO AND REDO FOR THE STUDIO (2026-12-16). Pure: a history is the document now, what came before it and what an undo
// took away. Every change is a batch of operations through applyOps (all or none), so a refused batch never touches the
// history; an applied one is one step to undo. Loading or restoring a revision starts the history again (a restore is
// itself undoable: it is a step, the document before it kept). Bounded: the oldest step falls off past LIMIT.
import { applyOps, contentHash, type ApplyResult, type DesignDoc } from "./model";

export const LIMIT = 100;
export type History = { readonly past: readonly DesignDoc[]; readonly present: DesignDoc; readonly future: readonly DesignDoc[] };

export const start = (doc: DesignDoc): History => ({ past: [], present: doc, future: [] });
export const canUndo = (h: History) => h.past.length > 0;
export const canRedo = (h: History) => h.future.length > 0;

/** A new present: the old one goes on the undo list, and the redo list is cleared (a new branch). */
export function push(h: History, doc: DesignDoc): History {
  if (contentHash(doc) === contentHash(h.present)) return h;   // nothing changed: no step to undo
  const past = [...h.past, h.present];
  return { past: past.length > LIMIT ? past.slice(past.length - LIMIT) : past, present: doc, future: [] };
}
/** Apply a batch: on success one undoable step; on refusal the history is returned exactly as it was. */
export function apply(h: History, ops: readonly unknown[]): { history: History; result: ApplyResult } {
  const result = applyOps(h.present, ops);
  return { history: result.ok ? push(h, result.doc) : h, result };
}
export function undo(h: History): History {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}
export function redo(h: History): History {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}
/** Unsaved: the present differs from what was last saved (by content hash). */
export const unsaved = (h: History, savedHash: string | null) => savedHash === null || contentHash(h.present) !== savedHash;
/** A gesture on the plan (a drag, a resize) is one step however many frames it takes: CHECKPOINT when it starts (the
 *  document as it was goes on the undo list), then REPLACE the present as it moves (no step per frame). */
export function checkpoint(h: History): History {
  const past = [...h.past, h.present];
  return { past: past.length > LIMIT ? past.slice(past.length - LIMIT) : past, present: h.present, future: [] };
}
export const replace = (h: History, doc: DesignDoc): History => ({ ...h, present: doc });
/** A gesture that ended where it began leaves no step behind. */
export function settle(h: History): History {
  const last = h.past[h.past.length - 1];
  return last && contentHash(last) === contentHash(h.present) ? { ...h, past: h.past.slice(0, -1) } : h;
}
