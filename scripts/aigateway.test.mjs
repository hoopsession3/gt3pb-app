// THE AI GATEWAY CLIENT (lib/aiGateway.ts, released 2026-12-16 apart from the Design Studio work). On a stand-in fetch: no network, no
// key, no spend. Proves the order of the gates — paused → nothing; no reservation → nothing; a 2xx is settled, a failure
// released; the tags go out and come back; no retries; zero data retention asked for; images take the same guard path.
import { loadTs } from "./search.read.mjs";
const G = loadTs("lib/aiGateway.ts");
let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → ${JSON.stringify(got)?.slice(0, 400)}` : "")); } };
const rejects = async (p) => { try { await p; return null; } catch (e) { return e; } };

// Made-up, unsigned tokens shaped as Vercel issues them; the stand-in fetch never sends them anywhere. A token is a
// credential only when its claims bind to gt3pb-app on the GT3 team in this environment (lib/vercelOidc).
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const NOW = Math.floor(Date.now() / 1000);
const jwt = (over = {}) => [b64({ typ: "JWT", alg: "RS256", kid: "made-up" }), b64({ iss: "https://oidc.vercel.com/gt-3-pb", aud: "https://vercel.com/gt-3-pb", sub: "owner:gt-3-pb:project:gt3pb-app:environment:production", iat: NOW - 60, nbf: NOW - 60, exp: NOW + 7000, owner: "gt-3-pb", owner_id: "team_5q7q7djybH1FRHPVUGmEPdhS", project: "gt3pb-app", project_id: "prj_rB31OX5imDPpkfhUqButrvAQZHTy", environment: "production", ...over }), "c2ln"].join(".");
const TOK = jwt();
const LIVE = { AI_SPEND_PAUSED: "false", VERCEL_ENV: "production", VERCEL_OIDC_TOKEN: TOK };
const TAGS = { entity: "gt3", opportunity: "opp_test_1", capability: "design_studio" };
const SCHEMA = { type: "object", additionalProperties: false, required: ["ops"], properties: { ops: { type: "array", maxItems: 3, items: { type: "string" } } } };
const REQ = { model: "anthropic/claude-sonnet-5", operation: "design_edit", tags: TAGS, system: "sys", user: "make it warmer", schema: SCHEMA, toolName: "design_ops", maxOutputTokens: 1000 };
function spyFetch(answer) { const calls = []; const f = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return typeof answer === "function" ? answer() : answer; }; f.calls = calls; return f; }
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const good = (args = { ops: ["a"] }, usage = { prompt_tokens: 500, completion_tokens: 100 }) => json(200, { choices: [{ message: { tool_calls: [{ function: { name: "design_ops", arguments: JSON.stringify(args) } }] } }], usage });
function ledger({ refuse = false, id = "res_1" } = {}) {
  const log = [];
  return { log, reserve: async (r) => { log.push(["reserve", r]); if (refuse) throw new Error("over budget"); return id; }, settle: async (i, c) => { log.push(["settle", i, c]); }, release: async (i, why) => { log.push(["release", i, why]); } };
}

// ── 1. the kill switch: paused by default, and nothing happens before it ─────────────────────────────────────────────
for (const env of [{}, { AI_SPEND_PAUSED: "" }, { AI_SPEND_PAUSED: "true" }, { AI_SPEND_PAUSED: "0" }, { AI_SPEND_PAUSED: "no" }]) {
  const f = spyFetch(good()), L = ledger();
  const e = await rejects(G.chatJson(REQ, { reserver: L, fetch: f, env: { ...env, VERCEL_OIDC_TOKEN: "x" } }));
  ok(`paused (${JSON.stringify(env.AI_SPEND_PAUSED ?? "unset")}) → PausedError, no reservation, no fetch`, e instanceof G.PausedError && e.code === "paused" && f.calls.length === 0 && L.log.length === 0, { e: e?.name, f: f.calls.length, l: L.log.length });
}
ok("only the exact word false turns spend on", G.spendPaused({ AI_SPEND_PAUSED: "false" }) === false && G.spendPaused({}) === true);
for (const v of [" FALSE ", "False", "FALSE", " false", "false ", "false\n"]) {
  ok(`AI_SPEND_PAUSED ${JSON.stringify(v)} keeps spend paused (no trimming, no case folding)`, G.spendPaused({ AI_SPEND_PAUSED: v }) === true);
  const f = spyFetch(good()), L = ledger();
  const e = await rejects(G.chatJson(REQ, { reserver: L, fetch: f, env: { AI_SPEND_PAUSED: v, VERCEL_OIDC_TOKEN: "x" } }));
  ok(`…and chatJson refuses it before any reservation or request (${JSON.stringify(v)})`, e instanceof G.PausedError && !f.calls.length && !L.log.length);
}

// ── 2. the allowlist and the tags ──────────────────────────────────────────────────────────────────────────────────
{ const f = spyFetch(good()), L = ledger();
  const e = await rejects(G.chatJson({ ...REQ, model: "openai/some-unlisted-model" }, { reserver: L, fetch: f, env: LIVE }));
  ok("a model off the allowlist → UnknownModelError, nothing reserved or sent", e instanceof G.UnknownModelError && !f.calls.length && !L.log.length);
  const e2 = await rejects(G.chatJson({ ...REQ, model: "google/gemini-3-pro-image" }, { reserver: L, fetch: f, env: LIVE }));
  ok("an image model can't be used as a text model", e2 instanceof G.UnknownModelError && !f.calls.length);
  const e3 = await rejects(G.chatJson({ ...REQ, tags: { ...TAGS, opportunity: "" } }, { reserver: L, fetch: f, env: LIVE }));
  ok("a missing tag → TagError, nothing sent", e3 instanceof G.TagError && !f.calls.length && !L.log.length);
  const e4 = await rejects(G.chatJson({ ...REQ, tags: { ...TAGS, entity: "Jane Doe <jane@example.test>" } }, { reserver: L, fetch: f, env: LIVE }));
  ok("a tag that isn't a short id (free text, an email) is refused", e4 instanceof G.TagError && !f.calls.length); }

// ── 3. no reservation, no request ──────────────────────────────────────────────────────────────────────────────────
{ const f = spyFetch(good());
  ok("no reserver → NoReservationError, no fetch", (await rejects(G.chatJson(REQ, { fetch: f, env: LIVE }))) instanceof G.NoReservationError && !f.calls.length);
  const L = ledger({ refuse: true });
  const e = await rejects(G.chatJson(REQ, { reserver: L, fetch: f, env: LIVE }));
  ok("a refused reservation (over budget) → NoReservationError, no fetch", e instanceof G.NoReservationError && !f.calls.length && L.log.length === 1, L.log);
  const L2 = ledger({ id: "" });
  ok("an empty reservation id → no fetch", (await rejects(G.chatJson(REQ, { reserver: L2, fetch: f, env: LIVE }))) instanceof G.NoReservationError && !f.calls.length);
  const L3 = ledger();
  ok("no credential → NoCredentialError before any reservation", (await rejects(G.chatJson(REQ, { reserver: L3, fetch: f, env: { AI_SPEND_PAUSED: "false" } }))) instanceof G.NoCredentialError && !L3.log.length && !f.calls.length);
  // No unchecked fallback: every OIDC token must bind, whatever its source.
  for (const [name, d] of [
    ["an env token that isn't a JWT", { env: { ...LIVE, VERCEL_OIDC_TOKEN: "oidc-test-token" } }],
    ["an env token for another project", { env: { ...LIVE, VERCEL_OIDC_TOKEN: jwt({ project_id: "prj_other" }) } }],
    ["an env token for another team", { env: { ...LIVE, VERCEL_OIDC_TOKEN: jwt({ owner_id: "team_other" }) } }],
    ["a preview token in production", { env: { ...LIVE, VERCEL_OIDC_TOKEN: jwt({ environment: "preview", sub: "owner:gt-3-pb:project:gt3pb-app:environment:preview" }) } }],
    ["an expired token", { env: { ...LIVE, VERCEL_OIDC_TOKEN: jwt({ exp: NOW - 5 }) } }],
    ["a bound token with VERCEL_ENV unset", { env: { AI_SPEND_PAUSED: "false", VERCEL_OIDC_TOKEN: TOK } }],
    ["a provider's token that doesn't bind", { env: LIVE, token: async () => "from-provider" }],
    ["a provider that throws", { env: LIVE, token: async () => { throw new Error("boom"); } }],
  ]) {
    const Lx = ledger(), fx = spyFetch(good());
    const e = await rejects(G.chatJson(REQ, { reserver: Lx, fetch: fx, ...d }));
    ok(`${name} → NoCredentialError, nothing reserved or sent`, e instanceof G.NoCredentialError && !Lx.log.length && !fx.calls.length, e?.name);
  }
  { const Lx = ledger(), fx = spyFetch(good()); delete globalThis[Symbol.for("@vercel/request-context")];
    const e = await rejects(G.chatJson(REQ, { reserver: Lx, fetch: fx, env: { AI_SPEND_PAUSED: "false", VERCEL_ENV: "production" } }));
    ok("with no env token and no request context → NoCredentialError (platformOidcToken is the only source)", e instanceof G.NoCredentialError && !fx.calls.length); }
  { const Lx = ledger(), fx = spyFetch(good()); globalThis[Symbol.for("@vercel/request-context")] = { get: () => ({ headers: { "x-vercel-oidc-token": TOK } }) };
    await G.chatJson(REQ, { reserver: Lx, fetch: fx, env: { AI_SPEND_PAUSED: "false", VERCEL_ENV: "production" } });
    delete globalThis[Symbol.for("@vercel/request-context")];
    ok("the platform's bound token (request context) is used by default", fx.calls[0]?.init.headers.authorization === `Bearer ${TOK}`); }
  { const Lx = ledger(), fx = spyFetch(good()); globalThis[Symbol.for("@vercel/request-context")] = { get: () => ({ headers: { "x-vercel-oidc-token": "client-forged" } }) };
    const e = await rejects(G.chatJson(REQ, { reserver: Lx, fetch: fx, env: LIVE }));
    delete globalThis[Symbol.for("@vercel/request-context")];
    ok("a garbled context token is refused, with no fallback to the env token", e instanceof G.NoCredentialError && !fx.calls.length && !Lx.log.length); } }

// ── 4. a good answer: one request, reserved first, settled after; tags out and back ─────────────────────────────────
{ const f = spyFetch(good()), L = ledger();
  const r = await G.chatJson(REQ, { reserver: L, fetch: f, env: LIVE });
  const c = f.calls[0];
  ok("one request, to the gateway's chat completions", f.calls.length === 1 && c.url === "https://ai-gateway.vercel.sh/v1/chat/completions" && c.init.method === "POST");
  ok("authorised with the OIDC token (a bearer), never a personal key", c.init.headers.authorization === `Bearer ${TOK}`);
  ok("reserved before dispatch, settled after; never released", L.log[0][0] === "reserve" && L.log[1][0] === "settle" && L.log[1][1] === "res_1" && L.log.length === 2, L.log.map((x) => x[0]));
  ok("the reservation carries the worst case, the model, the operation and the tags", L.log[0][1].worstCaseCents === r.worstCaseCents && L.log[0][1].model === REQ.model && L.log[0][1].tags.capability === "design_studio");
  const expectWorst = ((Buffer.byteLength(c.init.body) + G.FRAME_TOKENS) * 375 + 1000 * 1500) / 1e6;
  ok("the worst case = (request bytes + framing) at the input rate + max_tokens at the output rate", Math.abs(r.worstCaseCents - expectWorst) < 1e-9 && c.body.max_tokens === 1000, { w: r.worstCaseCents, expectWorst });
  ok("settled at the reported usage (500 in, 100 out), never above the worst case", Math.abs(L.log[1][2] - (500 * 375 + 100 * 1500) / 1e6) < 1e-12 && L.log[1][2] <= r.worstCaseCents, L.log[1][2]);
  ok("the gateway gets the tags (providerOptions.gateway.tags) and the entity as its user", JSON.stringify(c.body.providerOptions.gateway.tags) === JSON.stringify(["entity:gt3", "opportunity:opp_test_1", "capability:design_studio", "model:anthropic/claude-sonnet-5", "operation:design_edit"]) && c.body.providerOptions.gateway.user === "gt3");
  ok("zero data retention is asked for", c.body.providerOptions.gateway.zeroDataRetention === true);
  ok("no fallbacks: one model, no models[]/order lists", c.body.model === REQ.model && !("models" in c.body) && !("order" in c.body.providerOptions.gateway));
  ok("the answer is a forced tool call, temperature 0, not streamed", c.body.tool_choice.function.name === "design_ops" && c.body.temperature === 0 && c.body.stream === false);
  ok("the caller gets the data and the tags back", JSON.stringify(r.data) === JSON.stringify({ ops: ["a"] }) && r.tags.opportunity === "opp_test_1" && r.tags.model === REQ.model && r.reservationId === "res_1"); }
{ const f = spyFetch(good({ ops: [] }, null)), L = ledger();
  const r = await G.chatJson(REQ, { reserver: L, fetch: f, env: LIVE });
  ok("an answer without usage is settled at the worst case (never under-counted)", L.log[1][2] === r.worstCaseCents); }

// ── 5. failures release; nothing is retried ────────────────────────────────────────────────────────────────────────
{ const f = spyFetch(json(500, { type: "internal" })), L = ledger();
  const e = await rejects(G.chatJson(REQ, { reserver: L, fetch: f, env: LIVE }));
  ok("a 500 → released, a GatewayError with the status, and exactly one request (no retry)", e?.status === 500 && L.log.map((x) => x[0]).join() === "reserve,release" && f.calls.length === 1, { e: e?.message, l: L.log });
  const f2 = spyFetch(json(400, { type: "no_zdr_providers_available" })), L2 = ledger();
  const e2 = await rejects(G.chatJson(REQ, { reserver: L2, fetch: f2, env: LIVE }));
  ok("the gateway's own refusal (no ZDR provider) is released and named", e2?.code === "no_zdr_providers_available" && L2.log.at(-1)[0] === "release");
  const f3 = async () => { throw new TypeError("fetch failed"); }; const L3 = ledger();
  ok("a network failure is released", (await rejects(G.chatJson(REQ, { reserver: L3, fetch: f3, env: LIVE })))?.code === "network" && L3.log.at(-1)[0] === "release"); }
{ const f = spyFetch(good({ ops: ["a", "b", "c", "d"] })), L = ledger();
  const e = await rejects(G.chatJson(REQ, { reserver: L, fetch: f, env: LIVE }));
  ok("an answer that breaks the schema → SchemaError, but it was paid for: settled, not released", e instanceof G.SchemaError && L.log.map((x) => x[0]).join() === "reserve,settle");
  const f2 = spyFetch(json(200, { choices: [{ message: { content: "sure!" } }] })), L2 = ledger();
  ok("an answer without the tool call → SchemaError (settled)", (await rejects(G.chatJson(REQ, { reserver: L2, fetch: f2, env: LIVE }))) instanceof G.SchemaError && L2.log.at(-1)[0] === "settle"); }
{ const f = spyFetch(good()), L = ledger();
  await G.chatJson(REQ, { reserver: L, fetch: f, env: { ...LIVE, AI_GATEWAY_API_KEY: "override-key" } });
  ok("AI_GATEWAY_API_KEY overrides the OIDC token when set", f.calls[0].init.headers.authorization === "Bearer override-key");
  const f2 = spyFetch(good()), L2 = ledger();
  const PTOK = jwt({ iat: NOW - 120 });
  await G.chatJson(REQ, { reserver: L2, fetch: f2, env: { AI_SPEND_PAUSED: "false", VERCEL_ENV: "production" }, token: async () => PTOK });
  ok("a token provider is used when given, and its token bound", f2.calls[0].init.headers.authorization === `Bearer ${PTOK}`); }

// ── 6. images: generating isn't wired; editing is (scripts/aiimage.controls.test.mjs proves its spend controls) ───────
{ const f = spyFetch(good()), L = ledger();
  const IMG = { model: "google/gemini-3-pro-image", tags: TAGS, prompt: "a concept" };
  ok("imageGenerate paused → PausedError, nothing reserved", (await rejects(G.imageGenerate(IMG, { reserver: L, fetch: f, env: {} }))) instanceof G.PausedError && !L.log.length);
  const e = await rejects(G.imageGenerate(IMG, { reserver: L, fetch: f, env: LIVE }));
  ok("imageGenerate live → reserved then released as not implemented; no request", e?.code === "not_implemented" && L.log.map((x) => x[0]).join() === "reserve,release" && !f.calls.length && L.log[0][1].worstCaseCents === 15);
  ok("the image-edit allow-list is exactly gpt-image-2 and flux-kontext-pro", JSON.stringify([...G.IMAGE_EDIT_MODELS].sort()) === JSON.stringify(["bfl/flux-kontext-pro", "openai/gpt-image-2"]));
  ok("holds: gpt-image-2 the per-call cap (50¢ — its tokens are the provider's to decide), flux-kontext-pro 4¢ flat; never above the cap", G.imageEditWorstCaseCents(G.MODELS["openai/gpt-image-2"]) === 50 && G.imageEditWorstCaseCents(G.MODELS["bfl/flux-kontext-pro"]) === 4 && G.IMAGE_EDIT_PER_CALL_CAP_CENTS === 50);
  const SRC = "data:image/png;base64,iVBORw0KGgo=";
  ok("imageEdit without a reservation → NoReservationError, no request", (await rejects(G.imageEdit({ model: "bfl/flux-kontext-pro", tags: TAGS, instruction: "x", source: SRC }, { fetch: f, env: LIVE }))) instanceof G.NoReservationError && !f.calls.length);
  ok("imageEdit with a model that isn't on the edit allow-list → UnknownModelError", (await rejects(G.imageEdit({ model: "google/gemini-3-pro-image", tags: TAGS, instruction: "x", source: SRC }, { reserver: ledger(), fetch: f, env: LIVE }))) instanceof G.UnknownModelError && !f.calls.length); }

// ── 7. the schema check ────────────────────────────────────────────────────────────────────────────────────────────
ok("validateJson: extra fields, wrong types and enums are caught", G.validateJson({ a: 1, b: "x" }, { type: "object", additionalProperties: false, properties: { a: { type: "string" } } }).length === 2
  && G.validateJson("z", { enum: ["x", "y"] }).length === 1 && G.validateJson(1.5, { type: "integer" }).length === 1 && G.validateJson({ __proto__: 1 }, { type: "object", additionalProperties: false, properties: {} }).length === 0);

console.log(`AI GATEWAY (lib/aiGateway, stand-in fetch): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
