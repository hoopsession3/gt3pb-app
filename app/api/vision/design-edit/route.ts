import { NextResponse } from "next/server";
import { adminFromRequest } from "@/lib/apiAuth";
import { isJsonObject, route } from "@/lib/apiRoute";
import { interpret, modelVia } from "@/lib/designStudio/interpret";
import { NO_OPPORTUNITY, studioInference, TAG_ID } from "@/lib/designStudio/inference";
import { validateDoc, type DesignDoc } from "@/lib/designStudio/model";

export const runtime = "nodejs";

// A DESIGN EDIT IN PLAIN WORDS (the Design Studio, 2026-12-16). An owner or admin sends the design and an instruction.
// The deterministic rules answer what they can (no inference, no cost); anything else goes through the ONE governed
// door (lib/designStudio/inference) — a reservation before any dispatch — whose provider is PAUSED until the AI gateway
// is plugged in, so today it answers "paused" and nothing is sent anywhere. Whatever answers, the operations are checked
// against the design and applied all or none; the design itself is never stored here (the studio saves revisions).
async function post(req: Request) {
  if (!(await adminFromRequest(req))) return NextResponse.json({ ok: false, error: "Only an owner or admin can edit a design." }, { status: 403 });
  let body: unknown = null;
  try { body = await req.json(); } catch { /* a 400 below */ }
  if (!isJsonObject(body)) return NextResponse.json({ ok: false, error: "Send a design and an instruction." }, { status: 400 });
  const b = body as { doc?: unknown; instruction?: unknown; opportunity?: unknown };
  const instruction = typeof b.instruction === "string" ? b.instruction.slice(0, 500) : "";
  if (!instruction.trim()) return NextResponse.json({ ok: false, error: "Say what to change." }, { status: 400 });
  const doc = b.doc as DesignDoc;
  if (!isJsonObject(b.doc) || validateDoc(doc).length) return NextResponse.json({ ok: false, error: "That isn't a sound design." }, { status: 400 });
  const opportunity = typeof b.opportunity === "string" && TAG_ID.test(b.opportunity) ? b.opportunity : NO_OPPORTUNITY;
  const { provider, reserver } = studioInference();
  const r = await interpret(doc, instruction, { model: modelVia(provider, reserver, { entity: "gt3", opportunity }) });
  return NextResponse.json(r.ok ? { ok: true, source: r.source, ops: r.ops, said: r.said, hash: r.hash } : { ok: false, source: r.source, reason: r.reason, errors: r.errors ?? [], paused: provider.status().available === false && r.source === "model" });
}

export const POST = route("vision/design-edit", post);
