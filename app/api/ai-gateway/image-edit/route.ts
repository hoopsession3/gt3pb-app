import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { adminFromRequest, tenantFromRequest, userFromRequest } from "@/lib/apiAuth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { limitsFit } from "@/lib/rateLimit";
import { isJsonObject, route } from "@/lib/apiRoute";
import { raiseAlert } from "@/lib/serverAlerts";
import { isUuid } from "@/lib/uuid";
import { IMAGE_EDIT_MODELS, IMAGE_EDIT_PER_CALL_CAP_CENTS, MAX_INSTRUCTION_CHARS, imageEdit, spendPaused } from "@/lib/aiGateway";
import { dbReserver } from "@/lib/aiSpendLedger";
import { governed } from "@/lib/designStudio/inference";
import { gatewayProvider } from "@/lib/designStudio/gatewayProvider";

// A CONCEPT PICTURE, EDITED BY AN AI MODEL, KEPT AS A DRAFT (2026-12-16, gateway-ops). For the GVL concept-picture
// corrections first, and the Design Studio later — through the studio's own door: governed() and its gateway provider
// (lib/designStudio, PR #152's adapter, with the concept path added), not a second client. Owners and admins of the
// business. POST { imageId, instruction, model, opportunity }:
//   · DEFAULT DENY: nothing is read or reserved while AI_SPEND_PAUSED is not exactly "false" (423).
//   · Business-scoped: the source is a stored plan picture (0478) of the caller's own business, and ONLY a concept picture
//     — the approved, non-sensitive kind. Neither allowed model has a zero-data-retention route, so a partner's photo or
//     a studio render is never sent (ZDR is asked for wherever a model has one: lib/aiGateway MODELS[…].zdr).
//   · The model is on the allow-list (lib/aiGateway IMAGE_EDIT_MODELS: openai/gpt-image-2, bfl/flux-kontext-pro).
//   · ONE reservation, the gateway's: it holds its own computed worst case (imageEditWorstCaseCents) in the database
//     ledger (lib/aiSpendLedger → 0483) before anything is sent. A call over PER_CALL_CAP_CENTS is refused before the
//     ledger is asked (governed's capped ledger); a token-priced model holds the whole per-call cap, and the ledger never
//     records a call above its hold (a report above it is flagged and alerted), so the caps are hard. The $5 total and
//     the opportunity's sub-cap are the database's to refuse (402); the opportunity must be an APPROVED one — a cap row
//     of its own (gvl-correction $1, image-eval $4) — or nothing is reserved; one paid call in flight per business (409). No retries, no fallback: another try
//     is another request, so another reservation. A 5xx or a timeout after sending is settled at the worst case; actual >
//     reserved is kept, flagged in the ledger, and raised as an alert.
//   · Attributed: entity (the business), opportunity, capability "concept_render", model, operation "image_edit".
//   · The result is a NEW row in vision_plan_image_drafts (0483): never an overwrite, provenance "conceptual", linked to
//     the source picture, the model, the instruction's SHA-256 and the reservation that paid for it. Nothing here touches
//     vision_plan_images or vision_shares: a draft reaches no link. The answer is the draft's id and what it cost — never
//     the picture's bytes, a token or a balance.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;
/** No single edit may hold more than this, whatever a model's worst case says (the ledger caps the total). */
export const PER_CALL_CAP_CENTS = IMAGE_EDIT_PER_CALL_CAP_CENTS;
const PRIVATE = { "Cache-Control": "private, no-store, max-age=0" };
/** An opportunity tag as 0483 takes it: lower-case letters, digits and hyphens (approved ones have a cap row). */
const OPPORTUNITY = /^[a-z0-9][a-z0-9-]{0,40}$/;
const MAX_KEPT = 900_000;   // 0478's rule for a picture's data: URL
const no = (status: number, error: string, extra: Record<string, unknown> = {}) => NextResponse.json({ ok: false, error, ...extra }, { status, headers: PRIVATE });
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

