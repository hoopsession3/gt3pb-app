// THE DESIGN DOCUMENT (Design Studio foundation, 2026-12-15; the studio, 2026-12-16). One structured, editable description of a space — the room,
// what's in it (position, rotation, size, material), the lighting, the cameras, the signs, the brand assets it uses and
// the rules it must keep — and the operations that change it. Pure: no I/O, no clock, no randomness; runs on the server
// and in the browser alike.
//
// Every change is an operation (move, rotate, resize, add, remove, replace, setMaterial, setLighting, setSign,
// setCamera). applyOps checks EVERY operation against the document first and applies all of them or none: an unknown
// id, a step out of the room, a locked object, an unknown field — any one refused refuses the batch, and the document
// comes back untouched. A saved state is a REVISION: its content hash is sha256 over a stable JSON of the document, its
// parent the hash before. A render (a geometric view or a concept picture) names the revision hash it was made from, so
// staleRenders can say which pictures no longer show the design. Units are inches; the origin is the room's back-left
// corner, x across the width, y toward the front; rotation is degrees clockwise about the object's centre.
//
// The objects' kinds are the 3D Design Room's catalog (lib/vision.ts CATALOG), so a design can be read into and out of
// The store's layouts without a translation table.

import { isUuid } from "../uuid";

export const DESIGN_SCHEMA = 1;

export type Room = { name: string; width_in: number; depth_in: number; ceiling_in: number; measured: boolean };
export type DesignObject = {
  id: string; kind: string; label: string | null;
  x_in: number; y_in: number; rot_deg: number; w_in: number; d_in: number; h_in: number;
  material: string | null;
  /** The Primal Experience Library item it stands for, when one is chosen (id only). */
  library_ref: string | null;
};
export type Lighting = { warmthK: number; level: number };
export type Camera = { id: string; label: string; eye: { x_in: number; y_in: number; z_in: number }; target: { x_in: number; y_in: number; z_in: number } };
/** A sign is TEXT laid over the picture (an SVG overlay), never pixels baked into one: the words stay editable, and a
 *  picture made from the design carries none of them. A menu board's lines (`lines`) are a sign's too. */
export type Sign = { id: string; surface: string; text: string; tagline: string | null; lines?: string[] | null };
/** What a reference is (customer photo, floor plan, inspiration) and how far it can be trusted: an ACTUAL photo of the
 *  space, a CONCEPTUAL picture (an interpretation — not the place, not measured), or a MEASURED drawing. The bytes live
 *  in design_references (0481); the design names the reference, so a revision says what it was drawn against. */
export const REF_ROLES = ["photo", "floor_plan", "reference"] as const;
export const PROVENANCES = ["actual", "conceptual", "measured"] as const;
export type RefRole = (typeof REF_ROLES)[number];
export type Provenance = (typeof PROVENANCES)[number];
export type RefLink = { id: string; role: RefRole; provenance: Provenance; label: string };
export type BrandAssetRef = { id: string; role: string; ref: string };
export type Constraints = {
  /** If set, the only kinds the design may hold (the interpreter's "allowed list"). */
  allowedKinds: string[] | null;
  /** Kinds never allowed in a design (the house rule: no espresso). */
  forbiddenKinds: string[];
  /** Objects no operation may touch. */
  lockedIds: string[];
  minAisle_in: number | null;
};
export type DesignDoc = {
  schema: typeof DESIGN_SCHEMA; name: string; room: Room; objects: DesignObject[]; lighting: Lighting;
  cameras: Camera[]; activeCamera: string | null; signs: Sign[]; brandAssets: BrandAssetRef[]; constraints: Constraints;
  references: RefLink[];
};

// ── limits ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const LIMITS = {
  objects: 400, ops: 50, signText: 60, label: 80, signs: 12, menuLines: 14, references: 12, cameras: 12, room: { min: 24, max: 6000 }, size: { min: 1 },
  warmthK: { min: 1800, max: 6500 }, level: { min: 0, max: 2 },
} as const;
export const ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const KIND = /^[a-z][a-z0-9_]{1,39}$/;
export const MATERIAL = /^[a-z][a-z0-9_-]{0,39}$/;
/** Printable text: no control characters, no markup brackets. */
const TEXT = /^[^\u0000-\u001f\u007f<>{}]*$/;
export const HOUSE_FORBIDDEN = ["espresso_machine"];
/** What the interpreter means by "equipment": the bar and back-of-house kinds of the catalog, plus a few the catalog doesn't carry. */
export const EQUIPMENT_KINDS = ["tap_tower", "bottle_cooler", "broth_station", "brew_vessels", "prep_counter", "reach_in", "ice_machine", "three_sink", "hand_sink", "espresso_machine", "blender_station", "kegerator", "grinder"];

