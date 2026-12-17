import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { route } from "@/lib/apiRoute";
import { tokenOk } from "@/lib/webhookSignature";
import { raiseAlertOnce } from "@/lib/serverAlerts";
import { platformOidcToken } from "@/lib/vercelOidc";
import { gatewayStatus, oidcTokenVia, spendPaused } from "@/lib/aiGateway";
import { PROBE_ROW } from "@/lib/aiGatewayProbe";

// THE AUTOMATED AI CONNECTION CHECK (2026-12-16, gw-images; lib/aiGatewayProbe says the whole loop). Called by the
// half-hourly production check with x-health-probe = HEALTH_PROBE_SECRET — the scheduled check's own secret, compared
// timing-safe. FAIL CLOSED: no secret set on the site, or a wrong one, is 403 and nothing is read or written. One
// NON-BILLABLE read (GET /v1/credits) with the platform's claim-bound OIDC token; the result — pass or fail, and when — is
// kept in ops_heartbeat row 2, and a failure raises one alert. Production only: a preview answers without asking the
// gateway or writing production's row (it may share production's database). The answer is { ok, pass, at } — never the
// token, a balance or the gateway's words.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const PRIVATE = { "Cache-Control": "private, no-store, max-age=0" };

async function get(req: Request) {
  const secret = (process.env.HEALTH_PROBE_SECRET ?? "").trim();
  if (!tokenOk(req.headers.get("x-health-probe")?.trim(), secret)) return NextResponse.json({ ok: false, error: "not the probe" }, { status: 403, headers: PRIVATE });
  if (process.env.VERCEL_ENV !== "production") return NextResponse.json({ ok: true, pass: null, skipped: "not production" }, { headers: PRIVATE });
  if (!supabaseAdmin) return NextResponse.json({ ok: false, error: "not configured" }, { status: 503, headers: PRIVATE });

  const s = await gatewayStatus({
    token: await oidcTokenVia(() => platformOidcToken() ?? ""),
    spendPaused: spendPaused({ AI_SPEND_PAUSED: process.env.AI_SPEND_PAUSED }),
  });
  const pass = s.authenticated === true;
  const at = new Date().toISOString();
  const kept = await supabaseAdmin.from("ops_heartbeat").upsert({ id: PROBE_ROW, seen_at: at, source: pass ? "ai-gateway:pass" : "ai-gateway:fail" });
  if (kept.error) console.warn(`ai-gateway/probe: the result wasn't kept — ${kept.error.message}`);
  if (!pass) {
    await raiseAlertOnce({ severity: "important", category: "system", kind: "ai_gateway_identity", subjectId: "ai-gateway-identity",
      title: "AI connection check failed",
      body: s.workloadIdentity === "none"
        ? "The automated check found no workload identity for this deployment (no claim-bound Vercel OIDC token). Nothing was sent."
        : `The AI gateway refused this deployment's workload identity (HTTP ${s.status || "no answer"}). Nothing paid was attempted.`,
      link: "/crew?s=settings&a=set-ai" });
  }
  return NextResponse.json({ ok: true, pass, at }, { headers: PRIVATE });
}

export const GET = route("ai-gateway/probe", get);
