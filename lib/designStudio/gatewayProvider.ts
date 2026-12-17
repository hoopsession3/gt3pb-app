// THE STUDIO ON THE AI GATEWAY (2026-12-16) — an InferenceProvider (./inference) made from the merged lib/aiGateway.
// The gateway's parts are HANDED IN (its chat function and its spendPaused), never imported here: until paid inference has
// its own approved release, no file under app/, lib/ or components/ may reach it (scripts/routes.aigateway.test.mjs), so
// this adapter is wired only by that release — and by the tests, with a stand-in fetch.
//
//   · ONE reservation: the gateway's chat call holds through the ledger it is given — the capped ledger from governed() —
//     at the worst case IT computes from the exact body and its price list (textWorstCaseCents), before any network;
//     it settles at the reported usage or releases. This adapter holds nothing of its own.
//   · The kill switch is the gateway's: AI_SPEND_PAUSED paused unless exactly "false" (status() asks spendPaused first;
//     the chat call checks again).
//   · Tags in the gateway's shape (entity, opportunity, capability; it adds model and operation), all non-null.
//   · Concept pictures (gw-images, 2026-12-16): an EDIT of a stored concept picture goes through the gateway's imageEdit,
//     handed in like chat (only app/api/ai-gateway/image-edit hands it in). It holds through the same ledger at the worst
//     case IT computes for the model (lib/aiGateway imageEditWorstCaseCents), settles at usage, and settles at the worst
//     case on a 5xx or a timeout. Without imageEdit, or without a source picture and a model, a concept picture is refused
//     and nothing is sent (generating from nothing isn't wired).
import { createHash } from "node:crypto";
import type { Capability, ConceptInput, ConceptOutput, EditInput, EditOutput, InferenceProvider, InferenceRequest, OutputOf, Reserver } from "./inference";

/** lib/aiGateway's chat function, as this adapter calls it (structurally: ChatJsonRequest → ChatJsonResult). */
export type GatewayChat = (req: {
  model: string; operation: string; tags: { entity: string; opportunity: string; capability: string };
  system: string; user: string; schema: EditInput["schema"]; toolName: string; toolDescription?: string; maxOutputTokens?: number;
}, deps: { reserver: Reserver; fetch?: typeof fetch; env?: Record<string, string | undefined>; token?: string | null }) => Promise<{ data: unknown; reservationId: string; actualCents: number }>;
/** lib/aiGateway's imageEdit, as this adapter calls it (structurally: ImageEditRequest → ImageEditResult). */
export type GatewayImageEdit = (req: {
  model: string; tags: { entity: string; opportunity: string; capability: string }; instruction: string; source: string;
}, deps: { reserver: Reserver; fetch?: typeof fetch; env?: Record<string, string | undefined>; token?: string | null }) => Promise<{ dataUrl: string; reservationId: string; actualCents: number; worstCaseCents: number; reportedCents: number; overReserved: boolean }>;
export type GatewayParts = {
  /** The text path (design_edit). Absent: design edits are refused, nothing sent. */
  chat?: GatewayChat;
  /** The concept-picture edit path. Absent: concept pictures are refused, nothing sent. */
  imageEdit?: GatewayImageEdit;
  spendPaused: (env: Record<string, string | undefined>) => boolean;
  /** The switches the gateway reads; omitted, the process's own (AI_SPEND_PAUSED). */
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  token?: string | null;
  model?: string;
};
export const EDIT_MODEL = "anthropic/claude-sonnet-5";

export function gatewayProvider(g: GatewayParts): InferenceProvider {
  const env = () => g.env ?? { AI_SPEND_PAUSED: process.env.AI_SPEND_PAUSED };
  return {
    name: "ai-gateway",
    status: () => (g.spendPaused(env()) ? { available: false, reason: "AI spend is paused (AI_SPEND_PAUSED) — nothing was sent and nothing was spent." } : { available: true }),
    dispatch: async <C extends Capability>(req: InferenceRequest<C>, reserver: Reserver) => {
      if (req.capability === "concept_render") {
        const c = req.input as ConceptInput;
        if (!g.imageEdit || typeof c.sourceDataUrl !== "string" || typeof c.model !== "string") throw Object.assign(new Error("Concept pictures are only edits of a stored picture, through the gateway's image edit; nothing was sent."), { code: "not_implemented" });
        const r = await g.imageEdit({
          model: c.model, instruction: c.prompt, source: c.sourceDataUrl,
          tags: { entity: req.tags.entity, opportunity: req.tags.opportunity, capability: req.tags.capability },
        }, { reserver, fetch: g.fetch, env: g.env, token: g.token });
        const output: ConceptOutput = { dataUrl: r.dataUrl, model: c.model, promptHash: createHash("sha256").update(c.prompt.trim(), "utf8").digest("hex"), worstCaseCents: r.worstCaseCents, reportedCents: r.reportedCents, overReserved: r.overReserved };
        return { output: output as OutputOf<C>, costCents: r.actualCents, reservationId: r.reservationId };
      }
      if (req.capability !== "design_edit" || !g.chat) throw Object.assign(new Error("Design edits aren't wired to the gateway here; nothing was sent."), { code: "not_implemented" });
      const input = req.input as EditInput;
      const r = await g.chat({
        model: g.model ?? EDIT_MODEL, operation: req.tags.operation,
        tags: { entity: req.tags.entity, opportunity: req.tags.opportunity, capability: req.tags.capability },
        system: input.system, user: input.user, schema: input.schema, toolName: "design_ops",
        toolDescription: "The operations that make the requested change.", maxOutputTokens: 2048,
      }, { reserver, fetch: g.fetch, env: g.env, token: g.token });
      return { output: r.data as EditOutput as OutputOf<C>, costCents: r.actualCents, reservationId: r.reservationId };
    },
  };
}
