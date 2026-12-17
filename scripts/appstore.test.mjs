// App Store screenshot capability: the token, the upload cutting, the public-only guard, the frame.
import { generateKeyPairSync, createVerify } from "node:crypto";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import sharp from "sharp";
import { ascToken, cutParts, checkManifest, validateShot, DISPLAY_SIZES, MAX_SHOTS, EDITABLE_STATES } from "./appstore/upload.mjs";
import { assertPublic, frameHtml, config, sha256, checkBundle, readOnly, parseArgs, flatten, statusBarSvg, deviceBox, BRAND } from "./appstore/capture.mjs";
import { redundancy, emptyRatio, checkFrame, checkSet, contactSheets, fictional } from "./appstore/qa.mjs";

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
// the secret as GitHub may hold it: one line, or spaces for line breaks (ios.yml's own repair, here too)
for (const [name, bent] of [["one line", pem.replace(/\n/g, "")], ["spaces", pem.replace(/\n/g, " ")], ["no headers", pem.replace(/-----[A-Z ]+-----/g, "")], ["CRLF", pem.replace(/\n/g, "\r\n")]]) {
  const tb = ascToken({ keyId: "KID123", issuerId: "iss-1", pem: bent, now: 1000 }).split(".");
  ok(`key pasted as ${name} still signs`, createVerify("SHA256").update(`${tb[0]}.${tb[1]}`).verify({ key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(tb[2], "base64url")));
}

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
ok("captions short", config.screens.every((x) => x.headline.length <= 36 && x.subline.length <= 70));
ok("4 screens: the menu → what's in it → stock up → your event", config.screens.map((x) => x.route).join(" ") === "/menu /menu /shop /book");
ok("the events screen's caption is the owner's, word for word", config.screens[3].headline === "Bring GT3 to your event." && config.screens[3].subline === "Premium performance fuel. Wherever you gather.");
ok("no health claims in a caption", config.screens.every((x) => !/\b(health|healthy|heal|cure|immun|detox|weight|boost|clean)\w*/i.test(`${x.headline} ${x.subline}`)));
ok("no web purchase in a caption", config.screens.every((x) => !/\b(web|website|online|gt3pb\.com)\b/i.test(`${x.headline} ${x.subline}`)));
ok("no caption repeats another's", checkSet([], config.screens).length === 0);

// frame escapes captions
const phone = { width: 440, height: 956, top: 62, bottom: 34 };
const svg = readFileSync(new URL("./appstore/brand/pb_white_on-black.svg", import.meta.url), "utf8");
const html = frameHtml({ headline: "<b>x</b>", subline: 'a"b', shotDataUrl: "data:,", markSvg: svg, width: 1320, height: 2868, layout: config.layout, phone });
ok("caption escaped", !html.includes("<b>x</b>") && html.includes("&lt;b&gt;"));
ok("frame uses the brand-lock file's own art (only its margin trimmed)", html.includes('<div class="mark"><svg') && html.includes(svg.match(/d="M272\.18[^"]{0,40}/)[0]) && html.includes(`viewBox="${config.layout.markViewBox}"`));
ok("brand colours only", [...html.matchAll(/#[0-9A-Fa-f]{6}\b/g)].every(([c]) => ["#B82420", "#F5F1E8", "#2A2820", "#000000", "#4a4638", "#1a1913", "#3d3a2e", "#0b0b09"].includes(c)) && BRAND.red === "#B82420");
const dbx = deviceBox(config.layout, 1320, 2868, phone);
ok("the device keeps the phone's proportions and fits the canvas", Math.abs(dbx.screenW / dbx.screenH - 440 / 956) < 0.002 && config.layout.deviceTop + dbx.outerH + config.layout.deviceBottom === 2868 && dbx.outerW < 1320);
ok("brand mark is the locked file", readFileSync(new URL("./appstore/brand/pb_white_on-black.svg", import.meta.url), "utf8").includes("<svg"));

// Apple's form: exact canvas, RGB with no alpha, no transparency
const W = 1320, H = 2868;
const rgba = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
const rgb = await flatten(rgba);
ok("an RGBA PNG is refused (alpha channel)", throws(() => validateShot(rgba)));
ok("flattened: RGB, 1320 × 2868, accepted", !throws(() => validateShot(rgb)) && rgb[25] === 2);
ok("flattened: 72 dpi", (await sharp(rgb).metadata()).density === 72);
const small = await sharp({ create: { width: 1290, height: 2796, channels: 3, background: "#000" } }).png().toBuffer();
ok("wrong size for the canvas refused", throws(() => validateShot(small)));
ok("not a PNG refused", throws(() => validateShot(Buffer.from("GIF89a" + "x".repeat(40)))));
const trns = Buffer.concat([rgb.subarray(0, 33), Buffer.from([0, 0, 0, 6]), Buffer.from("tRNS"), Buffer.alloc(6), Buffer.alloc(4), rgb.subarray(33)]);
ok("a tRNS (transparency) chunk refused", throws(() => validateShot(trns)));
ok("cut-short PNG refused", throws(() => validateShot(rgb.subarray(0, 100))));
ok("APP_IPHONE_67 takes 1320 × 2868 (the 6.9\" slot)", DISPLAY_SIZES.APP_IPHONE_67.some(([w, h]) => w === 1320 && h === 2868) && config.canvas.displayType === "APP_IPHONE_67");
ok("1–10 per set; config within it", MAX_SHOTS === 10 && config.screens.length >= 1 && config.screens.length <= MAX_SHOTS);

// manifest guard: every check before App Store Connect is touched
const COMMIT = "285b710fecbc6c89c18933290202a2d78f3795f4";
const d = mkdtempSync(join(tmpdir(), "as-"));
const man = (over = {}) => writeFileSync(join(d, "manifest.json"), JSON.stringify({ source: "native", displayType: "APP_IPHONE_67", locale: "en-US",
  bundle: { commit: COMMIT, matchesBuild: true }, qa: { passed: true, problems: [] }, screens: [{ file: "a.png", sha256: sha256(rgb), width: W, height: H }], ...over }));
writeFileSync(join(d, "a.png"), rgb); man();
ok("manifest matches", !throws(() => checkManifest(d)));
man({ source: "web" }); ok("a web capture is refused for upload", throws(() => checkManifest(d)));
man({ qa: { passed: false, problems: ["x"] } }); ok("a set that failed visual QA is refused", throws(() => checkManifest(d)));
man({ qa: undefined }); ok("a set with no visual QA is refused", throws(() => checkManifest(d)));
man({ bundle: { commit: "1".repeat(40), matchesBuild: true } }); ok("a set of another build than screens.json's is refused", throws(() => checkManifest(d)));
man({ source: undefined }); ok("an unstated source is refused", throws(() => checkManifest(d)));
man({ bundle: { commit: COMMIT, matchesBuild: false } }); ok("a bundle not of the build's commit is refused", throws(() => checkManifest(d)));
man({ displayType: "APP_IPHONE_69" }); ok("an unknown display type is refused", throws(() => checkManifest(d)));
man({ screens: [] }); ok("an empty set is refused", throws(() => checkManifest(d)));
man({ screens: Array.from({ length: 11 }, (_, i) => ({ file: `a${i}.png`, sha256: "x", width: W, height: H })) }); ok("11 screenshots refused", throws(() => checkManifest(d)));
writeFileSync(join(d, "a.png"), rgba); man({ screens: [{ file: "a.png", sha256: sha256(rgba), width: W, height: H }] });
ok("an alpha PNG in the set is refused before upload", throws(() => checkManifest(d)));
writeFileSync(join(d, "a.png"), rgb); man({ screens: [{ file: "a.png", sha256: sha256(Buffer.from("one")), width: W, height: H }] });
ok("changed file refused", throws(() => checkManifest(d)));
const up = readFileSync(new URL("./appstore/upload.mjs", import.meta.url), "utf8");
ok("upload checks everything before the token, the first call or any DELETE", up.indexOf("const m = checkManifest(dir);") < up.indexOf("ascToken({ keyId: process.env") && up.indexOf("checkManifest(dir);") < up.indexOf('call("DELETE"'));

// the bundle: the real app export of the build's commit, never the smoke build
const bd = mkdtempSync(join(tmpdir(), "asb-"));
mkdirSync(join(bd, "_next", "static", "chunks"), { recursive: true });
writeFileSync(join(bd, "index.html"), '<html lang="en" data-build="app">');
writeFileSync(join(bd, "_next", "static", "chunks", "a.js"), `x="https://abcdefghij.supabase.co";c="${COMMIT}"`);
ok("the real export of the commit is accepted", checkBundle(bd, COMMIT).matchesBuild === true && checkBundle(bd, COMMIT).backend === "abcdefghij.supabase.co");
ok("another commit is refused", throws(() => checkBundle(bd, "0".repeat(40))));
ok("a short commit is refused", throws(() => checkBundle(bd, COMMIT.slice(0, 8))));
writeFileSync(join(bd, "gt3-smoke-build.json"), "{}");
ok("the smoke build is refused", throws(() => checkBundle(bd, COMMIT)));
const web = mkdtempSync(join(tmpdir(), "asw-"));
writeFileSync(join(web, "index.html"), '<html lang="en">');
ok("a web build (no data-build=app) is refused", throws(() => checkBundle(web, COMMIT)));

// read-only: production is never written to
ok("reads pass", readOnly("GET", "https://x.supabase.co/rest/v1/menu") && readOnly("OPTIONS", "https://app.gt3pb.com/api/x"));
ok("writes refused", !readOnly("POST", "https://x.supabase.co/rest/v1/rpc/track_guest") && !readOnly("POST", "https://app.gt3pb.com/api/errors/report") && !readOnly("PATCH", "https://x.supabase.co/rest/v1/orders") && !readOnly("DELETE", "https://x.supabase.co/rest/v1/orders"));

// native is the default; web stays as a fallback
ok("native by default", parseArgs([]).source === "native" && parseArgs(["dir"]).outDir === "dir");
ok("--source web kept", parseArgs(["--source", "web"]).source === "web");
ok("an unknown source refused", throws(() => parseArgs(["--source", "android"])));
ok("status bar follows the app's style", statusBarSvg({ width: 440, top: 62, style: "LIGHT" }).includes('fill="#000"') && statusBarSvg({ width: 440, top: 62, style: "DARK" }).includes('fill="#fff"'));

// the screens are the app's: each route a page the export has (scripts/build.app.mjs leaves none of them out)
const LEAVE = readFileSync(new URL("./build.app.mjs", import.meta.url), "utf8");
ok("no screen is a web-only page", config.screens.every((x) => !LEAVE.includes(`"app${x.route}"`)));
const wf = readFileSync(new URL("../.github/workflows/appstore-screens.yml", import.meta.url), "utf8");
ok("the workflow builds the app from the named commit and captures it natively", /--source native/.test(wf) && /GT3_BUILD_COMMIT/.test(wf) && /build:app -- --web-config https:\/\/app\.gt3pb\.com/.test(wf) && /gt3-smoke-build\.json/.test(wf));

// customer details are made up
ok("fictional: example.com and .test emails pass", fictional("jordan@example.com · a@b.test · x@mail.example.com").length === 0);
ok("fictional: a real-looking email fails", fictional("jordan@gmail.com").length === 1);
ok("fictional: 555-01xx phones pass", fictional("(704) 555-0147 · 555-555-0199 · +1 212 555 0100").length === 0);
ok("fictional: a real-looking phone fails", fictional("(704) 555-1234 · 704-867-5309").length === 2);
ok("fictional: the events example is made up", config.screens[3].fill.every((f) => !/@/.test(f.value) || /@example\.com$/.test(f.value)) && !config.screens[3].fill.some((f) => /\d{3}.?\d{4}/.test(f.value) && !/555.?01\d\d/.test(f.value)));
ok("the set is of build 205 at 285b710f", config.build.number === 205 && config.build.commit === "285b710fecbc6c89c18933290202a2d78f3795f4");
ok("each screen is reached from the launch screen", config.screens.every((x) => x.route === "/menu" ? !x.reach?.length : x.reach?.length > 0));
ok("live data is noted for every screen", config.screens.every((x) => typeof x.liveData === "string" && x.liveData.length > 10));

// visual QA
ok("redundancy: a shared run of three words", redundancy("Bring GT3 to your event.", "BRING GT3PB TO YOUR EVENT · Book the bar.").includes("to your event"));
ok("redundancy: the whole headline", redundancy("Book the bar.", "Book the bar · Offsites").length > 0);
ok("redundancy: different words pass", redundancy("Know exactly what you're drinking.", "IN THE BOTTLE · Organic maple syrup · NEVER · Refined sugar").length === 0);
ok("redundancy: punctuation and case do not hide a repeat", redundancy("Stock up — for THE week!", "stock up for the week").length > 0);
const flatPng = await sharp({ create: { width: 300, height: 600, channels: 3, background: "#15140f" } }).png().toBuffer();
const busyPng = await sharp(Buffer.from(Array.from({ length: 300 * 600 * 3 }, (_, i) => ((i * 7919) % 251))), { raw: { width: 300, height: 600, channels: 3 } }).png().toBuffer();
ok("empty: a blank screen is all empty", (await emptyRatio(flatPng)) === 1);
ok("empty: a busy screen is not", (await emptyRatio(busyPng)) === 0);
ok("empty: only the region asked", (await emptyRatio(flatPng, { top: 0, bottom: 300 })) === 1);
const q = config.qa;
const m0 = { width: 1320, height: 2868, h1: { x: 90, y: 326, w: 1140, h: 233, size: 112, lines: 2, overflow: false }, sub: { x: 90, y: 640, w: 1140, h: 144, size: 58, lines: 2, overflow: false }, device: { x: 199, y: 840, w: 922, h: 1968 }, mark: { x: 510, y: 96, w: 300, h: 174 }, screen: { x: 215, y: 856, w: 890, h: 1934 },
  subInk: { r: 245, g: 241, b: 232, alpha: 0.94, weight: 600 } };
ok("frame: the layout passes", checkFrame(m0, q).length === 0);
ok("frame: a headline too small at thumbnail size fails", checkFrame({ ...m0, h1: { ...m0.h1, size: 80 } }, q).some((e) => /thumbnail/.test(e)));
ok("frame: a supporting line too small fails", checkFrame({ ...m0, sub: { ...m0.sub, size: 52 } }, q).some((e) => /thumbnail/.test(e)));
ok("frame: supporting text at 230px is at least 10px", q.minThumbSublinePx >= 10 && config.layout.sublineSize * 230 / 1320 >= q.minThumbSublinePx);
ok("frame: a faint supporting line fails (contrast)", checkFrame({ ...m0, subInk: { ...m0.subInk, alpha: 0.6 } }, q).some((e) => /contrast/.test(e)));
ok("frame: a light supporting line fails (weight)", checkFrame({ ...m0, subInk: { ...m0.subInk, weight: 400 } }, q).some((e) => /weight/.test(e)));
ok("frame: a screen out of the iPhone's proportions fails", checkFrame({ ...m0, screen: { ...m0.screen, w: 950 } }, q).some((e) => /proportions/.test(e)));
ok("frame: an off-centre caption fails", checkFrame({ ...m0, sub: { ...m0.sub, x: 60 } }, q).some((e) => /off-centre/.test(e)));
ok("frame: three lines fail", checkFrame({ ...m0, h1: { ...m0.h1, lines: 3 } }, q).length > 0);
ok("frame: a caption running into the device fails", checkFrame({ ...m0, sub: { ...m0.sub, y: 760 } }, q).some((e) => /above the device/.test(e)));
ok("frame: an off-centre device fails", checkFrame({ ...m0, device: { ...m0.device, x: 150 } }, q).some((e) => /off-centre/.test(e)));
ok("frame: overflow fails", checkFrame({ ...m0, sub: { ...m0.sub, overflow: true } }, q).length > 0);
ok("set: the same layout passes", checkSet([m0, m0], [{ headline: "A b c.", subline: "d" }, { headline: "E f g.", subline: "h" }]).length === 0);
ok("set: a device that moves fails", checkSet([m0, { ...m0, device: { ...m0.device, y: 900 } }], [{ headline: "A b c.", subline: "d" }, { headline: "E f g.", subline: "h" }]).length > 0);
ok("set: a headline at another height fails", checkSet([m0, { ...m0, h1: { ...m0.h1, y: 300 } }], [{ headline: "A b c.", subline: "d" }, { headline: "E f g.", subline: "h" }]).length > 0);
ok("set: a screen of another size fails", checkSet([m0, { ...m0, screen: { ...m0.screen, w: 880 } }], [{ headline: "A b c.", subline: "d" }, { headline: "E f g.", subline: "h" }]).some((e) => /screen differs/.test(e)));
ok("set: caption margins that differ fail", checkSet([m0, { ...m0, sub: { ...m0.sub, x: 80, w: 1160 } }], [{ headline: "A b c.", subline: "d" }, { headline: "E f g.", subline: "h" }]).some((e) => /margins/.test(e)));
ok("set: the same headline twice fails", checkSet([m0, m0], [{ headline: "Same one here.", subline: "d" }, { headline: "Same one here.", subline: "h" }]).length > 0);
const sheets = await contactSheets([rgb, rgb], { thumbWidth: 230 });
const tm = await sharp(sheets.thumb).metadata(), fm = await sharp(sheets.full).metadata();
ok("contact sheets: thumbnail and full size, side by side", tm.width === 24 + 2 * (230 + 24) && fm.width === 24 + 2 * (1320 + 24));
const cap = readFileSync(new URL("./appstore/capture.mjs", import.meta.url), "utf8");
ok("capture fails the run on any QA problem and writes the contact sheets every run", /if \(problems\.length\) throw new Error/.test(cap) && cap.indexOf('"contact-thumb.png"') < cap.indexOf("if (problems.length) throw"));
ok("a form is only typed into, never sent", !/\.click\(\)[^;]*(Send|submit)/i.test(cap) && config.screens.every((x) => !x.submit));

console.log(`appstore: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
