// THE AI GATEWAY CLIENT (released apart from the Design Studio work, 2026-12-16). Server side only. One door to Vercel AI
// Gateway's OpenAI-compatible endpoint, so the provider behind a model can change without the callers changing.
//
// ┌─ WHAT REACHES PAID INFERENCE (2026-12-16, gw-images) ────────────────────────────────────────────────────────────────┐
// │ Exactly one route: app/api/ai-gateway/image-edit (owner-only), which calls imageEdit with the database-backed       │
// │ ledger (lib/aiSpendLedger → 0483's ai_spend_reserve / settle / release, per business, capped, one in flight).        │
// │ chatJson and imageGenerate stay unreachable (scripts/routes.aigateway.test.mjs holds every file to that list). The  │
// │ status and probe routes call gatewayStatus alone: a NON-BILLABLE GET of /v1/credits. An in-memory reserver is not   │
// │ acceptable for real spend; the tests use one only to drive this file.                                              │
// └─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
//
// The rules this file enforces before a single byte of paid inference leaves the server — in this order, each one before
// any network:
//   1. The kill switch. AI_SPEND_PAUSED is ON unless it says exactly "false": unset, empty or anything else is paused and
//      throws PausedError. A paused GT3 spends nothing.
//   2. The allowlist. Only a model listed in MODELS, with its worst-case unit prices, can be called (UnknownModelError).
//   3. The tags. Every call is attributed (entity, opportunity, capability, model, operation); a tag that is missing or
//      isn't a short id is refused (TagError). They go to the gateway as providerOptions.gateway.tags (its custom
//      reporting) and come back to the caller with the result.
//   4. The reservation. The caller hands in a SpendReserver. Its reserve(worstCase) must return an id before dispatch;
//      no reserver, a throw, or an empty id means no request (NoReservationError). A 2xx answer is SETTLED at its
//      reported usage (at the worst case when the answer carries none); a refused or failed request is RELEASED.
//   5. No automatic retries and no fallbacks: one call is one request to one model. A caller that tries again makes a new
//      call, so a new reservation.
//   6. Zero data retention: providerOptions.gateway.zeroDataRetention is sent true unless a caller turns it off; the
//      gateway then routes only to providers with a ZDR agreement (or refuses with no_zdr_providers_available).
//
// Credentials: Vercel OIDC (workload identity), no personal key. For paid calls the token comes ONLY from
// lib/vercelOidc's platformOidcToken(), which reads the platform's request context (or the function's VERCEL_OIDC_TOKEN)
// and returns a token only when its claims bind to this team, project, environment and deployment. Whatever source is
// used (a test's getter included), credential() re-checks the binding: there is no unchecked fallback. This file imports
// no package, keeps no token and never reads a request header for one. AI_GATEWAY_API_KEY, when it is in the env a call
// is given (or, with none given, in the process), overrides the OIDC token for chatJson AND imageEdit alike; the image-edit
// route hands imageEdit an env without it (only the spend switch and platform facts), and the status read never uses it
// (it reports on workload identity). This file never logs, returns or throws a token.

import { errorMessage } from "./errorMessage";
import { bindingProblem, platformOidcToken } from "./vercelOidc";

export const GATEWAY_BASE = "https://ai-gateway.vercel.sh/v1";

// ── the allowlist: worst-case unit prices, in US cents ─────────────────────────────────────────────────────────────────
// Prices are the dearest rate the gateway lists for the model (input priced at its cache-write rate where one exists),
// so a reservation is never smaller than the bill. CONFIRM against the gateway's model list before spend is turned on.
export type TextModel = { kind: "text"; inCentsPerMTok: number; outCentsPerMTok: number; maxOutputTokens: number; zdr: boolean };
/** An image model's worst case for ONE image. Flat-priced models charge per image; token-priced ones (gpt-image) are
 *  bounded by the most input and output tokens one edit can use at the size and quality this file asks for. */
export type ImageModel = { kind: "image"; centsPerImage: number; zdr: boolean;
  /** Set for models the image-edit path may call: how the call is priced and what it is asked for. */
  edit?: { priced: "flat" } | {
    priced: "tokens";
    /** Text input, image input (input_tokens_details.image_tokens) and output, in cents per million tokens. */
    inCentsPerMTok: number; imageInCentsPerMTok: number; outCentsPerMTok: number;
    /** What one call reserves — and is recorded at, at most: the per-call cap. A token-priced edit has no hard ceiling of
     *  its own (the provider decides the tokens), so its hold is the cap, and a report above it is flagged, not counted. */
    reserveCents: number } };
