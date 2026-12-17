// GOVERNED INFERENCE — THE DESIGN STUDIO'S SIDE OF THE PLUG (2026-12-16). The studio never calls a model provider itself.
// Everything that would cost money (a natural-language edit the rules can't do, a concept picture) goes through ONE door,
// `governed()`, which takes two things the studio doesn't own:
//
//   · a PROVIDER — what actually answers. The AI gateway's provider is ./gatewayProvider (the merged lib/aiGateway, handed
//     in, not imported: no file under app/, lib/ or components/ may reach paid inference until its own approved release —
//     scripts/routes.aigateway.test.mjs). Until then the provider is `PAUSED`: it refuses every request, sends nothing.
//   · a RESERVER — the spend ledger, in the gateway's own shape (SpendReserver: reserve → id, settle, release). There is
//     ONE reservation per request and the PROVIDER owns it: it holds the worst case it computes itself (the gateway from
//     the exact body and its price list) before any network, settles at cost, releases on failure. governed() never holds
//     a second one; it only caps what may be held (CAP_CENTS) and refuses before the provider is asked.
//
// The order is fixed and tested: tags checked → the provider's own status (paused refuses here, nothing held) → dispatch
// with the capped ledger. No retries, no fallbacks. Pure: no network, no env, no clock.
import { errorMessage } from "../errorMessage";

export type JsonSchema = { [k: string]: unknown };
export type Capability = "design_edit" | "concept_render";
/** Who and what a request is for — short ids only (no names, no free text), never null: the gateway refuses a missing tag. */
export type InferenceTags = { entity: string; opportunity: string; capability: Capability; operation: string };
/** The gateway's tag rule (lib/aiGateway TAG_VALUE), so a tag this door passes is one the gateway takes. */
export const TAG_ID = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,79}$/;
/** The opportunity tag when a request isn't for one (the gateway needs a value). */
export const NO_OPPORTUNITY = "none";

export type EditInput = { system: string; user: string; schema: JsonSchema };
export type EditOutput = { ops?: unknown; note?: unknown };
/** A concept picture asked for a revision: the hash it is OF, the view, the references it may use (by id), and words. */
export type ConceptInput = { revisionHash: string; camera: string | null; sourceRefs: string[]; prompt: string;
  /** An EDIT of a stored concept picture (app/api/ai-gateway/image-edit, gw-images): its bytes and the allow-listed model.
   *  Without them a concept picture is refused (generating from nothing isn't wired). */
  sourceDataUrl?: string; model?: string };
export type ConceptOutput = { dataUrl: string; model: string; promptHash: string;
  /** What was held for it, and whether the provider reported more (kept as charged; the route raises an alert). */
  worstCaseCents?: number; reportedCents?: number; overReserved?: boolean };
export type InputOf<C extends Capability> = C extends "design_edit" ? EditInput : ConceptInput;
export type OutputOf<C extends Capability> = C extends "design_edit" ? EditOutput : ConceptOutput;
export type InferenceRequest<C extends Capability = Capability> = { capability: C; tags: InferenceTags; input: InputOf<C> };

/** The ledger, in lib/aiGateway's SpendReserver shape (one shape, so the gateway takes it as it is). */
export type Hold = { worstCaseCents: number; model: string; operation: string; tags: Record<string, string> };
export interface Reserver {
  reserve(r: Hold): Promise<string>;
  settle(id: string, actualCents: number): Promise<void>;
  release(id: string, reason: string): Promise<void>;
}
export interface InferenceProvider {
  readonly name: string;
  /** Checked before anything is held: a paused provider refuses here. */
  status(): { available: true } | { available: false; reason: string };
  /** Holds through `reserver` BEFORE any network (its own worst case), settles or releases; one hold per call. */
  dispatch<C extends Capability>(req: InferenceRequest<C>, reserver: Reserver): Promise<{ output: OutputOf<C>; costCents: number; reservationId: string }>;
}
export type InferenceCode = "paused" | "bad_request" | "no_reservation" | "failed";
export type InferenceResult<C extends Capability> =
  | { ok: true; output: OutputOf<C>; costCents: number; reservationId: string; provider: string }
  | { ok: false; code: InferenceCode; reason: string };