// ── stable JSON and sha256 (pure, so the same hash is made server side and in the browser) ────────────────────────────
export function stableJson(v: unknown): string {
  if (v === null || typeof v !== "object") {
    if (typeof v === "number" && !Number.isFinite(v)) throw new Error("stableJson: non-finite number");
    if (v === undefined) return "null";
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
}
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export function sha256Hex(s: string): string {
  const bytes = new TextEncoder().encode(s);
  const len = bytes.length, total = ((len + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(total); m.set(bytes); m[len] = 0x80;
  const bits = len * 8; const dv = new DataView(m.buffer);
  dv.setUint32(total - 8, Math.floor(bits / 0x100000000)); dv.setUint32(total - 4, bits >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const r = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = r(W[i - 15], 7) ^ r(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = r(W[i - 2], 17) ^ r(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, "0")).join("");
}
export const contentHash = (doc: DesignDoc) => sha256Hex(stableJson(doc));

// ── revisions and renders ─────────────────────────────────────────────────────────────────────────────────────────
export type Revision = { hash: string; parent: string | null; note: string; doc: DesignDoc };
const deepFreeze = <T>(x: T): T => { if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.freeze(x); for (const v of Object.values(x as object)) deepFreeze(v); } return x; };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
/** A new revision of `doc` after `parent` (null for the first). Frozen: a revision is never edited, only followed. */
export function makeRevision(doc: DesignDoc, parent: Revision | null, note: string): Revision {
  const problems = validateDoc(doc);
  if (problems.length) throw new Error(`makeRevision: ${problems[0]}`);
  const copy = clone(doc);
  return deepFreeze({ hash: contentHash(copy), parent: parent?.hash ?? null, note: String(note).slice(0, 200), doc: copy });
}

export type RenderKind = "geometric" | "concept";
export type Render = { id: string; revisionHash: string; kind: RenderKind; camera: string | null; provenance: { model: string | null; promptHash: string | null; sourceRefs: string[] } };
/** The renders that no longer show the design: made from any revision but the current one. */
export const staleRenders = (doc: DesignDoc, renders: readonly Render[]) => { const now = contentHash(doc); return renders.filter((r) => r.revisionHash !== now); };

// ── operations ────────────────────────────────────────────────────────────────────────────────────────────────────
export type Op =
  | { op: "move"; id: string; x_in: number; y_in: number }
  | { op: "rotate"; id: string; rot_deg: number }
  | { op: "resize"; id: string; w_in?: number; d_in?: number; h_in?: number }
  | { op: "add"; object: DesignObject }
  | { op: "remove"; id: string }
  | { op: "replace"; id: string; kind: string; label?: string | null; w_in?: number; d_in?: number; h_in?: number }
  | { op: "setMaterial"; id: string; material: string }
  | { op: "setLighting"; warmthK?: number; level?: number }
  | { op: "setSign"; id: string; text?: string; tagline?: string | null; lines?: string[] | null }
  | { op: "setCamera"; id: string }
  | { op: "addSign"; sign: Sign }
  | { op: "removeSign"; id: string }
  | { op: "putCamera"; camera: Camera }
  | { op: "attachRef"; ref: RefLink }
  | { op: "detachRef"; id: string };
export const OP_NAMES = ["move", "rotate", "resize", "add", "remove", "replace", "setMaterial", "setLighting", "setSign", "setCamera", "addSign", "removeSign", "putCamera", "attachRef", "detachRef"] as const;
const OP_KEYS: Record<Op["op"], { req: string[]; opt: string[] }> = {
  move: { req: ["id", "x_in", "y_in"], opt: [] },
  rotate: { req: ["id", "rot_deg"], opt: [] },
  resize: { req: ["id"], opt: ["w_in", "d_in", "h_in"] },
  add: { req: ["object"], opt: [] },
  remove: { req: ["id"], opt: [] },
  replace: { req: ["id", "kind"], opt: ["label", "w_in", "d_in", "h_in"] },
  setMaterial: { req: ["id", "material"], opt: [] },
  setLighting: { req: [], opt: ["warmthK", "level"] },
  setSign: { req: ["id"], opt: ["text", "tagline", "lines"] },
  setCamera: { req: ["id"], opt: [] },
  addSign: { req: ["sign"], opt: [] },
  removeSign: { req: ["id"], opt: [] },
  putCamera: { req: ["camera"], opt: [] },
  attachRef: { req: ["ref"], opt: [] },
  detachRef: { req: ["id"], opt: [] },
};
const SIGN_KEYS = ["id", "surface", "text", "tagline", "lines"], CAMERA_KEYS = ["id", "label", "eye", "target"], REF_KEYS = ["id", "role", "provenance", "label"];
const OBJECT_KEYS = ["id", "kind", "label", "x_in", "y_in", "rot_deg", "w_in", "d_in", "h_in", "material", "library_ref"];

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
/** The object's footprint, as an axis-aligned box around its rotated rectangle. */
export function footprint(o: Pick<DesignObject, "x_in" | "y_in" | "w_in" | "d_in" | "rot_deg">) {
  const t = (o.rot_deg * Math.PI) / 180, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
  const hw = (o.w_in * c + o.d_in * s) / 2, hd = (o.w_in * s + o.d_in * c) / 2;
  return { x0: o.x_in - hw, x1: o.x_in + hw, y0: o.y_in - hd, y1: o.y_in + hd };
}
const EPS = 1e-6;
function objectProblems(o: DesignObject, doc: DesignDoc, entering = false): string[] {
  const p: string[] = [];
  if (!ID.test(o.id)) p.push(`object id "${String(o.id).slice(0, 40)}" isn't a short id`);
  if (!KIND.test(o.kind)) p.push(`${o.id}: kind isn't a catalog kind`);
  const forbidden = [...HOUSE_FORBIDDEN, ...doc.constraints.forbiddenKinds];
  if (forbidden.includes(o.kind) || /espresso/.test(o.kind)) p.push(`${o.id}: ${o.kind} isn't allowed in a GT3 design`);
  // The allowed list governs what ENTERS the design (an add, a replace); what is already there is what it removes.
  if (entering && doc.constraints.allowedKinds && !doc.constraints.allowedKinds.includes(o.kind)) p.push(`${o.id}: ${o.kind} isn't on the allowed list`);
  if (o.label !== null && (typeof o.label !== "string" || o.label.length > LIMITS.label || !TEXT.test(o.label))) p.push(`${o.id}: label isn't plain text`);
  if (o.material !== null && (typeof o.material !== "string" || !MATERIAL.test(o.material))) p.push(`${o.id}: material isn't a material id`);
  if (o.library_ref !== null && (typeof o.library_ref !== "string" || !/^[0-9a-f-]{36}$/.test(o.library_ref))) p.push(`${o.id}: library_ref isn't a library id`);
  for (const k of ["x_in", "y_in", "rot_deg", "w_in", "d_in", "h_in"] as const) if (!fin(o[k])) p.push(`${o.id}: ${k} isn't a number`);
  if (p.length) return p;
  if (o.rot_deg < 0 || o.rot_deg >= 360) p.push(`${o.id}: rotation is outside 0–359°`);
  if (o.w_in < LIMITS.size.min || o.d_in < LIMITS.size.min || o.h_in < LIMITS.size.min) p.push(`${o.id}: a size is under ${LIMITS.size.min}″`);
  if (o.h_in > doc.room.ceiling_in + EPS) p.push(`${o.id}: taller than the ceiling (${doc.room.ceiling_in}″)`);
  const f = footprint(o);
  if (f.x0 < -EPS || f.y0 < -EPS || f.x1 > doc.room.width_in + EPS || f.y1 > doc.room.depth_in + EPS) p.push(`${o.id}: outside the room`);
  return p;
}
const plain = (t: unknown): t is string => typeof t === "string" && t.length <= LIMITS.signText && TEXT.test(t);
const point = (v: unknown) => !!v && typeof v === "object" && ["x_in", "y_in", "z_in"].every((k) => fin((v as Record<string, unknown>)[k]));
function cameraProblem(c: Camera): string | null {
  if (!c || typeof c !== "object" || typeof c.id !== "string" || !ID.test(c.id)) return "a view needs a short id";
  if (typeof c.label !== "string" || !c.label || c.label.length > LIMITS.label || !TEXT.test(c.label)) return `view ${c.id}: label isn't plain text`;
  if (!point(c.eye) || !point(c.target)) return `view ${c.id}: eye and target are points in inches`;
  return null;
}
function refProblem(r: RefLink): string | null {
  if (!r || typeof r !== "object" || !isUuid(r.id)) return "a reference is named by its id";
  if (!(REF_ROLES as readonly string[]).includes(r.role)) return `reference ${r.id}: role isn't one of ${REF_ROLES.join(", ")}`;
  if (!(PROVENANCES as readonly string[]).includes(r.provenance)) return `reference ${r.id}: provenance isn't actual, conceptual or measured`;
  if (typeof r.label !== "string" || !r.label.trim() || r.label.length > LIMITS.label || !TEXT.test(r.label)) return `reference ${r.id}: label isn't plain text`;
  return null;
}
/** Everything wrong with a document (empty when it's sound). */
export function validateDoc(doc: DesignDoc): string[] {
  const p: string[] = [];
  if (!doc || doc.schema !== DESIGN_SCHEMA) return ["not a design document of this schema"];
  const r = doc.room;
  for (const k of ["width_in", "depth_in", "ceiling_in"] as const) if (!fin(r?.[k]) || r[k] < LIMITS.room.min || r[k] > LIMITS.room.max) p.push(`room ${k} is out of range`);
  if (p.length) return p;
  if (!Array.isArray(doc.objects) || doc.objects.length > LIMITS.objects) return [`a design holds at most ${LIMITS.objects} objects`];
  const ids = new Set<string>();
  for (const o of doc.objects) { if (ids.has(o.id)) p.push(`duplicate id ${o.id}`); ids.add(o.id); p.push(...objectProblems(o, doc)); }
  const L = doc.lighting;
  if (!fin(L?.warmthK) || L.warmthK < LIMITS.warmthK.min || L.warmthK > LIMITS.warmthK.max) p.push("lighting warmth is out of range");
  if (!fin(L?.level) || L.level < LIMITS.level.min || L.level > LIMITS.level.max) p.push("lighting level is out of range");
  if (doc.activeCamera !== null && !doc.cameras.some((c) => c.id === doc.activeCamera)) p.push("the active camera isn't one of the cameras");
  if (!Array.isArray(doc.signs) || doc.signs.length > LIMITS.signs) return [...p, `a design holds at most ${LIMITS.signs} signs`];
  const signIds = new Set<string>();
  for (const s of doc.signs) {
    if (!s || typeof s.id !== "string" || !ID.test(s.id) || signIds.has(s.id)) { p.push(`sign "${String(s?.id).slice(0, 40)}" needs a short id of its own`); continue; }
    signIds.add(s.id);
    if (typeof s.surface !== "string" || !ID.test(s.surface)) p.push(`sign ${s.id}: surface isn't a short id`);
    if (!plain(s.text) || (s.tagline != null && !plain(s.tagline))) p.push(`sign ${s.id}: text isn't plain text of ≤ ${LIMITS.signText} characters`);
    if (s.lines != null && (!Array.isArray(s.lines) || s.lines.length > LIMITS.menuLines || !s.lines.every(plain))) p.push(`sign ${s.id}: menu lines are at most ${LIMITS.menuLines} lines of plain text`);
  }
  if (!Array.isArray(doc.cameras) || doc.cameras.length > LIMITS.cameras) return [...p, `a design holds at most ${LIMITS.cameras} views`];
  const camIds = new Set<string>();
  for (const c of doc.cameras) { if (cameraProblem(c) || camIds.has(c.id)) p.push(`view "${String(c?.id).slice(0, 40)}" isn't a sound view`); else camIds.add(c.id); }
  if (!Array.isArray(doc.references) || doc.references.length > LIMITS.references) return [...p, `a design names at most ${LIMITS.references} references`];
  const refIds = new Set<string>();
  for (const r of doc.references) { const q = refProblem(r); if (q || refIds.has(r.id)) p.push(q ?? `reference ${r.id} is named twice`); else refIds.add(r.id); }
  return p;
}

export type OpError = { index: number; op: string; reason: string };
export type ApplyResult = { ok: true; doc: DesignDoc; changed: string[] } | { ok: false; errors: OpError[]; doc: DesignDoc };

/** Check one operation's shape (field names and types) — nothing about the document yet. */
export function opShapeProblem(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "not an operation";
  const o = raw as Record<string, unknown>;
  if (typeof o.op !== "string" || !own(OP_KEYS, o.op)) return `unknown operation "${String(o.op).slice(0, 40)}"`;
  const spec = OP_KEYS[o.op as Op["op"]];
  for (const k of Object.keys(o)) if (k !== "op" && !spec.req.includes(k) && !spec.opt.includes(k)) return `"${k.slice(0, 40)}" isn't a field of ${o.op}`;
  for (const k of spec.req) if (!own(o, k)) return `${o.op} needs ${k}`;
  if (o.op === "resize" && !["w_in", "d_in", "h_in"].some((k) => own(o, k))) return "resize needs a size";
  if (o.op === "setLighting" && !own(o, "warmthK") && !own(o, "level")) return "setLighting needs warmthK or level";
  if (o.op === "setSign" && !own(o, "text") && !own(o, "tagline") && !own(o, "lines")) return "setSign needs text, tagline or lines";
  for (const k of ["x_in", "y_in", "rot_deg", "w_in", "d_in", "h_in", "warmthK", "level"]) if (own(o, k) && !fin(o[k])) return `${k} isn't a number`;
  for (const k of ["id", "kind", "material", "text"]) if (own(o, k) && typeof o[k] !== "string") return `${k} isn't text`;
  if (own(o, "tagline") && o.tagline !== null && typeof o.tagline !== "string") return "tagline isn't text";
  if (own(o, "lines") && o.lines !== null && (!Array.isArray(o.lines) || !o.lines.every((l) => typeof l === "string"))) return "lines isn't a list of text";
  const keysOf = (field: string, keys: string[], need: string[]) => {
    const v = o[field] as Record<string, unknown> | null;
    if (!v || typeof v !== "object" || Array.isArray(v)) return `${o.op} needs a ${field}`;
    for (const k of Object.keys(v)) if (!keys.includes(k)) return `"${k.slice(0, 40)}" isn't a field of a ${field}`;
    for (const k of need) if (!own(v, k)) return `the ${field} needs ${k}`;
    return null;
  };
  if (o.op === "addSign") return keysOf("sign", SIGN_KEYS, ["id", "surface", "text", "tagline"]);
  if (o.op === "putCamera") return keysOf("camera", CAMERA_KEYS, CAMERA_KEYS);
  if (o.op === "attachRef") return keysOf("ref", REF_KEYS, REF_KEYS);
  if (o.op === "add") {
    const ob = o.object as Record<string, unknown> | null;
    if (!ob || typeof ob !== "object" || Array.isArray(ob)) return "add needs an object";
    for (const k of Object.keys(ob)) if (!OBJECT_KEYS.includes(k)) return `"${k.slice(0, 40)}" isn't a field of an object`;
    for (const k of OBJECT_KEYS) if (!own(ob, k)) return `the added object needs ${k}`;
  }
  return null;
}

const norm = (deg: number) => ((Math.round(deg * 1000) / 1000) % 360 + 360) % 360;
/** Apply every operation, or none. The input document is never changed. */
export function applyOps(doc: DesignDoc, ops: readonly unknown[]): ApplyResult {
  const errors: OpError[] = [];
  if (!Array.isArray(ops) || ops.length === 0) return { ok: false, errors: [{ index: -1, op: "", reason: "no operations" }], doc };
  if (ops.length > LIMITS.ops) return { ok: false, errors: [{ index: -1, op: "", reason: `at most ${LIMITS.ops} operations at once` }], doc };
  const before = validateDoc(doc);
  if (before.length) return { ok: false, errors: [{ index: -1, op: "", reason: `the document isn't sound: ${before[0]}` }], doc };
  const n = clone(doc); const changed: string[] = [];
  const locked = new Set(n.constraints.lockedIds);
  const find = (id: string) => n.objects.find((x) => x.id === id);
  ops.forEach((raw, index) => {
    const shape = opShapeProblem(raw);
    const name = (raw as { op?: unknown })?.op; const opName = typeof name === "string" ? name.slice(0, 40) : "";
    const fail = (reason: string) => errors.push({ index, op: opName, reason });
    if (shape) return fail(shape);
    const o = raw as Op;
    if ("id" in o && o.op !== "setSign" && o.op !== "setCamera" && o.op !== "removeSign" && o.op !== "detachRef") {
      if (!find(o.id)) return fail(`no object with id "${String(o.id).slice(0, 40)}"`);
      if (locked.has(o.id)) return fail(`${o.id} is locked`);
    }
    const it = "id" in o ? find(o.id) : undefined;
    let touched: DesignObject | undefined;
    switch (o.op) {
      case "move": it!.x_in = o.x_in; it!.y_in = o.y_in; touched = it; break;
      case "rotate": it!.rot_deg = norm(o.rot_deg); touched = it; break;
      case "resize": if (o.w_in != null) it!.w_in = o.w_in; if (o.d_in != null) it!.d_in = o.d_in; if (o.h_in != null) it!.h_in = o.h_in; touched = it; break;
      case "remove": n.objects = n.objects.filter((x) => x.id !== o.id); break;
      case "replace": it!.kind = o.kind; if (o.label !== undefined) it!.label = o.label; if (o.w_in != null) it!.w_in = o.w_in; if (o.d_in != null) it!.d_in = o.d_in; if (o.h_in != null) it!.h_in = o.h_in; it!.library_ref = null; touched = it; break;
      case "setMaterial": it!.material = o.material; touched = it; break;
      case "add": {
        const ob = clone(o.object);
        if (typeof ob.id !== "string" || find(ob.id)) return fail(`an object with id "${String(ob.id).slice(0, 40)}" already exists`);
        ob.rot_deg = fin(ob.rot_deg) ? norm(ob.rot_deg) : ob.rot_deg;
        n.objects.push(ob); touched = ob; break;
      }
      case "setLighting": if (o.warmthK != null) n.lighting.warmthK = o.warmthK; if (o.level != null) n.lighting.level = o.level; break;
      case "setSign": {
        const s = n.signs.find((x) => x.id === o.id);
        if (!s) return fail(`no sign with id "${String(o.id).slice(0, 40)}"`);
        if (o.text !== undefined) s.text = o.text; if (o.tagline !== undefined) s.tagline = o.tagline; if (o.lines !== undefined) s.lines = o.lines; break;
      }
      case "addSign": {
        if (n.signs.some((x) => x.id === o.sign.id)) return fail(`a sign with id "${String(o.sign.id).slice(0, 40)}" already exists`);
        n.signs.push(clone(o.sign)); break;
      }
      case "removeSign": if (!n.signs.some((x) => x.id === o.id)) return fail(`no sign with id "${String(o.id).slice(0, 40)}"`); n.signs = n.signs.filter((x) => x.id !== o.id); break;
      case "putCamera": {
        const q = cameraProblem(o.camera); if (q) return fail(q);
        const c = clone(o.camera), i = n.cameras.findIndex((x) => x.id === c.id);
        if (i >= 0) n.cameras[i] = c; else n.cameras.push(c); break;
      }
      case "attachRef": {
        const q = refProblem(o.ref); if (q) return fail(q);
        if (n.references.some((x) => x.id === o.ref.id)) return fail(`reference ${o.ref.id} is already attached`);
        n.references.push(clone(o.ref)); break;
      }
      case "detachRef": if (!n.references.some((x) => x.id === o.id)) return fail(`no reference ${String(o.id).slice(0, 40)} on this design`); n.references = n.references.filter((x) => x.id !== o.id); break;
      case "setCamera": if (!n.cameras.some((c) => c.id === o.id)) return fail(`no camera "${String(o.id).slice(0, 40)}"`); n.activeCamera = o.id; break;
    }
    if (touched) { const p = objectProblems(touched, n, o.op === "add" || o.op === "replace"); if (p.length) return fail(p[0]); }
    changed.push(`${o.op}${"id" in o ? ` ${o.id}` : o.op === "add" ? ` ${o.object.id}` : o.op === "addSign" ? ` ${o.sign.id}` : o.op === "putCamera" ? ` ${o.camera.id}` : o.op === "attachRef" ? ` ${o.ref.id}` : ""}`);
  });
  if (!errors.length) { const p = validateDoc(n); if (p.length) errors.push({ index: -1, op: "", reason: p[0] }); }
  return errors.length ? { ok: false, errors, doc } : { ok: true, doc: n, changed };
}

/** A blank, sound document for a room. */
export function emptyDoc(room: Room, name = room.name): DesignDoc {
  return {
    schema: DESIGN_SCHEMA, name, room: { ...room }, objects: [], lighting: { warmthK: 3000, level: 1 }, cameras: [], activeCamera: null,
    signs: [], brandAssets: [], constraints: { allowedKinds: null, forbiddenKinds: [], lockedIds: [], minAisle_in: null }, references: [],
  };
}
