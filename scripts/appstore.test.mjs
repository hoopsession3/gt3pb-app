// App Store screenshot capability: the token, the upload cutting, the public-only guard, the frame.
import { generateKeyPairSync, createVerify } from "node:crypto";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ascToken, cutParts, checkManifest, EDITABLE_STATES } from "./appstore/upload.mjs";
import { assertPublic, frameHtml, config, sha256 } from "./appstore/capture.mjs";

let pass = 0, fail = 0;
const ok = (n, c) => { if (c) pass++; else { fail++; console.log("  ✗ " + n); } };
const throws = (f) => { try { f(); return false; } catch { return true; } };

// token: ES256, Apple's audience, ≤ 20 minutes, verifiable with the public key
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });
const t = ascToken({ keyId: "KID123", issuerId: "iss-1", pem, now: 1000 });
const [h, b, s] = t.split(".");
const dec = (x) => JSON.parse(Buffer.from(x, "base64url").toString());
ok("header ES256 + kid", dec(h).alg === "ES256" && dec(h).kid === "KID123");
ok("aud + iss", dec(b).aud === "appstoreconnect-v1" && dec(b).iss === "iss-1");
ok("life ≤ 20 min", dec(b).exp - dec(b).iat <= 1200);
ok("signature verifies", createVerify("SHA256").update(`${h}.${b}`).verify({ key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")));
ok("missing key refused", throws(() => ascToken({ keyId: "a", issuerId: "b", pem: "" })));

// upload parts: exactly the ranges Apple names
const buf = Buffer.from("abcdefghij");
const parts = cutParts(buf, [{ offset: 0, length: 4 }, { offset: 4, length: 6 }]);
ok("parts cover file", Buffer.concat(parts.map((p) => p.part)).equals(buf));

// only a version still being prepared can change
ok("prepare editable", EDITABLE_STATES.has("PREPARE_FOR_SUBMISSION"));
ok("in review refused", !EDITABLE_STATES.has("WAITING_FOR_REVIEW") && !EDITABLE_STATES.has("READY_FOR_SALE"));

// customer screens only
ok("menu public", assertPublic("/menu"));
for (const r of ["/vision", "/present", "/crew", "/office", "/3mpire", "/menuX"]) ok(`${r} refused`, throws(() => assertPublic(r)));
ok("config routes public", config.screens.every((x) => !throws(() => assertPublic(x.route))));
ok("canvas 6.9in", config.canvas.width === 1320 && config.canvas.height === 2868);
ok("unique names", new Set(config.screens.map((x) => x.name)).size === config.screens.length);
ok("captions short", config.screens.every((x) => x.headline.length <= 32 && x.subline.length <= 70));

// frame escapes captions
const html = frameHtml({ headline: "<b>x</b>", subline: 'a"b', shotDataUrl: "data:,", markDataUrl: "data:,", width: 1320, height: 2868 });
ok("caption escaped", !html.includes("<b>x</b>") && html.includes("&lt;b&gt;"));
ok("frame uses the brand file", html.includes('class="mark" src="data:,"'));
ok("brand mark is the locked file", readFileSync(new URL("./appstore/brand/pb_white_on-black.svg", import.meta.url), "utf8").includes("<svg"));

// manifest guard: a changed file is refused
const d = mkdtempSync(join(tmpdir(), "as-"));
writeFileSync(join(d, "a.png"), "one");
writeFileSync(join(d, "manifest.json"), JSON.stringify({ screens: [{ file: "a.png", sha256: sha256(Buffer.from("one")) }] }));
ok("manifest matches", !throws(() => checkManifest(d)));
writeFileSync(join(d, "a.png"), "two");
ok("changed file refused", throws(() => checkManifest(d)));

console.log(`appstore: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
