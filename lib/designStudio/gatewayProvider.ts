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
//   · Concept pictures: the gateway's image path isn't wired (it refuses without sending), so they are refused here too.
import type { Capability, EditInput, EditOutput, InferenceProvider, InferenceRequest, OutputOf, Reserver } from "./inference";

/** lib/aiGateway's chat function, as this adapter calls it (structurally: ChatJsonRequest → ChatJsonResult). */
export type GatewayChat = (req: {
  model: string; operation: string; tags: { entity: string; opportunity: string; capability: string };
  system: string; user: string; schema: EditInput["schema"]; toolName: string; toolDescription?: string; maxOutputTokens?: number;
}, deps: { reserver: Reserver; fetch?: typeof fetch; env?: Record<string, string | undefined>; token?: string | null }) => Promise<{ data: unknown; reservationId: string; actualCents: number }>;
export type GatewayParts = {
  chat: GatewayChat;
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
      if (req.capability !== "design_edit") throw Object.assign(new Error("Concept pictures aren't wired to the gateway yet; nothing was sent."), { code: "not_implemented" });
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
