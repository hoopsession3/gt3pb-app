// THE AI GATEWAY'S IDENTITY, CHECKED AUTOMATICALLY (2026-12-16, gw-images). The half-hourly production check
// (.github/workflows/production.yml → scripts/verify.prod.mjs) calls app/api/ai-gateway/probe with the same
// HEALTH_PROBE_SECRET it sends /api/health; the probe makes the one free read (GET /v1/credits) with the platform's
// claim-bound OIDC token (lib/vercelOidc) and keeps ONE fact in ops_heartbeat row 2 (0255's table, no new store): when it
// last ran, and whether it passed — source "ai-gateway:pass" or "ai-gateway:fail". A failure raises one alert (kind
// ai_gateway_identity, folded while open); 0483's ai_gateway_watchdog raises one when no check has reported in two hours.
// Settings › AI › AI connection reads the same row (app/api/ai-gateway/last). Yes/no and a time — never the token, the
// balance or the gateway's words.
export const PROBE_ROW = 2;
export const PROBE_STALE_MS = 2 * 3_600_000;
export type ProbeFact = { checked: boolean; pass: boolean | null; at: string | null; stale: boolean };

/** What ops_heartbeat row 2 says, as the owner's row shows it. */
export function probeFact(row: { seen_at?: string | null; source?: string | null } | null | undefined, now = Date.now()): ProbeFact {
  const at = row?.seen_at && Number.isFinite(Date.parse(row.seen_at)) ? new Date(row.seen_at).toISOString() : null;
  const src = row?.source ?? "";
  const pass = src === "ai-gateway:pass" ? true : src === "ai-gateway:fail" ? false : null;
  if (!at || pass === null) return { checked: false, pass: null, at: null, stale: true };
  return { checked: true, pass, at, stale: now - Date.parse(at) > PROBE_STALE_MS };
}
