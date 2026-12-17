// THE AI SPEND LEDGER, AS THE SERVER HOLDS IT (2026-12-16, gw-images). lib/aiGateway's SpendReserver, made of 0483's
// functions: ai_spend_reserve / ai_spend_settle / ai_spend_release, called as service_role for ONE business (the caller's,
// from tenantFromRequest). The database decides every refusal, so two server instances can't both pass a cap:
//   · a cap ('total' $5, 'opportunity:gvl-correction' $1) that the worst case would pass → PT402, nothing reserved;
//   · a paid call already in flight for this business → PT409 (a unique index: one held row per business);
//   · no cap set at all, or no cap row for the opportunity asked (an allow-list of approved opportunities) → PT403.
// The gateway client turns any refusal into NoReservationError before a byte is sent. A hold the function never settles
// (it died mid-call) is settled at its worst case by 0483's ai_spend_sweep after 15 minutes — counted, never forgotten.
import type { SpendReserver, Reservation } from "./aiGateway";

/** What a refused reservation was, from the database's words (codes, never amounts the caller didn't send). */
export type LedgerRefusal = "cap" | "in_flight" | "no_cap" | "opportunity" | "unavailable";
export class LedgerRefused extends Error {
  constructor(public why: LedgerRefusal, message: string) { super(message); this.name = "LedgerRefused"; }
}
export function refusalOf(e: { code?: string; message?: string } | null | undefined): LedgerRefusal {
  const code = e?.code ?? "", m = e?.message ?? "";
  if (code === "PT402" || /ai_spend_cap/.test(m)) return "cap";
  // in flight: 0483 says ai_spend_in_flight in its words; a held row racing past it breaks the unique index (23505)
  if (code === "23505" || /ai_spend_in_flight/.test(m)) return "in_flight";
  if (/not an approved opportunity/.test(m)) return "opportunity";
  if (code === "PT403" || /ai_spend_no_cap/.test(m)) return "no_cap";
  return "unavailable";
}
const SAY: Record<LedgerRefusal, string> = {
  cap: "ai_spend_cap: the spend cap would be passed",
  in_flight: "ai_spend_in_flight: another paid call is in flight",
  no_cap: "ai_spend_no_cap: no spend cap is set",
  opportunity: "ai_spend_no_cap: not an approved opportunity (no cap row)",
  unavailable: "ai_spend_unavailable: the ledger could not be asked",
};

type RpcAnswer = { data: unknown; error: { code?: string; message?: string } | null };
/** The one thing this needs of a client: rpc. Structural, so a test can hand in a stand-in. */
type Rpc = { rpc: (fn: "ai_spend_reserve" | "ai_spend_settle" | "ai_spend_release", args: never) => PromiseLike<RpcAnswer> };
const call = (db: Rpc, fn: "ai_spend_reserve" | "ai_spend_settle" | "ai_spend_release", args: Record<string, unknown>) =>
  (db.rpc as unknown as (f: string, a: Record<string, unknown>) => PromiseLike<RpcAnswer>)(fn, args);

/** A SpendReserver over 0483 for one business. `by` is the signed-in owner who asked (kept on the row). */
export function dbReserver(db: Rpc, tenantId: string, by: string | null): SpendReserver {
  return {
    async reserve(r: Reservation): Promise<string> {
      let ans;
      try {
        ans = await call(db, "ai_spend_reserve", {
          p_tenant: tenantId, p_worst_cents: r.worstCaseCents, p_entity: r.tags.entity, p_opportunity: r.tags.opportunity,
          p_capability: r.tags.capability, p_model: r.model, p_operation: r.operation, p_by: by,
        });
      } catch { throw new LedgerRefused("unavailable", SAY.unavailable); }
      if (ans.error) { const why = refusalOf(ans.error); throw new LedgerRefused(why, SAY[why]); }
      return typeof ans.data === "string" ? ans.data : "";
    },
    async settle(id: string, actualCents: number): Promise<void> {
      const ans = await call(db, "ai_spend_settle", { p_tenant: tenantId, p_id: id, p_actual_cents: actualCents });
      // A settle the ledger didn't take is left held: the sweep settles it at its worst case. Said in the log.
      if (ans.error) console.error(`[ai-spend] settle not recorded for ${id}: ${String(ans.error.code ?? "")}`);
    },
    async release(id: string, reason: string): Promise<void> {
      const ans = await call(db, "ai_spend_release", { p_tenant: tenantId, p_id: id, p_reason: reason.slice(0, 120) });
      if (ans.error) console.error(`[ai-spend] release not recorded for ${id}: ${String(ans.error.code ?? "")}`);
    },
  };
}
