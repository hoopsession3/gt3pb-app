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
export function ascToken({ keyId, issuerId, pem, now = Math.floor(Date.now() / 1000) }) {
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

export function checkManifest(dir) {
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  for (const s of m.screens) {
    const buf = readFileSync(join(dir, s.file));
    const got = createHash("sha256").update(buf).digest("hex");
    if (got !== s.sha256) throw new Error(`${s.file}: sha256 differs from manifest`);
  }
  return m;
}

async function main() {
  const [dir = ".appstore", flag] = process.argv.slice(2);
  const apply = flag === "--apply";
  const m = checkManifest(dir);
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
