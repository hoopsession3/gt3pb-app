// A DESIGN'S REFERENCES — CUSTOMER PHOTOS, FLOOR PLANS, INSPIRATION (2026-12-16). Pure. The same picture rules as a
// plan's pictures (0478), checked here before anything is sent and again by the database (0481): a WebP, JPEG or PNG
// data: URL of at most ~900 KB whose first bytes really are that kind of image, whose header says 64–4,096 pixels a side
// and at most 16.8 megapixels (no decompression bombs); at most 12 a design. Each says what it is (a photo, a floor plan,
// a reference) and how far it can be trusted — its PROVENANCE, shown wherever it is:
//   actual     — a photograph of the real space (used with permission);
//   conceptual — an interpretation: not the place, not measured;
//   measured   — a drawing or survey with real dimensions.
import { LIMITS, PROVENANCES, REF_ROLES, type Provenance, type RefRole } from "./model";

export const MAX_DATA_URL = 900_000, SEND_UNDER = 880_000, MAX_REFS = LIMITS.references;
export const PROVENANCE_WORD: Record<Provenance, string> = {
  actual: "Actual — a photograph of the real space",
  conceptual: "Conceptual — an interpretation, not the actual space, not measured",
  measured: "Measured — real dimensions",
};
export const PROVENANCE_SHORT: Record<Provenance, string> = { actual: "Actual", conceptual: "Conceptual", measured: "Measured" };
export const ROLE_WORD: Record<RefRole, string> = { photo: "Customer photo", floor_plan: "Floor plan", reference: "Reference" };
/** What a role may honestly claim: a photo is of the actual space or an interpretation; a floor plan is measured or a sketch. */
export const ROLE_PROVENANCE: Record<RefRole, readonly Provenance[]> = { photo: ["actual", "conceptual"], floor_plan: ["measured", "conceptual"], reference: ["conceptual", "actual"] };

const DATA_URL = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/;
function b64bytes(s: string, max = Infinity): Uint8Array {
  const take = s.slice(0, Number.isFinite(max) ? Math.ceil(max / 3) * 4 : s.length);
  const bin = atob(take.length % 4 ? take.slice(0, take.length - (take.length % 4)) : take);
  const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export type Sniffed = "png" | "jpeg" | "webp";
export function sniff(b: Uint8Array): Sniffed | null {
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
  return null;
}
/** Width and height from the header (PNG IHDR; WebP VP8 / VP8L / VP8X; JPEG's first SOFn) — 0478's image_header_dims, here. */
export function headerDims(b: Uint8Array): [number, number] | null {
  const n = b.length, g = (i: number) => b[i] ?? 0;
  if (n >= 24 && sniff(b) === "png") return [((g(16) << 24) | (g(17) << 16) | (g(18) << 8) | g(19)) >>> 0, ((g(20) << 24) | (g(21) << 16) | (g(22) << 8) | g(23)) >>> 0];
  if (n >= 30 && sniff(b) === "webp") {
    const tag = String.fromCharCode(g(12), g(13), g(14), g(15));
    if (tag === "VP8 ") return [(g(26) | (g(27) << 8)) & 16383, (g(28) | (g(29) << 8)) & 16383];
    if (tag === "VP8L") return [1 + (g(21) | ((g(22) & 63) << 8)), 1 + ((g(22) >> 6) | (g(23) << 2) | ((g(24) & 15) << 10))];
    if (tag === "VP8X") return [1 + (g(24) | (g(25) << 8) | (g(26) << 16)), 1 + (g(27) | (g(28) << 8) | (g(29) << 16))];
    return null;
  }
  if (n >= 4 && g(0) === 255 && g(1) === 216) {
    let i = 2;
    while (i + 9 < n) {
      if (g(i) !== 255) return null;
      const m = g(i + 1);
      if (m === 255) { i += 1; continue; }
      const len = (g(i + 2) << 8) | g(i + 3);
      if (m >= 192 && m <= 207 && m !== 196 && m !== 200 && m !== 204) return [(g(i + 7) << 8) | g(i + 8), (g(i + 5) << 8) | g(i + 6)];
      i += 2 + len;
    }
  }
  return null;
}
/** Everything wrong with a picture as a data: URL (empty when it may be sent). */
export function pictureProblems(dataUrl: unknown): string[] {
  if (typeof dataUrl !== "string") return ["not a picture"];
  if (dataUrl.length > MAX_DATA_URL) return ["the picture is over 900 KB — shrink it first"];
  const m = DATA_URL.exec(dataUrl);
  if (!m) return ["only a WebP, JPEG or PNG picture can be attached"];
  const head = b64bytes(m[2], 65_536);
  const kind = sniff(head);
  if (!kind) return ["its bytes aren't a WebP, JPEG or PNG"];
  if (kind !== m[1]) return [`it says ${m[1]} but its bytes are ${kind}`];
  const d = headerDims(head);
  if (!d || d[0] < 64 || d[1] < 64 || d[0] > 4096 || d[1] > 4096 || d[0] * d[1] > 16_777_216) return ["its size must be 64–4,096 pixels a side"];
  return [];
}
export type ReferenceInput = { role: RefRole; provenance: Provenance; label: string; caption: string | null; data_url: string };
export function referenceProblems(r: ReferenceInput, countOnDesign: number): string[] {
  const p: string[] = [];
  if (!(REF_ROLES as readonly string[]).includes(r.role)) p.push("say what it is: a photo, a floor plan or a reference");
  else if (!(PROVENANCES as readonly string[]).includes(r.provenance)) p.push("say whether it is actual, conceptual or measured");
  else if (!ROLE_PROVENANCE[r.role].includes(r.provenance)) p.push(`a ${ROLE_WORD[r.role].toLowerCase()} can't be ${r.provenance}`);
  if (typeof r.label !== "string" || !r.label.trim() || r.label.length > LIMITS.label) p.push(`a label of 1–${LIMITS.label} characters`);
  if (r.caption != null && (typeof r.caption !== "string" || r.caption.length > 200)) p.push("a caption of at most 200 characters");
  if (countOnDesign >= MAX_REFS) p.push(`a design holds at most ${MAX_REFS} references`);
  return [...p, ...pictureProblems(r.data_url)];
}
/** A design that says its room is measured should show what it was measured from. */
export function measuredClaim(measured: boolean, refs: readonly { provenance: Provenance }[]): string | null {
  return measured && !refs.some((r) => r.provenance === "measured") ? "The room is marked measured, but no measured floor plan is attached." : null;
}
