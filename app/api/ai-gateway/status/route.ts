import { NextResponse } from "next/server";
import { ownerFromRequest, tenantFromRequest, userFromRequest } from "@/lib/apiAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { limitsFit } from "@/lib/rateLimit";
import { route } from "@/lib/apiRoute";
import { platformOidcToken } from "@/lib/vercelOidc";
import { gatewayStatus, oidcTokenVia, spendPaused } from "@/lib/aiGateway";

// THE AI GATEWAY, ASKED WHETHER IT KNOWS US (2026-12-16). Owners only (is_owner(), checked by the database as the caller). One NON-BILLABLE read: GET
// https://ai-gateway.vercel.sh/v1/credits with the deployment's Vercel OIDC token (lib/aiGateway.gatewayStatus). The answer is
// { authenticated, status, workloadIdentity, spendPaused, hasCredits } — never the token, never a balance.
//
// PAID INFERENCE IS NOT HERE, AND NOT ANYWHERE IN THIS RELEASE. This route takes no model and no prompt — it reads no
// body and no query — and it never calls chatJson, imageEdit or imageGenerate. Paid inference requires a separate,
// approved release with a database-backed reservation ledger; until then no route dispatches it
// (scripts/routes.aigateway.test.mjs holds every route under app/ to that).
//
// AI_SPEND_PAUSED does not stop this read (it isn't inference); it is reported as spendPaused, true unless it is exactly
// "false".
//
// THE TOKEN IS THE PLATFORM'S, NOT THE CALLER'S. It comes from lib/vercelOidc's platformOidcToken(), which reads Vercel's
// request context (or the function's VERCEL_OIDC_TOKEN) and uses a token only when its claims bind to this team, project,
// environment and deployment. This route never reads an x-vercel-oidc-token header from the
// incoming Request itself (scripts/routes.aigateway.test.mjs); what reaches the context is the platform's to fill, and the
// gateway verifies any token's signature (lib/vercelOidc says the rest).
//
// Who may ask — owners only: ownerFromRequest (is_owner(), asked of the database with the caller's own session — not a
// client flag; an admin who is not an owner is refused), then tenantFromRequest, with a
// signed-in check before it so "sign in" (401) and "not yours" (403) are told apart, and app/api/cron/digest's limits
// (lib/rateLimit, the caller's own before everyone's). Default deny: every answer but the last refuses.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const PRIVATE = { "Cache-Control": "private, no-store, max-age=0" };

async function get(req: Request) {
  const me = await userFromRequest(req);
  if (!me) return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401, headers: PRIVATE });
  if (!(await ownerFromRequest(req))) return NextResponse.json({ ok: false, error: "Only an owner can check the AI gateway." }, { status: 403, headers: PRIVATE });
  if (!(await tenantFromRequest(req))) return NextResponse.json({ ok: false, error: "no tenant on this session" }, { status: 401, headers: PRIVATE });
  if (!supabaseAdmin) return NextResponse.json({ ok: false, error: "not configured" }, { status: 503, headers: PRIVATE });
  if (!(await limitsFit(supabaseAdmin, [
    { bucket: `aigw-status:u:${me.id}`, windowMs: 60_000, max: 6 },
    { bucket: "aigw-status:all", windowMs: 60_000, max: 30 },
  ]))) return NextResponse.json({ ok: false, error: "Checked just now — try again in a minute." }, { status: 429, headers: PRIVATE });

  const s = await gatewayStatus({
    token: await oidcTokenVia(() => platformOidcToken() ?? ""),
    spendPaused: spendPaused({ AI_SPEND_PAUSED: process.env.AI_SPEND_PAUSED }),
  });
  // Field by field, so nothing gatewayStatus might one day carry rides along.
  return NextResponse.json({
    ok: true, authenticated: s.authenticated, status: s.status, workloadIdentity: s.workloadIdentity, spendPaused: s.spendPaused, hasCredits: s.hasCredits,
  }, { headers: PRIVATE });
}

export const GET = route("ai-gateway/status", get);
