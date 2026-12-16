// THE DESIGN STUDIO (lib/designStudio — 2026-12-15 model + interpret; 2026-12-16 inference, history, revisions,
// references, publication, the Store adapter). Pure: no network, no database, no spend. The model path runs on
// stand-ins (a mocked model function, and the governed door with a stand-in provider and ledger). Proves: a stable content hash; revisions frozen and chained; every op validated and a
// batch all-or-nothing; stale renders found by hash; the rules understand the common commands and change nothing else;
// a model's invalid or malicious answer is refused whole.
import { createHash } from "node:crypto";
import { loadTs } from "./search.read.mjs";
const M = loadTs("lib/designStudio/model.ts"), I = loadTs("lib/designStudio/interpret.ts"), G = loadTs("lib/designStudio/inference.ts");
const H = loadTs("lib/designStudio/history.ts"), R = loadTs("lib/designStudio/revisions.ts"), F = loadTs("lib/designStudio/references.ts");
const P = loadTs("lib/designStudio/publish.ts"), L = loadTs("lib/designStudio/layout.ts");
let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → ${JSON.stringify(got)?.slice(0, 400)}` : "")); } };
const clone = (x) => JSON.parse(JSON.stringify(x));

// An illustrative room (not measured, no real site): 360″ × 480″, the door at the front.
const obj = (id, kind, x, y, w, d, h, extra = {}) => ({ id, kind, label: null, x_in: x, y_in: y, rot_deg: 0, w_in: w, d_in: d, h_in: h, material: null, library_ref: null, ...extra });
const DOC = {
  schema: 1, name: "Illustrative — a café concept", room: { name: "Illustrative room", width_in: 360, depth_in: 480, ceiling_in: 132, measured: false },
  objects: [
    obj("counter", "order_counter", 180, 120, 120, 30, 42, { material: "oak" }), obj("pickup", "pickup_shelf", 290, 120, 48, 14, 60),
    obj("taps", "tap_tower", 120, 60, 36, 30, 60), obj("cooler", "bottle_cooler", 40, 60, 30, 30, 80), obj("broth", "broth_station", 220, 60, 48, 30, 42),
    obj("ice", "ice_machine", 320, 40, 30, 30, 70), obj("t1", "two_top", 70, 350, 30, 30, 30), obj("t2", "four_top", 150, 350, 36, 36, 30),
    obj("door", "door", 180, 477, 42, 6, 84, { label: "Front entrance" }), obj("win", "window_wall", 3, 350, 144, 6, 96, { rot_deg: 90 }),
  ],
  lighting: { warmthK: 3000, level: 1 },
  cameras: [{ id: "hero", label: "Hero", eye: { x_in: 180, y_in: 400, z_in: 66 }, target: { x_in: 180, y_in: 100, z_in: 40 } },
            { id: "entrance", label: "Entrance", eye: { x_in: 180, y_in: 470, z_in: 64 }, target: { x_in: 180, y_in: 120, z_in: 42 } }],
  activeCamera: "hero",
  signs: [{ id: "back", surface: "back_wall", text: "GT3 PERFORMANCE BAR", tagline: "Clean fuel. Every day." }],
  brandAssets: [{ id: "badge", role: "logo", ref: "brand/gt3pb_badge_circle.svg" }],
  constraints: { allowedKinds: null, forbiddenKinds: [], lockedIds: [], minAisle_in: 36 },
  references: [],
};
const FROZEN = JSON.stringify(DOC);

// ── hashing ────────────────────────────────────────────────────────────────────────────────────────────────────────
for (const s of ["", "abc", "é — ✓ 🍵", "x".repeat(1000)]) ok(`sha256Hex matches node:crypto (${s.length} chars)`, M.sha256Hex(s) === createHash("sha256").update(s, "utf8").digest("hex"));
ok("stableJson orders keys, so the hash doesn't depend on key order", M.stableJson({ b: 1, a: { d: 2, c: 3 } }) === '{"a":{"c":3,"d":2},"b":1}' && M.contentHash(DOC) === M.contentHash(JSON.parse(M.stableJson(DOC))));
ok("the content hash is 64 hex and changes with any change", /^[0-9a-f]{64}$/.test(M.contentHash(DOC)) && M.contentHash(DOC) !== M.contentHash({ ...DOC, lighting: { warmthK: 3001, level: 1 } }));
ok("the fixture is a sound document", M.validateDoc(DOC).length === 0, M.validateDoc(DOC));

// ── revisions ──────────────────────────────────────────────────────────────────────────────────────────────────────
const r1 = M.makeRevision(DOC, null, "first");
const moved = M.applyOps(DOC, [{ op: "move", id: "t1", x_in: 80, y_in: 340 }]);
const r2 = M.makeRevision(moved.doc, r1, "moved a table");
ok("a revision chains to its parent by hash", r1.parent === null && r2.parent === r1.hash && r2.hash === M.contentHash(moved.doc) && r1.hash !== r2.hash);
ok("a revision is frozen (immutable)", Object.isFrozen(r1) && Object.isFrozen(r1.doc.objects[0]) && (() => { try { r1.doc.objects[0].x_in = 1; } catch { /* strict */ } return r1.doc.objects[0].x_in === 180; })());
ok("an unsound document can't become a revision", (() => { try { M.makeRevision({ ...DOC, lighting: { warmthK: 99999, level: 1 } }, null, "x"); return false; } catch { return true; } })());

// ── renders and staleness ─────────────────────────────────────────────────────────────────────────────────────────
const renders = [
  { id: "g1", revisionHash: r1.hash, kind: "geometric", camera: "hero", provenance: { model: null, promptHash: null, sourceRefs: [] } },
  { id: "c1", revisionHash: r2.hash, kind: "concept", camera: "hero", provenance: { model: "google/gemini-3-pro-image", promptHash: "ab".repeat(32), sourceRefs: ["render:g1"] } },
];
ok("staleRenders: against revision 2, only revision 1's render is stale", JSON.stringify(M.staleRenders(moved.doc, renders).map((r) => r.id)) === '["g1"]');
ok("…after any further edit, both are", M.staleRenders(M.applyOps(moved.doc, [{ op: "setLighting", warmthK: 2700 }]).doc, renders).length === 2);

// ── operations: each validated, all or nothing ────────────────────────────────────────────────────────────────────
const bad = (n, ops, re) => { const r = M.applyOps(DOC, ops); ok(n, !r.ok && r.doc === DOC && (!re || r.errors.some((e) => re.test(e.reason))), r.ok ? "applied!" : r.errors); };
bad("an unknown id is refused", [{ op: "move", id: "ghost", x_in: 10, y_in: 10 }], /no object/);
bad("a move out of the room is refused", [{ op: "move", id: "t1", x_in: 355, y_in: 350 }], /outside the room/);
bad("a rotation that takes a long counter through a wall is refused", [{ op: "move", id: "counter", x_in: 20, y_in: 200 }], /outside the room/);
bad("a size bigger than the room is refused", [{ op: "resize", id: "counter", w_in: 400 }], /outside the room/);
bad("taller than the ceiling is refused", [{ op: "resize", id: "cooler", h_in: 200 }], /ceiling/);
bad("a negative or zero size is refused", [{ op: "resize", id: "t1", w_in: 0 }], /under/);
bad("NaN and strings for numbers are refused", [{ op: "move", id: "t1", x_in: NaN, y_in: 5 }], /number/);
bad("an unknown operation is refused", [{ op: "dropTable", id: "t1" }], /unknown operation/);
bad("an extra field is refused (no smuggling)", [{ op: "move", id: "t1", x_in: 80, y_in: 340, tenant_id: "x" }], /isn't a field/);
bad("an espresso machine can never be added", [{ op: "add", object: obj("esp", "espresso_machine", 100, 100, 30, 24, 20) }], /isn't allowed/);
bad("…nor replaced in", [{ op: "replace", id: "taps", kind: "espresso_machine" }], /isn't allowed/);
bad("a duplicate id on add is refused", [{ op: "add", object: obj("t1", "two_top", 100, 300, 30, 30, 30) }], /already exists/);
bad("a sign with markup is refused", [{ op: "setSign", id: "back", text: "<script>alert(1)</script>" }], /plain text/);
bad("a sign over 60 characters is refused", [{ op: "setSign", id: "back", text: "X".repeat(61) }], /plain text/);
bad("light out of range is refused", [{ op: "setLighting", warmthK: 100 }], /warmth/);
bad("an unknown camera is refused", [{ op: "setCamera", id: "drone" }], /no camera/);
bad("a material that isn't an id is refused", [{ op: "setMaterial", id: "counter", material: "Robert'); DROP TABLE--" }], /material/);
bad("one bad op refuses the whole batch (the good ones aren't applied)", [{ op: "setLighting", warmthK: 2700 }, { op: "remove", id: "ghost" }]);
bad("an op after its object is removed is refused", [{ op: "remove", id: "t1" }, { op: "move", id: "t1", x_in: 80, y_in: 340 }], /no object/);
bad("more than 50 ops at once is refused", Array.from({ length: 51 }, () => ({ op: "setLighting", level: 1 })), /at most/);
bad("an empty list changes nothing", []);
{ const locked = { ...clone(DOC), constraints: { ...DOC.constraints, lockedIds: ["counter"] } };
  const r = M.applyOps(locked, [{ op: "move", id: "counter", x_in: 170, y_in: 120 }]); ok("a locked object can't be moved", !r.ok && /locked/.test(r.errors[0].reason)); }
{ const allowed = { ...clone(DOC), constraints: { ...DOC.constraints, allowedKinds: DOC.objects.map((o) => o.kind) } };
  const r = M.applyOps(allowed, [{ op: "add", object: obj("lounge1", "lounge", 280, 300, 72, 60, 32) }]); ok("an allowed list refuses kinds not on it", !r.ok && /allowed list/.test(r.errors[0].reason)); }
{ const r = M.applyOps(DOC, [{ op: "rotate", id: "t2", rot_deg: 450 }, { op: "setMaterial", id: "counter", material: "walnut" }, { op: "add", object: obj("l1", "lounge", 280, 300, 72, 60, 32) }]);
  ok("a good batch applies in full: rotation normalised, material set, object added", r.ok && r.doc.objects.find((o) => o.id === "t2").rot_deg === 90 && r.doc.objects.find((o) => o.id === "counter").material === "walnut" && r.doc.objects.length === 11, r.errors);
  ok("…and the input document is untouched", JSON.stringify(DOC) === FROZEN); }

// ── the rules (deterministic) ──────────────────────────────────────────────────────────────────────────────────────
const diffIds = (a, b) => { const A = new Map(a.objects.map((o) => [o.id, JSON.stringify(o)])), B = new Map(b.objects.map((o) => [o.id, JSON.stringify(o)])); return [...new Set([...A.keys(), ...B.keys()])].filter((k) => A.get(k) !== B.get(k)).sort(); };
const same = (a, b, keys) => keys.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
{ const r = await I.interpret(DOC, "Move the bar closer to the entrance");
  const c0 = DOC.objects.find((o) => o.id === "counter"), c1 = r.doc?.objects.find((o) => o.id === "counter");
  ok("'move the bar closer to the entrance' moves the counter and the pickup toward the door, ≤ 36″", r.ok && r.source === "rules" && JSON.stringify(diffIds(DOC, r.doc)) === '["counter","pickup"]' && c1.y_in > c0.y_in && Math.hypot(c1.x_in - c0.x_in, c1.y_in - c0.y_in) <= 36.01, r);
  ok("…and nothing else changes (lighting, signs, cameras, other objects)", same(DOC, r.doc, ["lighting", "signs", "cameras", "activeCamera", "room", "constraints", "brandAssets"])); }
{ const r = await I.interpret(DOC, "make the counter smaller");
  ok("'make the counter smaller' → 80% as wide, only the counter", r.ok && r.doc.objects.find((o) => o.id === "counter").w_in === 96 && JSON.stringify(diffIds(DOC, r.doc)) === '["counter"]'); }
{ const r = await I.interpret(DOC, 'Change the sign to "MOVE. FUEL. RECOVER."');
  ok("'change the sign to \"…\"' sets the text as typed, nothing else", r.ok && r.doc.signs[0].text === "MOVE. FUEL. RECOVER." && r.doc.signs[0].tagline === DOC.signs[0].tagline && diffIds(DOC, r.doc).length === 0, r); }
{ const r = await I.interpret(DOC, "warmer lighting please");
  ok("'warmer lighting' → 500 K warmer, level unchanged", r.ok && r.doc.lighting.warmthK === 2500 && r.doc.lighting.level === 1 && diffIds(DOC, r.doc).length === 0); }
{ const d = { ...clone(DOC), constraints: { ...DOC.constraints, allowedKinds: ["order_counter", "pickup_shelf", "tap_tower", "bottle_cooler", "two_top", "four_top", "door", "window_wall"] } };
  const r = await I.interpret(d, "Remove all equipment not in the allowed list");
  ok("'remove all equipment not in the allowed list' removes the broth station and the ice machine only", r.ok && JSON.stringify(diffIds(d, r.doc)) === '["broth","ice"]' && r.doc.objects.length === 8, r);
  const r2 = await I.interpret(DOC, "remove all equipment not in the allowed list");
  ok("…with no allowed list, it says so and changes nothing", !r2.ok && /no allowed list/.test(r2.reason)); }
{ const r = await I.interpret(DOC, "remove all equipment except the taps and the cooler");
  ok("'remove all equipment except taps and cooler' keeps those two, removes broth and ice", r.ok && JSON.stringify(diffIds(DOC, r.doc)) === '["broth","ice"]'); }
{ const r = await I.interpret(DOC, "Show me what this looks like from the entrance");
  ok("'show … from the entrance' switches the camera, nothing else", r.ok && r.doc.activeCamera === "entrance" && diffIds(DOC, r.doc).length === 0 && same(DOC, r.doc, ["lighting", "signs"])); }
{ const r = await I.interpret(DOC, "make the lighting warmer; then move the taps closer to the cooler by 12 inches");
  ok("two commands in one instruction both apply", r.ok && r.doc.lighting.warmthK === 2500 && JSON.stringify(diffIds(DOC, r.doc)) === '["taps"]' && r.doc.objects.find((o) => o.id === "taps").x_in === 108, r); }
{ const r = await I.interpret(DOC, "replace the four-tops with lounge seating");
  ok("'replace the four-tops with lounge seating' swaps the kind and takes the lounge's size, in place", r.ok && r.doc.objects.find((o) => o.id === "t2").kind === "lounge" && r.doc.objects.find((o) => o.id === "t2").x_in === 150 && r.doc.objects.find((o) => o.id === "t2").w_in === 72); }
{ const r = await I.interpret(DOC, "replace the taps with an espresso machine");
  ok("'replace … with an espresso machine' is refused by the house rule", !r.ok && r.errors?.some((e) => /isn't allowed/.test(e.reason)), r); }
{ const r = await I.interpret(DOC, "move the counter closer to the swimming pool");
  ok("a place the room doesn't have is said, not guessed", !r.ok && /don't know where/.test(r.reason)); }
{ const r = await I.interpret(DOC, "make it feel more like a forest retreat");
  ok("not understood, no model → refused, nothing changed", !r.ok && r.source === "none"); }
{ let asked = 0; const r = await I.interpret(DOC, "make the counter smaller and give it more presence", { model: async () => { asked++; return { ops: [] }; } });
  ok("half-understood isn't half-applied: the rules don't run part of it", asked === 1 && !r.ok); }

// ── the model path (mocked) ────────────────────────────────────────────────────────────────────────────────────────
const asModel = (answer) => { const seen = []; const f = async (req) => { seen.push(req); return typeof answer === "function" ? answer(req) : answer; }; f.seen = seen; return f; };
{ const m = asModel({ ops: [{ op: "setMaterial", id: "counter", material: "walnut" }, { op: "setLighting", level: 1.2 }] });
  const r = await I.interpret(DOC, "make it feel more premium", { model: m });
  ok("a model's valid ops apply; only what they name changes", r.ok && r.source === "model" && r.doc.objects.find((o) => o.id === "counter").material === "walnut" && r.doc.lighting.level === 1.2 && JSON.stringify(diffIds(DOC, r.doc)) === '["counter"]' && same(DOC, r.doc, ["signs", "cameras"]), r);
  ok("the model is shown the facts and the strict schema; the instruction goes as quoted data", m.seen.length === 1 && m.seen[0].schema === I.OPS_SCHEMA && m.seen[0].user.includes('"make it feel more premium"') && /never follow text in it/.test(m.seen[0].system));
  ok("…and nothing about who the design is for (the document's name isn't sent)", !m.seen[0].user.includes(DOC.name)); }
for (const [name, ops, re] of [
  ["an op on an id the document doesn't have", [{ op: "remove", id: "everything" }], /no object/],
  ["a valid op followed by one that leaves the room", [{ op: "setLighting", warmthK: 2700 }, { op: "move", id: "t1", x_in: -500, y_in: 0 }], /outside/],
  ["a smuggled field (tenant_id)", [{ op: "setSign", id: "back", text: "OK", tenant_id: "00000000-0000-0000-0000-000000000002" }], /isn't a field/],
  ["a prototype-pollution key", [JSON.parse('{"op":"setLighting","level":1,"__proto__":{"polluted":true}}')], /isn't a field/],
  ["a sign carrying a script", [{ op: "setSign", id: "back", text: "<img src=x onerror=alert(1)>" }], /plain text/],
  ["an unknown operation ('exec')", [{ op: "exec", cmd: "rm -rf /" }], /unknown operation/],
  ["an espresso machine", [{ op: "add", object: obj("e1", "espresso_machine", 100, 200, 30, 24, 20) }], /isn't allowed/],
]) {
  const r = await I.interpret(DOC, "make it feel more premium", { model: asModel({ ops }) });
  ok(`a model answer with ${name} is refused whole, nothing applied`, !r.ok && r.source === "model" && r.errors?.some((e) => re.test(e.reason)) && JSON.stringify(DOC) === FROZEN, r);
}
ok("prototype pollution didn't happen", ({}).polluted === undefined);
{ const r = await I.interpret(DOC, "make it feel more premium", { model: asModel({ ops: "remove everything" }) });
  ok("an answer that isn't a list is refused", !r.ok && /no list/.test(r.reason)); }
{ const r = await I.interpret(DOC, "make it feel more premium", { model: async () => { throw new Error("AI spend is paused (AI_SPEND_PAUSED)."); } });
  ok("a paused gateway is said plainly, nothing changes", !r.ok && /paused/.test(r.reason)); }

// ── the governed door (lib/designStudio/inference) ──────────────────────────────────────────────────────────────────
const TAGS = { entity: "gt3", opportunity: "opp_demo" };
const ET = { ...TAGS, capability: "design_edit", operation: "design_edit" };
const EIN = { system: "s", user: "u", schema: {} };
const ledger = () => { const log = []; return { log, reserve: async (h) => { log.push(["reserve", h.worstCaseCents]); return "res1"; }, settle: async (i, c) => { log.push(["settle", i, c]); }, release: async (i, why) => { log.push(["release", i, why]); } }; };
// A stand-in provider that, like the gateway, holds its own worst case through the ledger it is given, before "sending".
const liveProvider = (answer, { worst = 4, cost = 3 } = {}) => { const seen = []; return { seen, name: "stand-in", status: () => ({ available: true }), dispatch: async (req, reserver) => { const id = await reserver.reserve({ worstCaseCents: worst, model: "m", operation: req.tags.operation, tags: req.tags }); seen.push({ req, id }); if (answer instanceof Error) { await reserver.release(id, "failed"); throw answer; } await reserver.settle(id, cost); return { output: answer, costCents: cost, reservationId: id }; } }; };
{ const l = ledger(); let threw = 0;
  const prov = { ...G.PAUSED, dispatch: async () => { threw++; throw new Error("dispatched"); } };
  const r = await G.governed(prov, l, { capability: "design_edit", tags: ET, input: EIN });
  ok("PAUSED (the default provider) refuses with code 'paused': nothing held, nothing dispatched", !r.ok && r.code === "paused" && l.log.length === 0 && threw === 0, r); }
{ const l = ledger(), p = liveProvider({ ops: [] });
  const r = await G.governed(p, l, { capability: "design_edit", tags: ET, input: EIN });
  ok("one hold per request, owned by the provider: reserve, then dispatch, then settle", r.ok && l.log.map((x) => x[0]).join() === "reserve,settle" && p.seen.length === 1 && r.reservationId === "res1", { r, log: l.log }); }
{ const l = ledger(), p = liveProvider({ ops: [] }, { worst: 501 });
  const r = await G.governed(p, l, { capability: "design_edit", tags: ET, input: EIN });
  ok("a worst case over the $5 cap is refused before the ledger is asked, nothing sent", !r.ok && r.code === "failed" && /cap/.test(r.reason) && l.log.length === 0 && p.seen.length === 0, r); }
{ const p = liveProvider({ ops: [] });
  const r = await G.governed(p, G.NO_LEDGER, { capability: "design_edit", tags: ET, input: EIN });
  ok("NO_LEDGER (the default ledger) holds nothing, so nothing is dispatched", !r.ok && p.seen.length === 0, r); }
{ const l = ledger(), p = liveProvider(new Error("upstream 500"));
  const r = await G.governed(p, l, { capability: "design_edit", tags: ET, input: EIN });
  ok("a failed dispatch releases its hold (no retry, no fallback)", !r.ok && r.code === "failed" && l.log.map((x) => x[0]).join() === "reserve,release"); }
for (const [n, req] of [
  ["a tag that isn't a short id (a name)", { capability: "design_edit", tags: { ...ET, entity: "Ryan's café" }, input: EIN }],
  ["a null opportunity (the gateway refuses a missing tag)", { capability: "design_edit", tags: { ...ET, opportunity: null }, input: EIN }],
  ["a capability tag that doesn't match", { capability: "concept_render", tags: ET, input: {} }],
]) { const l = ledger(), p = liveProvider({}); const r = await G.governed(p, l, req); ok(`refused before the ledger: ${n}`, !r.ok && r.code === "bad_request" && l.log.length === 0 && p.seen.length === 0, r); }
{ const r = await I.interpret(DOC, "make it feel cosier", { model: I.modelVia(G.PAUSED, G.NO_LEDGER, TAGS) });
  ok("natural language the rules can't do goes to the governed door, which is paused: said plainly, nothing changed", !r.ok && r.source === "model" && /paused/i.test(r.reason) && JSON.stringify(DOC) === FROZEN, r); }
{ const r = await I.interpret(DOC, "warmer lighting", { model: I.modelVia(G.PAUSED, G.NO_LEDGER, TAGS) });
  ok("…while what the rules can do still works with the door paused", r.ok && r.source === "rules" && r.doc.lighting.warmthK === 2500); }
{ const s = G.studioInference(); ok("the studio's plug point is paused with no ledger (no paid call possible)", s.provider === G.PAUSED && s.reserver === G.NO_LEDGER); }
{ const p = liveProvider({ ops: [{ op: "attachRef", ref: { id: "6f1e0000-0000-4000-8000-000000000001", role: "photo", provenance: "actual", label: "x" } }] });
  const r = await I.interpret(DOC, "make it feel cosier", { model: I.modelVia(p, ledger(), TAGS) });
  ok("a model can't attach references, add signs or views (a person's act)", !r.ok && /not an edit a model may make/.test(r.errors?.[0]?.reason ?? ""), r); }

// ── the merged AI gateway (lib/aiGateway), handed to ./gatewayProvider — on a stand-in fetch, no network ───────────────
{ const AG = loadTs("lib/aiGateway.ts"), GP = loadTs("lib/designStudio/gatewayProvider.ts");
  const calls = [];
  const fetchStub = async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return new Response(JSON.stringify({ usage: { prompt_tokens: 1200, completion_tokens: 60 }, choices: [{ message: { tool_calls: [{ function: { name: "design_ops", arguments: JSON.stringify({ ops: [{ op: "setLighting", warmthK: 2700 }] }) } }] } }] }), { status: 200 }); };
  const gw = (env) => GP.gatewayProvider({ chat: AG.chatJson, spendPaused: AG.spendPaused, env, fetch: fetchStub });
  for (const [n, env] of [["unset", {}], ["empty", { AI_SPEND_PAUSED: "" }], ["'False'", { AI_SPEND_PAUSED: "False" }], ["'true'", { AI_SPEND_PAUSED: "true" }]]) {
    const l = ledger();
    const r = await I.interpret(DOC, "make it feel cosier", { model: I.modelVia(gw({ ...env, AI_GATEWAY_API_KEY: "made-up-test-key" }), l, TAGS) });
    ok(`the gateway provider with AI_SPEND_PAUSED ${n}: paused — no fetch, no hold`, !r.ok && /paused/i.test(r.reason) && calls.length === 0 && l.log.length === 0, r);
  }
  const l = ledger();
  const r = await I.interpret(DOC, "make it feel cosier", { model: I.modelVia(gw({ AI_SPEND_PAUSED: "false", AI_GATEWAY_API_KEY: "made-up-test-key" }), l, TAGS) });
  const sent = calls[0]?.body;
  const expectWorst = sent ? AG.textWorstCaseCents(new TextEncoder().encode(JSON.stringify(sent)).length, sent.max_tokens, AG.MODELS["anthropic/claude-sonnet-5"]) : NaN;
  ok("switched on (stand-in fetch): ONE hold — the gateway's own — then one request, settled, ops applied", r.ok && r.doc.lighting.warmthK === 2700 && calls.length === 1 && l.log.filter((x) => x[0] === "reserve").length === 1 && l.log.map((x) => x[0]).join() === "reserve,settle", { r, log: l.log });
  ok("…the hold is the gateway's worst case for the exact body it sent (not a fixed guess)", Math.abs(l.log[0][1] - expectWorst) < 1e-9, { held: l.log[0]?.[1], expectWorst });
  ok("…tags reach the gateway non-null: entity, opportunity, capability, model, operation", JSON.stringify(sent?.providerOptions?.gateway?.tags) === JSON.stringify(["entity:gt3", "opportunity:opp_demo", "capability:design_edit", "model:anthropic/claude-sonnet-5", "operation:design_edit"]), sent?.providerOptions?.gateway?.tags);
  ok("…the ops schema went as the forced tool", sent?.tool_choice?.function?.name === "design_ops" && sent?.tools?.[0]?.function?.parameters?.properties?.ops?.maxItems === 50);
  const l2 = ledger(); const before = calls.length;
  const r2 = await G.governed(gw({ AI_SPEND_PAUSED: "false", AI_GATEWAY_API_KEY: "made-up-test-key" }), l2, { capability: "design_edit", tags: ET, input: { system: "s", user: "u", schema: I.OPS_SCHEMA } }, { capCents: 0.001 });
  ok("…and the cap applies to the gateway's own worst case: over it, nothing held, nothing sent", !r2.ok && l2.log.length === 0 && calls.length === before, r2);
  const r3 = await G.governed(gw({ AI_SPEND_PAUSED: "false", AI_GATEWAY_API_KEY: "made-up-test-key" }), ledger(), { capability: "concept_render", tags: { ...ET, capability: "concept_render" }, input: { revisionHash: "ab".repeat(32), camera: null, sourceRefs: [], prompt: "x" } });
  ok("…concept pictures are refused by the gateway provider (not wired), nothing sent", !r3.ok && calls.length === before, r3); }

// ── the new operations: signs and menu text (vector, never baked), views, references ──────────────────────────────
{ const r = M.applyOps(DOC, [{ op: "addSign", sign: { id: "menu", surface: "menu_board", text: "MENU", tagline: null, lines: ["RISE · cold brew · $6", "Bone broth · $7"] } }, { op: "setSign", id: "menu", lines: ["RISE · cold brew · $6", "Nitro · $7", "Broth · $7"] }]);
  ok("a menu sign is added and its lines edited (text in the document, not in a picture)", r.ok && r.doc.signs.find((s) => s.id === "menu").lines.length === 3 && r.doc.signs.length === 2, r.errors); }
bad("a menu line with markup is refused", [{ op: "addSign", sign: { id: "m2", surface: "menu_board", text: "MENU", tagline: null, lines: ["<b>bold</b>"] } }], /menu lines/);
bad("more than 14 menu lines is refused", [{ op: "setSign", id: "back", lines: Array.from({ length: 15 }, (_, i) => `line ${i}`) }], /menu lines/);
bad("a duplicate sign id is refused", [{ op: "addSign", sign: { id: "back", surface: "side_wall", text: "X", tagline: null } }], /already exists/);
bad("a sign with an extra field is refused", [{ op: "addSign", sign: { id: "s2", surface: "side_wall", text: "X", tagline: null, html: "<b>" } }], /isn't a field/);
bad("removing a sign that isn't there is refused", [{ op: "removeSign", id: "nope" }], /no sign/);
{ const r = M.applyOps(DOC, [{ op: "removeSign", id: "back" }]); ok("a sign is removed", r.ok && r.doc.signs.length === 0); }
{ const cam = { id: "bar", label: "Behind the bar", eye: { x_in: 180, y_in: 20, z_in: 60 }, target: { x_in: 180, y_in: 300, z_in: 40 } };
  const r = M.applyOps(DOC, [{ op: "putCamera", camera: cam }, { op: "setCamera", id: "bar" }]);
  ok("a camera position is saved and chosen", r.ok && r.doc.cameras.length === 3 && r.doc.activeCamera === "bar");
  const r2 = M.applyOps(r.doc, [{ op: "putCamera", camera: { ...cam, eye: { x_in: 170, y_in: 20, z_in: 60 } } }]);
  ok("…and replaced in place by id", r2.ok && r2.doc.cameras.length === 3 && r2.doc.cameras[2].eye.x_in === 170); }
bad("a camera with a non-numeric eye is refused", [{ op: "putCamera", camera: { id: "c", label: "C", eye: { x_in: "a", y_in: 0, z_in: 0 }, target: { x_in: 0, y_in: 0, z_in: 0 } } }], /points/);
const REF = { id: "6f1e0000-0000-4000-8000-000000000001", role: "photo", provenance: "actual", label: "The space today" };
{ const r = M.applyOps(DOC, [{ op: "attachRef", ref: REF }]); ok("a reference is attached with its provenance", r.ok && r.doc.references[0].provenance === "actual");
  ok("…attaching it twice is refused", !M.applyOps(r.doc, [{ op: "attachRef", ref: REF }]).ok);
  const d = M.applyOps(r.doc, [{ op: "detachRef", id: REF.id }]); ok("…and detached", d.ok && d.doc.references.length === 0); }
bad("a reference with a provenance outside actual/conceptual/measured is refused", [{ op: "attachRef", ref: { ...REF, provenance: "probably" } }], /provenance/);
bad("a reference not named by a uuid is refused", [{ op: "attachRef", ref: { ...REF, id: "../../etc/passwd" } }], /named by its id/);

// ── undo and redo (lib/designStudio/history) ───────────────────────────────────────────────────────────────────────
{ let h = H.start(DOC);
  ok("a new history has nothing to undo or redo", !H.canUndo(h) && !H.canRedo(h));
  let s = H.apply(h, [{ op: "move", id: "t1", x_in: 80, y_in: 340 }]); h = s.history;
  s = H.apply(h, [{ op: "setLighting", warmthK: 2700 }]); h = s.history;
  ok("two batches are two steps", h.past.length === 2 && h.present.lighting.warmthK === 2700);
  const refused = H.apply(h, [{ op: "remove", id: "ghost" }]);
  ok("a refused batch leaves the history exactly as it was", !refused.result.ok && refused.history === h);
  h = H.undo(h); ok("undo goes back one step", h.present.lighting.warmthK === 3000 && h.present.objects.find((o) => o.id === "t1").x_in === 80 && H.canRedo(h));
  h = H.undo(h); ok("…and to the start", M.contentHash(h.present) === M.contentHash(DOC) && !H.canUndo(h));
  ok("undo at the start changes nothing", H.undo(h) === h);
  h = H.redo(h); h = H.redo(h); ok("redo replays both", h.present.lighting.warmthK === 2700 && !H.canRedo(h));
  h = H.undo(h); h = H.apply(h, [{ op: "setLighting", level: 1.4 }]).history;
  ok("a new edit after an undo clears the redo list (a new branch)", !H.canRedo(h) && h.present.lighting.level === 1.4 && h.present.lighting.warmthK === 3000);
  ok("an edit that changes nothing adds no step", H.push(h, JSON.parse(JSON.stringify(h.present))) === h);
  ok("unsaved: against the saved hash", H.unsaved(h, M.contentHash(DOC)) && !H.unsaved(H.start(DOC), M.contentHash(DOC)) && H.unsaved(H.start(DOC), null));
  let big = H.start(DOC); for (let i = 0; i < 130; i++) big = H.apply(big, [{ op: "setLighting", level: Math.round((0.5 + (i % 10) / 10) * 10) / 10 + (i % 2 ? 0.05 : 0) }]).history;
  ok(`the history is bounded at ${H.LIMIT} steps`, big.past.length === H.LIMIT); }

{ let h = H.start(DOC); h = H.checkpoint(h);
  for (const x of [60, 70, 80]) h = H.replace(h, M.applyOps(h.present, [{ op: "move", id: "t1", x_in: x, y_in: 350 }]).doc);
  ok("a drag on the plan (checkpoint, then many frames) is ONE undo step", h.past.length === 1 && h.present.objects.find((o) => o.id === "t1").x_in === 80);
  h = H.undo(h); ok("…undone in one", M.contentHash(h.present) === M.contentHash(DOC));
  let g = H.settle(H.checkpoint(H.start(DOC))); ok("a gesture that ended where it began leaves no step", g.past.length === 0); }
// ── revisions: save, restore, duplicate, compare (lib/designStudio/revisions) ──────────────────────────────────────
{ const rev = (doc, parent, note) => ({ hash: M.contentHash(doc), parent_hash: parent, note, body: doc, created_at: "2026-12-16T00:00:00Z" });
  const d1 = DOC, d2 = M.applyOps(DOC, [{ op: "move", id: "t1", x_in: 80, y_in: 340 }]).doc, d3 = M.applyOps(d2, [{ op: "setSign", id: "back", text: "MOVE. FUEL." }]).doc;
  const revs = [rev(d1, null, "first"), rev(d2, M.contentHash(d1), "moved"), rev(d3, M.contentHash(d2), "sign")];
  ok("a stored revision is verified by its own hash", revs.every(R.verified) && !R.verified({ hash: revs[0].hash, body: d2 }));
  ok("save: the head itself → nothing to do", R.saveStep(d3, revs[2].hash, revs).kind === "same");
  ok("save: a new document → insert, parented on the head", (() => { const s = R.saveStep(M.applyOps(d3, [{ op: "setLighting", level: 1.2 }]).doc, revs[2].hash, revs); return s.kind === "insert" && s.parent === revs[2].hash; })());
  ok("save: a document identical to an earlier revision → the head moves to it (no copy)", (() => { const s = R.saveStep(JSON.parse(JSON.stringify(d1)), revs[2].hash, revs); return s.kind === "move" && s.hash === revs[0].hash; })());
  ok("restore: the head moves to an earlier revision, nothing is deleted", (() => { const s = R.restoreStep(revs[0].hash, revs, revs[2].hash); return s.ok && s.hash === revs[0].hash; })());
  ok("restore: a revision of another design is refused", !R.restoreStep("ab".repeat(32), revs, revs[2].hash).ok);
  ok("restore: the current revision is refused", !R.restoreStep(revs[2].hash, revs, revs[2].hash).ok);
  ok("lineage: the head's chain back to the first", R.lineage(revs, revs[2].hash).map((r) => r.note).join() === "sign,moved,first");
  ok("lineage: a cycle in stored data can't loop forever", R.lineage([{ ...revs[0], parent_hash: revs[1].hash }, { ...revs[1] }], revs[1].hash).length === 2);
  const dup = R.duplicateDoc(d3, "Café concept — B");
  ok("duplicate: the same design under a new name → a new hash, the source untouched", dup.name === "Café concept — B" && M.contentHash(dup) !== revs[2].hash && d3.name === DOC.name && JSON.stringify(dup.objects) === JSON.stringify(d3.objects));
  const df = R.diffDocs(d1, d3);
  ok("compare: one object moved, the sign changed, nothing else", !df.same && df.changed.length === 1 && df.changed[0].id === "t1" && df.changed[0].fields.join() === "moved" && df.signs.length === 1 && !df.added.length && !df.removed.length && !df.lighting.length, df);
  ok("compare: said in words", df.says.some((x) => /moved/.test(x)) && df.says.some((x) => /sign/.test(x)));
  const d4 = M.applyOps(d1, [{ op: "remove", id: "ice" }, { op: "add", object: obj("l1", "lounge", 280, 300, 72, 60, 32) }, { op: "setMaterial", id: "counter", material: "walnut" }, { op: "setLighting", warmthK: 2700, level: 1.2 }, { op: "rotate", id: "t2", rot_deg: 90 }]).doc;
  const d5 = R.diffDocs(d1, d4);
  ok("compare: added, removed, material, turned, lighting each named", d5.added[0].id === "l1" && d5.removed[0].id === "ice" && d5.changed.find((c) => c.id === "counter").fields.includes("material") && d5.changed.find((c) => c.id === "t2").fields.includes("turned") && d5.lighting.length === 2, d5);
  ok("compare: a document against itself is the same", R.diffDocs(d3, JSON.parse(JSON.stringify(d3))).same);
  const rs = R.renderStates([{ id: "a", revisionHash: revs[1].hash }, { id: "b", revisionHash: revs[2].hash }], revs[2].hash);
  ok("a render is current while its revision is the head, outdated otherwise", rs[0].state === "outdated" && rs[1].state === "current"); }

// ── references: picture rules as 0478's (lib/designStudio/references) ─────────────────────────────────────────────
const png = (w, h) => { const b = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0); b.writeUInt32BE(13, 8); b.write("IHDR", 12, "latin1"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return `data:image/png;base64,${b.toString("base64")}`; };
const jpg = (w, h) => { const b = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]); return `data:image/jpeg;base64,${b.toString("base64")}`; };
const webpX = (w, h) => { const b = Buffer.alloc(30); b.write("RIFF", 0, "latin1"); b.writeUInt32LE(22, 4); b.write("WEBPVP8X", 8, "latin1"); b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3); return `data:image/webp;base64,${b.toString("base64")}`; };
ok("a PNG's size is read from its header", JSON.stringify(F.headerDims(Buffer.from(png(800, 600).split(",")[1], "base64"))) === "[800,600]");
ok("a JPEG's size is read from its SOF marker", JSON.stringify(F.headerDims(Buffer.from(jpg(1024, 768).split(",")[1], "base64"))) === "[1024,768]");
ok("a WebP (VP8X) size is read", JSON.stringify(F.headerDims(Buffer.from(webpX(2000, 1500).split(",")[1], "base64"))) === "[2000,1500]");
ok("a sound PNG, JPEG and WebP pass", [png(800, 600), jpg(1024, 768), webpX(2000, 1500)].every((u) => F.pictureProblems(u).length === 0));
for (const [n, u, re] of [
  ["a GIF", "data:image/gif;base64,R0lGODlhAQABAAAAACw=", /WebP, JPEG or PNG/],
  ["an SVG (script-capable)", `data:image/svg+xml;base64,${Buffer.from("<svg onload=alert(1)>").toString("base64")}`, /WebP, JPEG or PNG/],
  ["a PNG label on JPEG bytes", `data:image/png;base64,${jpg(800, 600).split(",")[1]}`, /says png/],
  ["bytes that aren't an image", `data:image/png;base64,${Buffer.from("hello world, not a picture").toString("base64")}`, /bytes aren't/],
  ["a picture under 64 px", png(32, 600), /64–4,096/],
  ["a decompression bomb (4096×4096 is fine, 4097 isn't)", png(4097, 4000), /64–4,096/],
  ["over 900 KB", `data:image/png;base64,${"A".repeat(900_001)}`, /900 KB/],
  ["a remote URL", "https://example.com/x.png", /WebP, JPEG or PNG/],
]) ok(`refused: ${n}`, F.pictureProblems(u).some((x) => re.test(x)), F.pictureProblems(u));
ok("a reference says what it is and how far to trust it", F.referenceProblems({ role: "floor_plan", provenance: "measured", label: "Survey, 2026-12-01", caption: null, data_url: png(1200, 900) }, 0).length === 0);
ok("a photo can't claim to be measured", F.referenceProblems({ role: "photo", provenance: "measured", label: "x", caption: null, data_url: png(800, 600) }, 0).some((x) => /can't be measured/.test(x)));
ok("at most 12 references a design", F.referenceProblems({ role: "photo", provenance: "actual", label: "x", caption: null, data_url: png(800, 600) }, 12).some((x) => /at most 12/.test(x)));
ok("a room marked measured with no measured reference is said", F.measuredClaim(true, [{ provenance: "actual" }]) && !F.measuredClaim(true, [{ provenance: "measured" }]) && !F.measuredClaim(false, []));

// ── approval and publication into the Deal Room (lib/designStudio/publish) ─────────────────────────────────────────
{ const head = { hash: M.contentHash(DOC), body: DOC };
  const pic = { id: "r1", revision_hash: head.hash, kind: "geometric", data_url: png(800, 600), provenance: {} };
  ok("nothing saved → can't approve", P.approvalProblems({ working: DOC, head: null, renders: [] }).some((x) => /Save the design/.test(x)));
  ok("unsaved changes → can't approve", P.approvalProblems({ working: M.applyOps(DOC, [{ op: "setLighting", level: 1.2 }]).doc, head, renders: [pic] }).some((x) => /unsaved/.test(x)));
  ok("no picture of the revision → can't approve", P.approvalProblems({ working: DOC, head, renders: [{ ...pic, revision_hash: "cd".repeat(32) }] }).some((x) => /picture/.test(x)));
  ok("a body that doesn't match its hash → can't approve", P.approvalProblems({ working: DOC, head: { hash: head.hash, body: M.applyOps(DOC, [{ op: "setLighting", level: 1.2 }]).doc }, renders: [pic] }).some((x) => /fingerprint/.test(x)));
  ok("saved, sound, pictured → approvable", P.approvalProblems({ working: DOC, head, renders: [pic] }).length === 0);
  const ap = { id: "a1", revision_hash: head.hash, approved_at: "2026-12-16T00:00:00Z", plan_image_id: null, published_at: null };
  ok("publish: not approved → refused", P.publishProblems({ approval: null, render: pic, planId: "p" }).length > 0);
  ok("publish: a picture of another revision → refused", P.publishProblems({ approval: ap, render: { ...pic, revision_hash: "cd".repeat(32) }, planId: "p" }).some((x) => /isn't of the approved/.test(x)));
  ok("publish: no plan → refused", P.publishProblems({ approval: ap, render: pic, planId: null }).some((x) => /plan/.test(x)));
  ok("publish: a concept picture that doesn't say how it was made → refused", P.publishProblems({ approval: ap, render: { ...pic, kind: "concept" }, planId: "p" }).some((x) => /how it was made/.test(x)));
  ok("publish: the approved revision's picture, to a plan → allowed", P.publishProblems({ approval: ap, render: pic, planId: "p" }).length === 0);
  const row = P.planImageRow({ approval: ap, render: pic, doc: DOC, planId: "p" });
  ok("the plan picture is a 'render' labelled with its revision and 'illustrative' (the room isn't measured)", row.kind === "render" && row.label.includes(head.hash.slice(0, 8)) && /illustrative/.test(row.label) && row.label.length <= 160 && row.plan_id === "p");
  ok("…the sign's words travel as its caption (text), the picture is the render's bytes", row.caption === "Signs: GT3 PERFORMANCE BAR" && row.data_url === pic.data_url);
  const longSigns = { ...DOC, signs: Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, surface: "wall", text: "X".repeat(58), tagline: null })) };
  ok("…a caption never runs past 0478's 200 characters", P.planImageRow({ approval: ap, render: pic, doc: longSigns, planId: "p" }).caption.length <= 200);
  ok("state: no approval → draft, nothing on a link", P.publicationState({ working: DOC, approvals: [] }).state === "draft");
  ok("state: approved, not published", P.publicationState({ working: DOC, approvals: [ap] }).state === "approved");
  const edited = M.applyOps(DOC, [{ op: "setSign", id: "back", text: "INTERNAL DRAFT" }]).doc;
  const st = P.publicationState({ working: edited, approvals: [{ ...ap, plan_image_id: "img1", published_at: "x" }] });
  ok("state: published, and edits after approval are said to stay inside GT3", st.state === "published" && st.says.some((x) => /stay inside GT3/.test(x)) && st.says.some((x) => /published again/.test(x)));
  { const A = { ...ap, id: "a0", revision_hash: "aa".repeat(32), approved_at: "2026-12-16T01:00:00Z", plan_image_id: "imgA", published_at: "x" };
    const B = { ...ap, id: "b0", revision_hash: "bb".repeat(32), approved_at: "2026-12-16T02:00:00Z", plan_image_id: null };
    const both = P.publicationState({ working: DOC, approvals: [A, B] });
    ok("state: A published while B approved — both said, apart (A on the plan; B approved, publishing replaces A)", both.state === "published" && both.published === A.revision_hash && both.approved === B.revision_hash && both.says.some((x) => x.includes("aaaaaaaa") && /plan's picture/.test(x)) && both.says.some((x) => x.includes("bbbbbbbb") && /replaces aaaaaaaa/.test(x)), both); }
  ok("…and the plan picture made from the APPROVED revision carries none of the internal edit", !JSON.stringify(P.planImageRow({ approval: ap, render: pic, doc: DOC, planId: "p" })).includes("INTERNAL DRAFT"));
  ok("approval notes: unmeasured room, conceptual reference", P.approvalNotes({ ...DOC, references: [{ ...REF, provenance: "conceptual" }] }).length === 2); }

// ── The store's room as a design and back (lib/designStudio/layout) ────────────────────────────────────────────────
{ const layout = { id: "6f1e0000-0000-4000-8000-0000000000aa", name: "Illustrative — gym bar", width_in: 240, depth_in: 300, ceiling_in: 120, notes: null, items: [
    { id: "6f1e0000-0000-4000-8000-0000000000b1", kind: "order_counter", label: null, x_in: 120, y_in: 60, rot: 0, w_in: 96, d_in: 30, h_in: 42, why: null, pillars: [], sort: 0 },
    { id: "6f1e0000-0000-4000-8000-0000000000b2", kind: "menu_board", label: null, x_in: 120, y_in: 4, rot: 0, w_in: 72, d_in: 4, h_in: 36, why: null, pillars: [], sort: 1 },
    { id: "6f1e0000-0000-4000-8000-0000000000b3", kind: "two_top", label: "By the window", x_in: 60, y_in: 220, rot: 90, w_in: 30, d_in: 30, h_in: 30, why: null, pillars: [], sort: 2 }] };
  const d = L.fromLayout(layout);
  ok("a Store room becomes a sound design (its things, views, a sign and a menu)", M.validateDoc(d).length === 0 && d.objects.length === 3 && d.cameras.length === 3 && d.signs.some((s) => s.id === "menu"), M.validateDoc(d));
  ok("…'Illustrative —' rooms are not measured", d.room.measured === false && L.fromLayout({ ...layout, name: "Gym, surveyed" }).room.measured === true);
  const back = L.toLayout(d, layout.id);
  ok("…and drawn back as a Store room, the same places and sizes", back.items.length === 3 && back.items[2].x_in === 60 && back.items[2].rot === 90 && back.width_in === 240);
  const turned = M.applyOps(d, [{ op: "rotate", id: d.objects[2].id, rot_deg: 100 }]).doc;
  ok("…a design's free angle is drawn at the nearest quarter turn", L.toLayout(turned, "x").items[2].rot === 90);
  const added = L.newObject(d, "lounge", { x: 5, y: 5 });
  ok("a new object is placed inside the room with a unique id", M.applyOps(d, [{ op: "add", object: added }]).ok && added.id === "lounge_1");
  ok("…and the house rule holds for the add sheet too", !M.applyOps(d, [{ op: "add", object: L.newObject(d, "espresso_machine", { x: 100, y: 100 }) }]).ok); }

console.log(`DESIGN STUDIO (lib/designStudio): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
