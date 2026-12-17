// Publish generated screenshots to App Store Connect (the version still being prepared only).
//   ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8 (PEM text) from the environment — the same secrets ios.yml uses.
//   node scripts/appstore/upload.mjs <dir> [--apply]
// Without --apply it is a dry run: it reads App Store Connect, checks every file against
// manifest.json and prints the plan. With --apply it replaces the set's screenshots in order.
// Never prints the key, the token or a presigned upload URL.
import { readFileSync } from "node:fs";
import { createHash, createSign } from "node:crypto";
import { join } from "node:path";

const API = "https://api.appstoreconnect.apple.com/v1";
export const BUNDLE_ID = "com.gt3pb.app";
// Only a version that is still being edited may be changed. A version in review or live is refused.
export const EDITABLE_STATES = new Set(["PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED"]);

const b64url = (b) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

// ES256 JWT, 15-minute life (Apple allows at most 20).
// The ASC_KEY_P8 secret as it was pasted (line breaks lost, spaces, headers or not) back to a PEM the way ios.yml
// rebuilds it: keep only the base64 body, fold at 64, wrap in the PKCS#8 headers.
export function normalizePem(raw) {
  const body = String(raw || "").replace(/-----(BEGIN|END)[A-Z ]*-----/g, "").replace(/[^A-Za-z0-9+/=]/g, "");
  if (!body) return "";
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----\n`;
}

export function ascToken({ keyId, issuerId, pem: rawPem, now = Math.floor(Date.now() / 1000) }) {
  const pem = normalizePem(rawPem);
  if (!keyId || !issuerId || !pem) throw new Error("ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_P8 are required");
  const head = b64url(JSON.stringify({ alg: "ES256", kid: keyId, typ: "JWT" }));
  const body = b64url(JSON.stringify({ iss: issuerId, iat: now, exp: now + 900, aud: "appstoreconnect-v1" }));
  const sig = createSign("SHA256").update(`${head}.${body}`).sign({ key: pem, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${b64url(sig)}`;
}

// Apple returns the byte ranges to PUT; cut the file exactly as told.
export function cutParts(buf, ops) {
  return ops.map((o) => ({ ...o, part: buf.subarray(o.offset, o.offset + o.length) }));
}

// WHAT APPLE TAKES (App Store Connect Help › Screenshot specifications, read 2026-12-16): .png/.jpg/.jpeg; "Images can't
// include alpha channels or transparencies"; "at least one screenshot and … up to 10 screenshots per device size". The
// iPhone 6.9" slot (iPhone 17 Pro Max / 16 Pro Max …) takes 1260 × 2736, 1290 × 2796 or 1320 × 2868 portrait. The API
// has no APP_IPHONE_69: that slot is APP_IPHONE_67, which App Store Connect labels 6.9" and which takes all three sizes.
// Apple states no byte limit; 10 MB is this script's own ceiling (a 1320 × 2868 RGB PNG is ~1–4 MB).
export const DISPLAY_SIZES = { APP_IPHONE_67: [[1260, 2736], [1290, 2796], [1320, 2868]] };
export const MAX_SHOTS = 10, MIN_SHOTS = 1, MAX_BYTES = 10 * 1024 * 1024;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** One PNG as Apple takes it: the exact canvas, 8-bit RGB (colour type 2), no tRNS chunk, within the byte ceiling. */
export function validateShot(buf, { width, height } = { width: 1320, height: 2868 }) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) throw new Error("not a PNG");
  if (buf.length > MAX_BYTES) throw new Error(`${buf.length} bytes — over ${MAX_BYTES}`);
  if (buf.toString("latin1", 12, 16) !== "IHDR") throw new Error("PNG without IHDR first");
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20), depth = buf[24], type = buf[25];
  if (w !== width || h !== height) throw new Error(`${w} × ${h}, not ${width} × ${height}`);
  if (type !== 2) throw new Error(`PNG colour type ${type} — Apple takes no alpha channel: RGB (type 2) only`);
  if (depth !== 8) throw new Error(`bit depth ${depth}, not 8`);
  for (let at = 8; at + 8 <= buf.length;) {
    const len = buf.readUInt32BE(at), name = buf.toString("latin1", at + 4, at + 8);
    if (name === "tRNS") throw new Error("PNG carries transparency (tRNS)");
    if (name === "IEND") return { width: w, height: h, bytes: buf.length };
    at += 12 + len;
  }
  throw new Error("PNG without IEND (cut short)");
}

/** The whole set, before anything in App Store Connect is touched: every file as Apple takes it and as the manifest
 *  says, 1–10 of them, the display type's size, and the native app's own screens of the build's commit. */