/** No single image edit may hold — or be recorded at — more than this (app/api/ai-gateway/image-edit uses the same). */
export const IMAGE_EDIT_PER_CALL_CAP_CENTS = 50;
export type ModelInfo = TextModel | ImageModel;
export const MODELS: Readonly<Record<string, ModelInfo>> = {
  "anthropic/claude-sonnet-5": { kind: "text", inCentsPerMTok: 375, outCentsPerMTok: 1500, maxOutputTokens: 4096, zdr: true },
  "anthropic/claude-haiku-4.5": { kind: "text", inCentsPerMTok: 125, outCentsPerMTok: 500, maxOutputTokens: 4096, zdr: true },
  "google/gemini-3-pro-image": { kind: "image", centsPerImage: 15, zdr: false },
  // The image-edit allow-list (confirmed on the gateway's catalog 2026-12-16: both are served at /v1/images/edits; neither
  // has a zero-data-retention route, so a source picture goes to the provider — only concept pictures are sent, never a
  // partner's photo; see app/api/ai-gateway/image-edit). gpt-image-2: $5 / M input, $30 / M output tokens; at medium
  // quality and 1024 px an edit is bounded by 10k input (instruction + source picture) and 8k output tokens = 29 cents.
  // flux-kontext-pro: $0.04 an image, flat. gpt-image-2 reserves the per-call cap (50¢), since its tokens are the
  // provider's to decide; image-input tokens are priced at $10 / M (the catalog lists no separate rate: gpt-image-1's,
  // the dearer reading — OWNER SIGN-OFF on these prices before spend is switched on).
  "openai/gpt-image-2": { kind: "image", centsPerImage: 50, zdr: false, edit: { priced: "tokens", inCentsPerMTok: 500, imageInCentsPerMTok: 1000, outCentsPerMTok: 3000, reserveCents: 50 } },
  "bfl/flux-kontext-pro": { kind: "image", centsPerImage: 4, zdr: false, edit: { priced: "flat" } },
};

/** A token is at least one byte, so a request's bytes bound its input tokens; FRAME_TOKENS covers the chat framing. */
export const FRAME_TOKENS = 1024;

// ── errors (typed, so a route can say what happened without a message match) ───────────────────────────────────────
export class GatewayError extends Error {
  constructor(public code: string, message: string, public status?: number) { super(message); this.name = "GatewayError"; }
}
export class PausedError extends GatewayError { constructor() { super("paused", "AI spend is paused (AI_SPEND_PAUSED)."); this.name = "PausedError"; } }
export class UnknownModelError extends GatewayError { constructor(m: string) { super("unknown_model", `Model not on the allowlist: ${m.slice(0, 80)}`); this.name = "UnknownModelError"; } }
export class TagError extends GatewayError { constructor(m: string) { super("bad_tags", m); this.name = "TagError"; } }
export class NoReservationError extends GatewayError { constructor(m = "No spend reservation: nothing was sent.") { super("no_reservation", m); this.name = "NoReservationError"; } }
export class NoCredentialError extends GatewayError { constructor() { super("no_credential", "No gateway credential (a Vercel OIDC token or AI_GATEWAY_API_KEY)."); this.name = "NoCredentialError"; } }
export class SchemaError extends GatewayError { constructor(m: string) { super("bad_output", m); this.name = "SchemaError"; } }

// ── attribution ───────────────────────────────────────────────────────────────────────────────────────────────────
export type Tags = { entity: string; opportunity: string; capability: string; model: string; operation: string };
const TAG_VALUE = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,79}$/;
export function checkTags(t: Partial<Tags> | null | undefined, model: string, operation: string): Tags {
  const tags = { entity: t?.entity, opportunity: t?.opportunity, capability: t?.capability, model, operation } as Record<string, unknown>;
  for (const [k, v] of Object.entries(tags)) {
    if (typeof v !== "string" || !TAG_VALUE.test(v)) throw new TagError(`Tag "${k}" must be a short id (letters, digits, _.:/-).`);
  }
  return tags as Tags;
}
export const gatewayTags = (t: Tags) => (Object.keys(t) as (keyof Tags)[]).map((k) => `${k}:${t[k]}`);