export const PAUSED_REASON = "AI spend is paused — nothing was sent and nothing was spent.";
/** The default provider: refuses everything, sends nothing. */
export const PAUSED: InferenceProvider = {
  name: "paused",
  status: () => ({ available: false, reason: PAUSED_REASON }),
  dispatch: async () => { throw Object.assign(new Error(PAUSED_REASON), { code: "paused" }); },
};
/** A ledger that holds nothing: with it, nothing can be dispatched (the durable ledger isn't connected either). */
export const NO_LEDGER: Reserver = {
  reserve: async () => { throw new Error("the spend ledger isn't connected"); },
  settle: async () => {}, release: async () => {},
};

/** One request may never hold more than $5 (worst case), whatever the provider computes. */
export const CAP_CENTS = 500;
export function tagProblem(t: InferenceTags): string | null {
  if (!t || typeof t !== "object") return "tags are required";
  for (const k of ["entity", "opportunity", "capability", "operation"] as const) if (typeof t[k] !== "string" || !TAG_ID.test(t[k])) return `tag ${k} isn't a short id`;
  return null;
}
/** The ledger as the provider sees it: a hold over the cap is refused before the real ledger is asked; every hold is counted. */
export function capped(r: Reserver, cap = CAP_CENTS): Reserver & { held: () => number } {
  let held = 0;
  return {
    held: () => held,
    reserve: async (h) => {
      if (!Number.isFinite(h.worstCaseCents) || h.worstCaseCents <= 0) throw new Error("the worst case could not be bounded");
      if (h.worstCaseCents > cap) throw new Error(`the worst case (${h.worstCaseCents.toFixed(2)}¢) is over the ${cap}¢ cap`);
      const id = await r.reserve(h); held++; return id;
    },
    settle: (id, c) => r.settle(id, c), release: (id, why) => r.release(id, why),
  };
}

const codeOf = (e: unknown): InferenceCode => { const c = (e as { code?: unknown })?.code; return c === "paused" ? "paused" : c === "no_reservation" ? "no_reservation" : c === "bad_tags" ? "bad_request" : "failed"; };
/** The one door. Refuse plainly at every gate; the provider holds, dispatches, settles. */
export async function governed<C extends Capability>(provider: InferenceProvider, reserver: Reserver, req: InferenceRequest<C>, opts: { capCents?: number } = {}): Promise<InferenceResult<C>> {
  const bad = tagProblem(req.tags);
  if (bad) return { ok: false, code: "bad_request", reason: bad };
  if (req.tags.capability !== req.capability) return { ok: false, code: "bad_request", reason: "the capability tag must name the capability asked" };
  const st = provider.status();
  if (!st.available) return { ok: false, code: "paused", reason: st.reason };
  try {
    const r = await provider.dispatch(req, capped(reserver, opts.capCents ?? CAP_CENTS));
    return { ok: true, output: r.output, costCents: r.costCents, reservationId: r.reservationId, provider: provider.name };
  } catch (e) {
    return { ok: false, code: codeOf(e), reason: errorMessage(e, 200) };
  }
}

/** THE PLUG POINT: the provider and ledger the server's studio route (app/api/vision/design-edit) uses. Paid inference
 *  needs its own approved release (lib/aiGateway's header): that release hands lib/aiGateway's chatJson and spendPaused
 *  to ./gatewayProvider and a durable Postgres ledger here; nothing else in the studio changes. */
export const studioInference = (): { provider: InferenceProvider; reserver: Reserver } => ({ provider: PAUSED, reserver: NO_LEDGER });