export function checkManifest(dir) {
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const sizes = DISPLAY_SIZES[m.displayType];
  if (!sizes) throw new Error(`display type ${m.displayType} is not one this script knows (${Object.keys(DISPLAY_SIZES).join(", ")})`);
  if (!Array.isArray(m.screens) || m.screens.length < MIN_SHOTS || m.screens.length > MAX_SHOTS) throw new Error(`${m.screens?.length ?? 0} screenshots — Apple takes ${MIN_SHOTS} to ${MAX_SHOTS} per set`);
  if (new Set(m.screens.map((s) => s.file)).size !== m.screens.length) throw new Error("the same file twice");
  if (m.source !== "native") throw new Error(`source is ${m.source ?? "unstated"} — only the native app's own screens go to the App Store (capture.mjs --source native)`);
  if (m.qa?.passed !== true) throw new Error(`visual QA did not pass (${(m.qa?.problems ?? ["no QA recorded"]).join("; ")}) — capture.mjs must pass it`);
  const build = JSON.parse(readFileSync(new URL("./screens.json", import.meta.url), "utf8")).build;
  if (build?.commit && m.bundle?.commit !== build.commit) throw new Error(`the set is of ${m.bundle?.commit ?? "no commit"}, not build ${build.number} (${build.commit})`);
  if (m.bundle?.matchesBuild !== true || !/^[0-9a-f]{40}$/.test(m.bundle?.commit ?? "")) throw new Error("the manifest does not say the bundle is the build's commit");
  for (const s of m.screens) {
    if (!sizes.some(([w, h]) => w === s.width && h === s.height)) throw new Error(`${s.file}: ${s.width} × ${s.height} is not a ${m.displayType} size`);
    const buf = readFileSync(join(dir, s.file));
    const got = createHash("sha256").update(buf).digest("hex");
    if (got !== s.sha256) throw new Error(`${s.file}: sha256 differs from manifest`);
    try { validateShot(buf, { width: s.width, height: s.height }); } catch (e) { throw new Error(`${s.file}: ${e.message}`); }
  }
  return m;
}

async function main() {
  const [dir = ".appstore", flag] = process.argv.slice(2);
  const apply = flag === "--apply";
  const m = checkManifest(dir);          // every check, before App Store Connect is asked anything
  console.log(`${m.screens.length} screenshots, native app at ${m.bundle.commit.slice(0, 8)} — all ${m.displayType}-ready`);
  const token = ascToken({ keyId: process.env.ASC_KEY_ID, issuerId: process.env.ASC_ISSUER_ID, pem: process.env.ASC_KEY_P8 });
  const call = async (method, path, body) => {
    const r = await fetch(path.startsWith("http") ? path : API + path, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw new Error(`${method} ${path.split("?")[0]} → ${r.status} ${(await r.text()).slice(0, 300)}`);
    return r.status === 204 ? null : r.json();
  };

  const apps = await call("GET", `/apps?filter[bundleId]=${BUNDLE_ID}&limit=1`);
  const app = apps.data[0]; if (!app) throw new Error(`no app ${BUNDLE_ID}`);
  const vers = await call("GET", `/apps/${app.id}/appStoreVersions?filter[platform]=IOS&limit=10`);
  const ver = vers.data.find((v) => EDITABLE_STATES.has(v.attributes.appStoreState));
  if (!ver) throw new Error(`no editable iOS version (states: ${vers.data.map((v) => v.attributes.appStoreState).join(", ")})`);
  const locs = await call("GET", `/appStoreVersions/${ver.id}/appStoreVersionLocalizations`);
  const loc = locs.data.find((l) => l.attributes.locale === m.locale); if (!loc) throw new Error(`no ${m.locale} localization`);
  const sets = await call("GET", `/appStoreVersionLocalizations/${loc.id}/appScreenshotSets`);
  let set = sets.data.find((s) => s.attributes.screenshotDisplayType === m.displayType);
  const existing = set ? (await call("GET", `/appScreenshotSets/${set.id}/appScreenshots`)).data : [];
  console.log(`version ${ver.attributes.versionString} (${ver.attributes.appStoreState}), ${m.locale}, ${m.displayType}: ${existing.length} now, ${m.screens.length} to publish`);
  if (!apply) { console.log("dry run — nothing changed"); return; }

  if (!set) set = (await call("POST", "/appScreenshotSets", { data: { type: "appScreenshotSets", attributes: { screenshotDisplayType: m.displayType },
    relationships: { appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: loc.id } } } } })).data;
  for (const old of existing) await call("DELETE", `/appScreenshots/${old.id}`);

  const ids = [];
  for (const s of m.screens) {
    const buf = readFileSync(join(dir, s.file));
    const res = (await call("POST", "/appScreenshots", { data: { type: "appScreenshots", attributes: { fileName: s.file, fileSize: buf.length },
      relationships: { appScreenshotSet: { data: { type: "appScreenshotSets", id: set.id } } } } })).data;
    for (const p of cutParts(buf, res.attributes.uploadOperations)) {
      const h = Object.fromEntries((p.requestHeaders || []).map((x) => [x.name, x.value]));
      const r = await fetch(p.url, { method: p.method, headers: h, body: p.part });
      if (!r.ok) throw new Error(`${s.file}: part upload → ${r.status}`);
    }
    await call("PATCH", `/appScreenshots/${res.id}`, { data: { type: "appScreenshots", id: res.id,
      attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(buf).digest("hex") } } });
    ids.push(res.id);
    console.log(`✓ ${s.file} uploaded`);
  }
  await call("PATCH", `/appScreenshotSets/${set.id}/relationships/appScreenshots`, { data: ids.map((id) => ({ type: "appScreenshots", id })) });
  const after = (await call("GET", `/appScreenshotSets/${set.id}/appScreenshots`)).data;
  const states = after.map((a) => a.attributes.assetDeliveryState?.state);
  console.log(`set now holds ${after.length}: ${states.join(", ")}`);
  if (after.length !== m.screens.length) throw new Error("count after upload differs");
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