// ── the reservation contract ────────────────────────────────────────────────────────────────────────────────────────
export type Reservation = { worstCaseCents: number; model: string; operation: string; tags: Tags };
export interface SpendReserver {
  /** Hold the worst case against a budget. Returns the reservation's id; throws (or returns "") when it can't fit. */
  reserve(r: Reservation): Promise<string>;
  /** The call was answered: replace the hold with what it cost. */
  settle(id: string, actualCents: number): Promise<void>;
  /** The call failed or was refused before it could cost anything: drop the hold. */
  release(id: string, reason: string): Promise<void>;
}

export type Deps = {
  reserver: SpendReserver;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  /** A source of the OIDC token (tests). Without it, platformOidcToken() is read. Either way the token must bind. */
  token?: string | null | (() => Promise<string | undefined> | string | undefined);
  timeoutMs?: number;
};

/** Spend is on only when AI_SPEND_PAUSED is exactly "false": no trimming, no case folding — " FALSE " and "False" stay paused. */
export const spendPaused = (env: Record<string, string | undefined>) => env.AI_SPEND_PAUSED !== "false";

async function credential(d: Deps, env: Record<string, string | undefined>): Promise<string> {
  const key = env.AI_GATEWAY_API_KEY?.trim();
  if (key) return key;
  const bindEnv = { VERCEL_OIDC_TOKEN: env.VERCEL_OIDC_TOKEN, VERCEL_ENV: env.VERCEL_ENV, VERCEL_DEPLOYMENT_ID: env.VERCEL_DEPLOYMENT_ID };
  let t: string | null | undefined;
  try { t = typeof d.token === "function" ? await d.token() : d.token != null ? d.token : platformOidcToken(d.env ? bindEnv : undefined); } catch { t = null; }
  const tok = typeof t === "string" ? t.trim() : "";
  // Re-checked whatever the source: a token that does not bind to this workload is no credential.
  if (!tok || bindingProblem(tok, bindEnv) !== null) throw new NoCredentialError();
  return tok;
}

type Prepared = { env: Record<string, string | undefined>; info: ModelInfo; tags: Tags };
/** Steps 1–3: everything that must be true before a reservation is asked for. Throws; never touches the network. */
function prepare(d: Deps | undefined, model: string, operation: string, tags: Partial<Tags>, kind: ModelInfo["kind"]): Prepared {
  if (typeof window !== "undefined") throw new GatewayError("client_side", "The AI gateway is server side only.");
  // The switches and platform facts this file reads, by name (scripts/env.audit.mjs holds them declared in lib/envSchema).
  // The OIDC token itself is read only through lib/vercelOidc (never from the process here), and must bind (credential()).
  const env = d?.env ?? {
    AI_SPEND_PAUSED: process.env.AI_SPEND_PAUSED, AI_GATEWAY_API_KEY: process.env.AI_GATEWAY_API_KEY,
    VERCEL_ENV: process.env.VERCEL_ENV, VERCEL_DEPLOYMENT_ID: process.env.VERCEL_DEPLOYMENT_ID,
  };
  if (spendPaused(env)) throw new PausedError();
  const info = Object.prototype.hasOwnProperty.call(MODELS, model) ? MODELS[model] : undefined;
  if (!info || info.kind !== kind) throw new UnknownModelError(model);
  return { env, info, tags: checkTags(tags, model, operation) };
}

async function reserveOrRefuse(d: Deps | undefined, r: Reservation): Promise<string> {
  if (!d?.reserver || typeof d.reserver.reserve !== "function") throw new NoReservationError();
  if (!Number.isFinite(r.worstCaseCents) || r.worstCaseCents <= 0) throw new NoReservationError("The worst case could not be bounded: nothing was sent.");
  let id: string;
  try { id = await d.reserver.reserve(r); } catch (e) { throw new NoReservationError(`The reservation was refused: ${errorMessage(e, 120)}`); }
  if (typeof id !== "string" || !id) throw new NoReservationError();
  return id;
}

// ── the request's workload identity ──────────────────────────────────────────────────────────────────────────────
/** The workload's OIDC token, from the getter the route hands in — lib/vercelOidc's platformOidcToken, which reads
 *  Vercel's request context, not anything the client sent. Null when it has none or fails; its error (which could name
 *  the token's state) is dropped, never passed on. */