async function post(req: Request) {
  const me = await userFromRequest(req);
  if (!me) return no(401, "Sign in first.");
  if (!(await adminFromRequest(req))) return no(403, "Only an owner or an admin can edit pictures with AI.");
  const tenant = await tenantFromRequest(req);
  if (!tenant) return no(401, "no tenant on this session");
  if (!supabaseAdmin) return no(503, "not configured");
  // The kill switch before anything else is read: a paused GT3 reserves and sends nothing.
  const env = { AI_SPEND_PAUSED: process.env.AI_SPEND_PAUSED };
  if (spendPaused(env)) return no(423, "AI spend is paused — nothing was sent and nothing was spent.", { code: "paused" });

  let body: unknown = null;
  try { body = await req.json(); } catch { /* refused below */ }
  if (!isJsonObject(body)) return no(400, "Send { imageId, instruction, model, opportunity }.");
  const imageId = typeof body.imageId === "string" ? body.imageId : "";
  const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
  const model = typeof body.model === "string" ? body.model : "";
  const opportunity = typeof body.opportunity === "string" ? body.opportunity.trim().toLowerCase() : "";
  if (!isUuid(imageId)) return no(400, "imageId is a stored picture's id.");
  if (!instruction || instruction.length > MAX_INSTRUCTION_CHARS) return no(400, `The instruction is 1–${MAX_INSTRUCTION_CHARS} characters.`);
  if (!IMAGE_EDIT_MODELS.includes(model)) return no(400, `The model must be one of: ${IMAGE_EDIT_MODELS.join(", ")}.`);
  if (!OPPORTUNITY.test(opportunity)) return no(400, "opportunity is an approved tag (lower-case letters, digits, hyphens), e.g. gvl-correction.");

  if (!(await limitsFit(supabaseAdmin, [
    { bucket: `aigw-image:u:${me.id}`, windowMs: 60_000, max: 4 },
    { bucket: "aigw-image:all", windowMs: 60_000, max: 10 },
  ]))) return no(429, "Edited just now — try again in a minute.");

  const { data: src, error: srcErr } = await supabaseAdmin.from("vision_plan_images")
    // 0478 is applied in production (the live ledger, 2026-12-17): a read that fails is a failure, said as one (503), nothing held or sent
    .select("id, plan_id, kind, label, data_url").eq("id", imageId).eq("tenant_id", tenant).maybeSingle();
  if (srcErr) return no(503, "The picture couldn't be read — try again.");
  if (!src) return no(404, "No such picture.");
  if (src.kind !== "concept") return no(422, "Only a concept picture can be sent for an AI edit — never a partner's photo or a studio render.");

  const r = await governed(
    gatewayProvider({ imageEdit, spendPaused, env: { ...env, VERCEL_ENV: process.env.VERCEL_ENV, VERCEL_DEPLOYMENT_ID: process.env.VERCEL_DEPLOYMENT_ID } }),
    dbReserver(supabaseAdmin, tenant, me.id),
    { capability: "concept_render", tags: { entity: tenant, opportunity, capability: "concept_render", operation: "image_edit" },
      input: { revisionHash: sha256(src.data_url), camera: null, sourceRefs: [src.id], prompt: instruction, sourceDataUrl: src.data_url, model } },
    { capCents: PER_CALL_CAP_CENTS },
  );
  if (!r.ok) {
    if (r.code === "paused") return no(423, "AI spend is paused — nothing was sent and nothing was spent.", { code: "paused" });
    if (r.code === "no_reservation") {
      if (/ai_spend_in_flight/.test(r.reason)) return no(409, "Another AI edit is running — try again when it's done. Nothing was sent.", { code: "in_flight" });
      if (/ai_spend_cap|over the \d+¢ cap/.test(r.reason)) return no(402, "The AI spend cap would be passed — nothing was sent.", { code: "cap" });
      if (/not an approved opportunity/.test(r.reason)) return no(403, "That opportunity isn't approved for AI spend — nothing was sent.", { code: "opportunity" });
      return no(503, "The spend ledger refused or couldn't be asked — nothing was sent.", { code: "no_reservation" });
    }
    if (/workload identity|No gateway credential/.test(r.reason)) return no(503, "The AI gateway's workload identity isn't available — nothing was sent.", { code: "no_credential" });
    return no(502, r.reason, { code: "failed" });
  }
  const out = r.output as { dataUrl: string; model: string; promptHash: string; worstCaseCents?: number; reportedCents?: number; overReserved?: boolean };
  if (out.overReserved) {
    await raiseAlert({ severity: "important", category: "money", kind: "ai_spend_over_reserved", subjectId: r.reservationId,
      title: "An AI edit cost more than was held",
      body: `${model} reported ${(out.reportedCents ?? r.costCents).toFixed(2)}¢ against ${(out.worstCaseCents ?? 0).toFixed(2)}¢ held (${opportunity}). The ledger counted the hold and kept the report; check the provider's bill and the per-call cap.`,
      link: "/crew?s=settings&a=set-ai" });
  }
  if (out.dataUrl.length > MAX_KEPT) return no(422, "The edited picture is too large to keep (it was paid for and counted).", { code: "too_large", costCents: r.costCents });

  const label = `AI concept edit of “${String(src.label ?? "a picture").slice(0, 120)}”`;
  const { data: draft, error: insErr } = await supabaseAdmin.from("vision_plan_image_drafts").insert({
    tenant_id: tenant, plan_id: src.plan_id, source_image_id: src.id, kind: "concept", provenance: "conceptual", label,
    data_url: out.dataUrl, model, prompt_sha256: out.promptHash, source_sha256: sha256(src.data_url),
    reservation_id: r.reservationId, created_by: me.id,
  }).select("id").single();
  if (insErr || !draft) return no(500, "The edit was made and counted, but the draft couldn't be kept.", { code: "not_kept", costCents: r.costCents });

  return NextResponse.json({
    ok: true, draftId: draft.id, published: false, provenance: "conceptual", model,
    costCents: r.costCents, reservedCents: out.worstCaseCents ?? null, overReserved: out.overReserved === true,
  }, { headers: PRIVATE });
}

export const POST = route("ai-gateway/image-edit", post);
