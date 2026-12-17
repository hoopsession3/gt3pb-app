import { NextResponse } from "next/server";
import { adminFromRequest, tenantFromRequest, userFromRequest } from "@/lib/apiAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { route } from "@/lib/apiRoute";
import { PROBE_ROW, probeFact } from "@/lib/aiGatewayProbe";

// SETTINGS › AI › AI CONNECTION (2026-12-16, gw-images): the last automated check's result, read-only. Owners and admins (the AI panel's own audience). No
// gateway call here — it reads ops_heartbeat row 2, which the automated probe writes (lib/aiGatewayProbe). The answer is
// { checked, pass, at, stale }: yes/no and a time, nothing else.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const PRIVATE = { "Cache-Control": "private, no-store, max-age=0" };

async function get(req: Request) {
  const me = await userFromRequest(req);
  if (!me) return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401, headers: PRIVATE });
  if (!(await adminFromRequest(req))) return NextResponse.json({ ok: false, error: "Only an owner or an admin can see the AI connection." }, { status: 403, headers: PRIVATE });
  if (!(await tenantFromRequest(req))) return NextResponse.json({ ok: false, error: "no tenant on this session" }, { status: 401, headers: PRIVATE });
  if (!supabaseAdmin) return NextResponse.json({ ok: false, error: "not configured" }, { status: 503, headers: PRIVATE });
  const { data, error } = await supabaseAdmin.from("ops_heartbeat").select("seen_at, source").eq("id", PROBE_ROW).maybeSingle();
  if (error) return NextResponse.json({ ok: false, error: "The last check couldn't be read." }, { status: 503, headers: PRIVATE });
  const f = probeFact(data);
  return NextResponse.json({ ok: true, checked: f.checked, pass: f.pass, at: f.at, stale: f.stale }, { headers: PRIVATE });
}

export const GET = route("ai-gateway/last", get);