export async function oidcTokenVia(get: () => Promise<string> | string): Promise<string | null> {
  try {
    const t = await get();
    return typeof t === "string" && t.trim() ? t.trim() : null;
  } catch {
    return null;
  }
}

// ── the status read: authenticated or not, and nothing billable ─────────────────────────────────────────────────────
// GET /v1/credits is an account read (the team's balance), not inference: it costs nothing. It is the one gateway call
// this release can make. What comes back to the route is four facts and a yes/no — never the token, never a balance.
export type GatewayStatus = {
  authenticated: boolean;
  /** The gateway's HTTP status; 0 when no request was made (no token) or none came back (network, timeout). */
  status: number;
  workloadIdentity: "vercel-oidc" | "none";
  spendPaused: boolean;
  /** Whether the balance is above zero, when the gateway said; null when it didn't (or the read was refused). */
  hasCredits: boolean | null;
};
export async function gatewayStatus(o: { token: string | null | undefined; spendPaused: boolean; fetch?: typeof fetch; timeoutMs?: number }): Promise<GatewayStatus> {
  if (typeof window !== "undefined") throw new GatewayError("client_side", "The AI gateway is server side only.");
  const token = typeof o.token === "string" ? o.token.trim() : "";
  const base = { spendPaused: o.spendPaused === true, hasCredits: null } as const;
  if (!token) return { ...base, authenticated: false, status: 0, workloadIdentity: "none" };
  const f = o.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(`${GATEWAY_BASE}/credits`, {
      method: "GET",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
    });
  } catch {
    return { ...base, authenticated: false, status: 0, workloadIdentity: "vercel-oidc" };
  }
  const status = Number.isInteger(res.status) ? res.status : 0;
  if (!res.ok) return { ...base, authenticated: false, status, workloadIdentity: "vercel-oidc" };
  let hasCredits: boolean | null = null;
  try {
    const b = (await res.json()) as { balance?: unknown } | null;
    const n = typeof b?.balance === "number" ? b.balance : typeof b?.balance === "string" && b.balance.trim() ? Number(b.balance) : NaN;
    hasCredits = Number.isFinite(n) ? n > 0 : null;
  } catch { hasCredits = null; }
  return { authenticated: true, status, workloadIdentity: "vercel-oidc", spendPaused: base.spendPaused, hasCredits };
}

// ── chatJson: a schema-constrained answer from a text model ─────────────────────────────────────────────────────────
export type JsonSchema = {
  type?: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
  properties?: Record<string, JsonSchema>; required?: string[]; additionalProperties?: boolean;
  items?: JsonSchema; maxItems?: number; minItems?: number; enum?: unknown[]; maxLength?: number; minLength?: number;
  minimum?: number; maximum?: number; description?: string;
};
export type ChatJsonRequest = {
  model: string; operation: string; tags: Omit<Tags, "model" | "operation">;
  system: string; user: string; schema: JsonSchema; toolName: string; toolDescription?: string;
  maxOutputTokens?: number; zeroDataRetention?: boolean;
};
export type ChatJsonResult<T> = { data: T; tags: Tags; reservationId: string; worstCaseCents: number; actualCents: number; usage: { input: number | null; output: number | null } };

/** The body the gateway receives (exported so a test, and the bound, see exactly what is sent). */
export function chatBody(req: ChatJsonRequest, tags: Tags, maxOut: number) {
  return {
    model: req.model,
    messages: [{ role: "system", content: req.system }, { role: "user", content: req.user }],
    tools: [{ type: "function", function: { name: req.toolName, description: req.toolDescription ?? "", parameters: req.schema } }],
    tool_choice: { type: "function", function: { name: req.toolName } },
    max_tokens: maxOut,
    temperature: 0,
    stream: false,
    providerOptions: { gateway: { tags: gatewayTags(tags), user: tags.entity, zeroDataRetention: req.zeroDataRetention !== false } },
  };
}
export const textWorstCaseCents = (bodyBytes: number, maxOut: number, m: TextModel) =>
  ((bodyBytes + FRAME_TOKENS) * m.inCentsPerMTok + maxOut * m.outCentsPerMTok) / 1e6;

export async function chatJson<T = unknown>(req: ChatJsonRequest, d: Deps): Promise<ChatJsonResult<T>> {
  const p = prepare(d, req.model, req.operation, req.tags, "text");
  const info = p.info as TextModel;
  if (req.zeroDataRetention !== false && !info.zdr) throw new GatewayError("no_zdr", "This model has no zero-data-retention route.");
  const maxOut = Math.min(info.maxOutputTokens, Math.max(1, Math.floor(req.maxOutputTokens ?? info.maxOutputTokens)));
  const body = JSON.stringify(chatBody(req, p.tags, maxOut));
  const worst = textWorstCaseCents(new TextEncoder().encode(body).length, maxOut, info);
  const token = await credential(d, p.env);                       // before the hold: no credential, no reservation
  const id = await reserveOrRefuse(d, { worstCaseCents: worst, model: req.model, operation: req.operation, tags: p.tags });
  const f = d.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(`${GATEWAY_BASE}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-gt3-operation": p.tags.operation, "x-gt3-capability": p.tags.capability },
      body,
      signal: AbortSignal.timeout(d.timeoutMs ?? 60_000),
    });
  } catch (e) {
    await d.reserver.release(id, "network");
    throw new GatewayError("network", `The gateway could not be reached: ${String((e as Error)?.name ?? "error")}`);
  }
  if (!res.ok) {
    await d.reserver.release(id, `http_${res.status}`);
    let type = "";
    try { type = String(((await res.json()) as { type?: string })?.type ?? ""); } catch { /* no body */ }
    throw new GatewayError(type || "http", `The gateway refused the call (${res.status}${type ? `, ${type}` : ""}).`, res.status);
  }
  // Answered: it cost something. Settle before looking at what came back, so a bad answer is still paid for, once.
  let json: { usage?: { prompt_tokens?: number; completion_tokens?: number }; choices?: { message?: { tool_calls?: { function?: { name?: string; arguments?: string } }[] } }[] } | null = null;
  try { json = await res.json(); } catch { json = null; }
  const inT = num(json?.usage?.prompt_tokens), outT = num(json?.usage?.completion_tokens);
  const actual = inT != null && outT != null ? Math.min(worst, (inT * info.inCentsPerMTok + outT * info.outCentsPerMTok) / 1e6) : worst;
  await d.reserver.settle(id, actual);
  const call = json?.choices?.[0]?.message?.tool_calls?.[0]?.function;
  if (!call || call.name !== req.toolName || typeof call.arguments !== "string") throw new SchemaError("The model didn't answer with the required tool call.");
  let data: unknown;
  try { data = JSON.parse(call.arguments); } catch { throw new SchemaError("The model's answer isn't JSON."); }
  const errs = validateJson(data, req.schema);
  if (errs.length) throw new SchemaError(`The model's answer doesn't fit the schema: ${errs.slice(0, 3).join("; ")}`);
  return { data: data as T, tags: p.tags, reservationId: id, worstCaseCents: worst, actualCents: actual, usage: { input: inT, output: outT } };
}
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);

// ── images ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export type ImageRequest = { model: string; tags: Omit<Tags, "model" | "operation">; prompt: string; sourceRefs?: string[]; count?: number };
/** The image-edit worst case for one image, in cents (exported so the route and the tests see the same bound). */
export function imageEditWorstCaseCents(m: ImageModel): number {
  if (!m.edit) return NaN;
  if (m.edit.priced === "flat") return m.centsPerImage;
  return Math.min(m.edit.reserveCents, IMAGE_EDIT_PER_CALL_CAP_CENTS);
}
export const IMAGE_EDIT_MODELS = Object.freeze(Object.keys(MODELS).filter((k) => MODELS[k].kind === "image" && !!(MODELS[k] as ImageModel).edit));
export const MAX_INSTRUCTION_CHARS = 1000;

export type ImageEditRequest = { model: string; tags: Omit<Tags, "model" | "operation">; instruction: string; source: string };
export type ImageEditResult = {
  /** The edited picture as a data: URL (as the gateway returned it; the route checks its kind and size before keeping it). */
  dataUrl: string; tags: Tags; reservationId: string; worstCaseCents: number; actualCents: number;
  /** What the provider reported; above the hold it is flagged (overReserved, the route alerts) but recorded at the hold. */
  reportedCents: number;
  overReserved: boolean;
};

/** ONE edit of ONE picture through POST /v1/images/edits. The order is chatJson's — kill switch, allow-list, tags,
 *  credential, reservation, then the one request — with the settlement rules an image needs: a 2xx is settled at its
 *  reported usage (flat-priced: its price); a 4xx (refused before any work) is released; a 5xx, a timeout or a network
 *  failure is SETTLED AT THE WORST CASE, because the provider may have made — and charged for — the picture we never
 *  received. No retries, no fallback model: another try is another call, so another reservation. */
export async function imageEdit(req: ImageEditRequest, d: Deps): Promise<ImageEditResult> {
  const p = prepare(d, req.model, "image_edit", req.tags, "image");
  const info = p.info as ImageModel;
  if (!info.edit) throw new UnknownModelError(req.model);
  const instruction = typeof req.instruction === "string" ? req.instruction.trim() : "";
  if (!instruction || instruction.length > MAX_INSTRUCTION_CHARS) throw new GatewayError("bad_instruction", `An instruction is 1–${MAX_INSTRUCTION_CHARS} characters.`);
  if (typeof req.source !== "string" || !/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(req.source)) throw new GatewayError("bad_source", "The source must be a stored picture (a WebP, JPEG or PNG).");
  const worst = imageEditWorstCaseCents(info);
  const token = await credential(d, p.env);                       // before the hold: no credential, no reservation
  const id = await reserveOrRefuse(d, { worstCaseCents: worst, model: req.model, operation: "image_edit", tags: p.tags });
  const body = JSON.stringify({
    model: req.model, prompt: instruction, images: [{ image_url: req.source }], n: 1,
    ...(info.edit.priced === "tokens" ? { size: "1024x1024", quality: "medium", output_format: "jpeg", output_compression: 82 } : {}),
    response_format: "b64_json",
    providerOptions: {
      // Zero data retention wherever the model has a ZDR route (MODELS[…].zdr, from the gateway's catalog); asking for it
      // where none exists would refuse every call — today neither edit model has one, which is why only concept pictures
      // (never a partner's photo) may be sent (app/api/ai-gateway/image-edit).
      gateway: { tags: gatewayTags(p.tags), user: p.tags.entity, zeroDataRetention: info.zdr },
      ...(info.edit.priced === "flat" ? { blackForestLabs: { outputFormat: "jpeg" } } : {}),
    },
  });
  const f = d.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(`${GATEWAY_BASE}/images/edits`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-gt3-operation": "image_edit", "x-gt3-capability": p.tags.capability },
      body,
      signal: AbortSignal.timeout(d.timeoutMs ?? 120_000),
    });
  } catch (e) {
    await d.reserver.settle(id, worst);                            // sent, no answer: it may have been made and charged
    const timedOut = (e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError";
    throw new GatewayError(timedOut ? "timeout" : "network", timedOut ? "The gateway didn't answer in time; the worst case was counted." : "The gateway could not be reached; the worst case was counted.");
  }
  // A 5xx — or a 408, the gateway's own "it took too long" — may have made, and charged for, the picture we never got.
  if (res.status >= 500 || res.status === 408) {
    await d.reserver.settle(id, worst);
    throw new GatewayError("http", `The gateway failed (${res.status}); the worst case was counted.`, res.status);
  }
  if (!res.ok) {
    await d.reserver.release(id, `http_${res.status}`);
    let type = "";
    try { type = String(((await res.json()) as { type?: string; error?: { type?: string } })?.type ?? ""); } catch { /* no body */ }
    throw new GatewayError(type || "http", `The gateway refused the edit (${res.status}${type ? `, ${type}` : ""}).`, res.status);
  }
  let json: { data?: { b64_json?: string }[]; usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { text_tokens?: number; image_tokens?: number } } } | null = null;
  try { json = await res.json(); } catch { json = null; }
  // What the provider reported. Image-input tokens are priced as images (input_tokens_details.image_tokens); with no split
  // given, every input token is priced at the dearer image rate. No usable usage → the worst case.
  let reported = worst;
  if (info.edit.priced === "tokens") {
    const u = json?.usage;
    const inT = num(u?.input_tokens), outT = num(u?.output_tokens);
    if (inT != null && outT != null) {
      const imgT = num(u?.input_tokens_details?.image_tokens), txtT = num(u?.input_tokens_details?.text_tokens);
      const [img, txt] = imgT != null && txtT != null && imgT + txtT <= inT ? [inT - txtT, txtT] : [inT, 0];
      reported = (txt * info.edit.inCentsPerMTok + img * info.edit.imageInCentsPerMTok + outT * info.edit.outCentsPerMTok) / 1e6;
    }
  }
  // Recorded at most at the hold (the per-call cap): a report above it is flagged — the route alerts — never counted past it.
  const actual = Math.min(reported, worst);
  await d.reserver.settle(id, reported);                           // answered: paid for; the ledger records least(reported, hold)
  const b64 = json?.data?.[0]?.b64_json;
  if (typeof b64 !== "string" || !/^[A-Za-z0-9+/=]+$/.test(b64)) throw new SchemaError("The gateway answered without a picture (it was still counted).");
  const head = Buffer.from(b64.slice(0, 24), "base64");
  const mime = head[0] === 0xff && head[1] === 0xd8 ? "jpeg" : head[0] === 0x89 && head[1] === 0x50 ? "png" : head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP" ? "webp" : "";
  if (!mime) throw new SchemaError("The gateway's picture isn't a JPEG, PNG or WebP (it was still counted).");
  return { dataUrl: `data:image/${mime};base64,${b64}`, tags: p.tags, reservationId: id, worstCaseCents: worst, actualCents: actual, reportedCents: reported, overReserved: reported > worst };
}
/** Generating from nothing isn't wired: the same guard path, and the hold is dropped before anything is sent. */
export async function imageGenerate(req: ImageRequest, d: Deps): Promise<never> {
  const p = prepare(d, req.model, "image_generate", req.tags, "image");
  await credential(d, p.env);
  const id = await reserveOrRefuse(d, { worstCaseCents: (p.info as ImageModel).centsPerImage, model: req.model, operation: "image_generate", tags: p.tags });
  await d.reserver.release(id, "not_implemented");
  throw new GatewayError("not_implemented", "image_generate isn't wired to the gateway yet; nothing was sent.");
}

// ── a small JSON-schema check (the subset the schemas here use) ────────────────────────────────────────────────────
export function validateJson(v: unknown, s: JsonSchema, path = "$"): string[] {
  const out: string[] = [];
  if (s.enum && !s.enum.some((e) => e === v)) return [`${path} is not one of the allowed values`];
  switch (s.type) {
    case undefined: break;
    case "object": {
      if (!v || typeof v !== "object" || Array.isArray(v)) return [`${path} should be an object`];
      const o = v as Record<string, unknown>;
      for (const r of s.required ?? []) if (!Object.prototype.hasOwnProperty.call(o, r)) out.push(`${path}.${r} is required`);
      for (const k of Object.keys(o)) {
        const sub = s.properties && Object.prototype.hasOwnProperty.call(s.properties, k) ? s.properties[k] : undefined;
        if (sub) out.push(...validateJson(o[k], sub, `${path}.${k}`));
        else if (s.additionalProperties === false) out.push(`${path}.${k} is not allowed`);
      }
      break;
    }
    case "array":
      if (!Array.isArray(v)) return [`${path} should be an array`];
      if (s.maxItems != null && v.length > s.maxItems) out.push(`${path} has more than ${s.maxItems} items`);
      if (s.minItems != null && v.length < s.minItems) out.push(`${path} has fewer than ${s.minItems} items`);
      if (s.items) v.forEach((x, i) => out.push(...validateJson(x, s.items!, `${path}[${i}]`)));
      break;
    case "string":
      if (typeof v !== "string") return [`${path} should be a string`];
      if (s.maxLength != null && v.length > s.maxLength) out.push(`${path} is too long`);
      if (s.minLength != null && v.length < s.minLength) out.push(`${path} is too short`);
      break;
    case "number": case "integer":
      if (typeof v !== "number" || !Number.isFinite(v) || (s.type === "integer" && !Number.isInteger(v))) return [`${path} should be a ${s.type}`];
      if (s.minimum != null && v < s.minimum) out.push(`${path} is below ${s.minimum}`);
      if (s.maximum != null && v > s.maximum) out.push(`${path} is above ${s.maximum}`);
      break;
    case "boolean": if (typeof v !== "boolean") out.push(`${path} should be a boolean`); break;
    case "null": if (v !== null) out.push(`${path} should be null`); break;
  }
  return out;
}
