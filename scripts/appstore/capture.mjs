// App Store screenshots, generated — never hand-made — FROM THE APP ITSELF.
//   node scripts/appstore/capture.mjs [outDir] [--source native|web] [--bundle out] [--commit <sha>]
//
// --source native (the default): the iPhone app's own copy of the screens — the real `npm run build:app` export
// (scripts/build.app.mjs), never the --smoke stand-in — served the way the app's router serves it (ExportRouter,
// mirrored in scripts/smoke.native.mjs routeFor) and opened as the phone opens it: WKWebView's user agent, Capacitor's
// own native-bridge.js with the phone's half stood in for (smoke.native phoneSide, the installed plugins' headers), so
// Capacitor.getPlatform() is "ios" and components/NativeBridge runs; the 6.9" iPhone's 440 × 956 points at 3×, with
// its safe-area insets (62 / 34). The data is production's, read-only: the backend the bundle was built with, and the
// web's /api answered as the app's capacitor://localhost origin is (next.config.ts APP_ORIGINS). Any write is refused
// before it leaves the machine.
// The bundle must carry the commit it is (NEXT_PUBLIC_BUILD_COMMIT, from GT3_BUILD_COMMIT — ios.yml sets it for
// TestFlight); --commit (or GT3_BUILD_COMMIT) names the build's commit, and a bundle that is not that commit is refused.
// manifest.json says the source, the bundle's commit and whether it matches.
//
// --source web: the old way, the production website in an iPhone-sized browser. Never for App Store Connect
// (upload.mjs refuses a set that is not native) — kept for comparison only.
//
// Then the brand frame (the brand-lock wordmark file, never redrawn) at the exact App Store canvas, flattened to
// RGB with no alpha (Apple: "Images can't include alpha channels or transparencies"), 72 dpi.
import { chromium } from "playwright";
import sharp from "sharp";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { routeFor, nativePlugins, phoneSide, pluginScripts, ANSWERS, IPHONE_UA, TYPES, API_ORIGIN, SETTLE, PHONES } from "../smoke.native.mjs";
import { validateShot } from "./upload.mjs";
import { fitInPage, redundancy, emptyRatio, measureFrame, checkFrame, checkSet, contactSheets, fictional } from "./qa.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..");
export const config = JSON.parse(readFileSync(join(here, "screens.json"), "utf8"));
export const SOURCES = ["native", "web"];

// Customer screens only. A crew, vision, present, office or account route never becomes a store image.
export const PUBLIC_ROUTES = ["/menu", "/primal", "/truck", "/shop", "/events", "/reserve", "/academy", "/book"];
export function assertPublic(route) {
  const ok = PUBLIC_ROUTES.some((p) => route === p || route.startsWith(p + "/"));
  if (!ok) throw new Error(`not a public customer screen: ${route}`);
  return true;
}

// ── THE BUNDLE ─────────────────────────────────────────────────────────────────────────────────────
// Every file under _next/static, and whether any holds `text`.
function carries(dir, text) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory() ? carries(p, text) : readFileSync(p, "utf8").includes(text)) return true;
  }
  return false;
}
function backendOf(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    const got = e.isDirectory() ? backendOf(p) : readFileSync(p, "utf8").match(/https:\/\/([a-z0-9-]+)\.supabase\.co/)?.[0];
    if (got) return got;
  }
  return null;
}
/** The real app export, the commit it carries, and that it is the build's commit. Throws on anything else. */
export function checkBundle(bundle, expectedCommit) {
  if (!existsSync(join(bundle, "index.html"))) throw new Error(`${bundle} is not an app export (no index.html) — run npm run build:app`);
  if (existsSync(join(bundle, "gt3-smoke-build.json"))) throw new Error(`${bundle} is the smoke build (stand-in backend) — never a store image`);
  const html = readFileSync(join(bundle, "index.html"), "utf8");
  if (!/data-build="app"/.test(html)) throw new Error(`${bundle}/index.html is not the app build (no data-build="app")`);
  const statics = join(bundle, "_next", "static");
  const backend = backendOf(statics);
  if (!backend || /gt3-smoke/.test(backend)) throw new Error(`${bundle} carries no real backend address`);
  if (!/^[0-9a-f]{40}$/.test(expectedCommit || "")) throw new Error(`the build's commit must be a full 40-character sha (got ${expectedCommit || "nothing"})`);
  if (!carries(statics, expectedCommit)) throw new Error(`${bundle} does not carry commit ${expectedCommit} (NEXT_PUBLIC_BUILD_COMMIT) — it is not that build; build it with GT3_BUILD_COMMIT=${expectedCommit}`);
  return { commit: expectedCommit, matchesBuild: true, backend: new URL(backend).host, builtAt: statSync(join(bundle, "index.html")).mtime.toISOString() };
}

// What may leave the machine while the app is open: reads. A write to production is refused here.
export function readOnly(method, url) {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;
  // PostgREST's read-only functions are called with POST: only those screens.json names (readRpcs) may go — none today;
  // the app's own visit counter (rpc/track_guest) is a write, and is refused.
  const u = new URL(url);
  return method === "POST" && /\.supabase\.co$/.test(u.host) && u.pathname.startsWith("/rest/v1/rpc/")
    && READ_RPCS.has(u.pathname.slice("/rest/v1/rpc/".length));
}
export const READ_RPCS = new Set(config.readRpcs || []);

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// The iPhone's own status bar over the app's top inset, as a screenshot taken on the phone shows it: 9:41, full
// signal and battery, in the style the app asked the phone for (SystemBars "DARK" = light text, "LIGHT" = dark text).
export function statusBarSvg({ width, top, style }) {
  const ink = style === "LIGHT" ? "#000" : "#fff";
  const y = Math.round(top * 0.58);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${top}" viewBox="0 0 ${width} ${top}">`
    + `<text x="${Math.round(width * 0.16)}" y="${y + 6}" text-anchor="middle" font-family="-apple-system,'SF Pro Text','Helvetica Neue',Arial,sans-serif" font-weight="600" font-size="17" fill="${ink}">9:41</text>`
    + `<g fill="${ink}" transform="translate(${width - 104} ${y - 6})">`
    + `<rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="6" width="3" height="6" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/>`
    + `<path d="M31 3.2a11 11 0 0 1 15 0l-1.6 1.7a8.7 8.7 0 0 0-11.8 0zM34.2 6.6a6.4 6.4 0 0 1 8.6 0l-1.6 1.7a4 4 0 0 0-5.4 0zM38.5 12l2.4-2.5-.1-.1a1.6 1.6 0 0 0-4.6 0z"/>`
    + `<rect x="55" y="0.5" width="25" height="12" rx="3.5" fill="none" stroke="${ink}" stroke-opacity=".4"/><rect x="57" y="2.5" width="21" height="8" rx="2"/><path d="M81.5 4.5v4a2 2 0 0 0 0-4z" fill-opacity=".45"/>`
    + `</g></svg>`;
}

// The canvas, from screens.json "layout": the brand-lock mark (inline, so its own tagline is drawn with the page's
// fonts; only its empty margin is trimmed by the viewBox, the art is untouched), the headline in Cream, a GT3 Red rule,
// the supporting line, then the whole phone — Charcoal titanium, the Dynamic Island, the status bar and the home
// indicator — at the same place on every screen. Brand colours only: Red #B82420, Cream #F5F1E8, Charcoal #2A2820, Black.
export const BRAND = { red: "#B82420", cream: "#F5F1E8", charcoal: "#2A2820", black: "#000000" };
export function deviceBox(layout, width, height, phone) {
  const screenH = height - layout.deviceTop - layout.deviceBottom - 2 * layout.bezel;
  const screenW = Math.round((screenH * phone.width) / phone.height);
  return { screenW, screenH, outerW: screenW + 2 * layout.bezel, outerH: screenH + 2 * layout.bezel, k: screenW / phone.width };
}
export function frameHtml({ headline, subline, shotDataUrl, markSvg, width, height, barSvg = "", layout, phone, homeInk = "#fff" }) {
  const d = deviceBox(layout, width, height, phone);
  const r = Math.round(55 * d.k);   // the 6.9" iPhone's corner, in points × scale
  const mark = String(markSvg).replace(/viewBox="[^"]*"/, `viewBox="${layout.markViewBox}"`).replace(/<title>[\s\S]*?<\/title>/, "").replace(/<rect width="1208.06" height="1080"\/>/, "");
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;600;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0}
html,body{width:${width}px;height:${height}px;overflow:hidden}
body{background:${BRAND.black};font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;color:${BRAND.cream};position:relative}
.glow{position:absolute;left:50%;top:${layout.deviceTop + Math.round(d.outerH * 0.42)}px;width:${Math.round(width * 1.25)}px;height:${Math.round(d.outerH * 1.05)}px;transform:translate(-50%,-50%);background:radial-gradient(closest-side,rgba(184,36,32,.42),rgba(184,36,32,.16) 50%,rgba(245,241,232,.03) 72%,transparent 82%)}
.halo{position:absolute;left:50%;top:${layout.deviceTop - 40}px;width:${d.outerW + 160}px;height:${d.outerH + 80}px;transform:translateX(-50%);border-radius:${r + layout.bezel + 80}px;background:radial-gradient(ellipse at 50% 30%,rgba(245,241,232,.10),rgba(245,241,232,.03) 45%,transparent 70%)}
.floor{position:absolute;left:0;right:0;bottom:0;height:${Math.round(height * 0.18)}px;background:linear-gradient(transparent,rgba(42,40,32,.55))}
.mark{position:absolute;left:50%;top:${layout.markTop}px;width:${layout.markWidth}px;transform:translateX(-50%);display:block}
.mark svg{display:block;width:100%;height:auto}
.mark text{font-family:Montserrat,"Helvetica Neue",Arial,sans-serif!important;font-weight:500!important}
.caption{position:absolute;left:${layout.sideMargin}px;right:${layout.sideMargin}px;top:${layout.captionTop}px;text-align:center}
h1{font-weight:800;font-size:${layout.headlineSize}px;line-height:1.04;letter-spacing:-0.02em;text-wrap:balance}
.rule{width:96px;height:8px;background:${BRAND.red};border-radius:4px;margin:${layout.ruleGap}px auto}
p.sub{font-weight:600;font-size:${layout.sublineSize}px;line-height:1.24;color:${BRAND.cream};opacity:${layout.sublineOpacity};text-wrap:balance}
.device{position:absolute;left:50%;top:${layout.deviceTop}px;width:${d.outerW}px;height:${d.outerH}px;transform:translateX(-50%);border-radius:${r + layout.bezel}px;padding:${layout.bezel}px;
  background:linear-gradient(145deg,#4a4638,${BRAND.charcoal} 30%,#1a1913 70%,#3d3a2e);box-shadow:0 0 0 2px #0b0b09,0 0 0 3px rgba(245,241,232,.16),0 0 46px rgba(184,36,32,.38),0 0 160px rgba(184,36,32,.22),0 50px 120px rgba(0,0,0,.85)}
.device::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:2px;background:linear-gradient(160deg,rgba(245,241,232,.55),rgba(245,241,232,.08) 28%,transparent 55%,rgba(184,36,32,.35));-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.screen{position:relative;width:${d.screenW}px;height:${d.screenH}px;border-radius:${r}px;overflow:hidden;background:#000}
.screen img{display:block;width:100%;height:100%}
.bar{position:absolute;left:0;top:0;width:100%}
.bar svg{display:block;width:100%;height:auto}
.island{position:absolute;left:50%;top:${Math.round(11 * d.k)}px;width:${Math.round(126 * d.k)}px;height:${Math.round(37 * d.k)}px;transform:translateX(-50%);background:#000;border-radius:999px}
.home{position:absolute;left:50%;bottom:${Math.round(8 * d.k)}px;width:${Math.round(139 * d.k)}px;height:${Math.round(5 * d.k)}px;transform:translateX(-50%);background:${homeInk};border-radius:999px;opacity:.9}
</style></head><body>
<div class="glow"></div><div class="halo"></div><div class="floor"></div>
<div class="mark">${mark}</div>
<div class="caption"><h1>${esc(headline)}</h1><div class="rule"></div><p class="sub">${esc(subline)}</p></div>
<div class="device"><div class="screen"><img src="${shotDataUrl}" alt=""><div class="bar">${barSvg}</div><div class="island"></div><div class="home"></div></div></div>
</body></html>`;
}

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

// Apple's form: RGB, no alpha channel, 72 dpi, the exact canvas.
export async function flatten(png) {
  return sharp(png).flatten({ background: "#000000" }).removeAlpha().toColourspace("srgb").withMetadata({ density: 72 }).png({ compressionLevel: 9 }).toBuffer();
}

// The export, served as the app's router serves it (smoke.native routeFor), on localhost — a secure context, as
// capacitor://localhost is.
function serve(bundle) {
  const exists = (p) => { try { return statSync(join(bundle, p)).isFile(); } catch { return false; } };
  const server = http.createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = routeFor(path, exists);
    if (file.includes("..") || !exists(file)) { res.writeHead(404, { "content-type": "text/plain" }); res.end("not in the export"); return; }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(readFileSync(join(bundle, file)));
  });
  return new Promise((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", () => ok({ server, base: `http://localhost:${server.address().port}` })); });
}

const tapExact = (page, label) => page.getByRole("button", { name: new RegExp("^" + label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first();

async function nativeShot(browser, s, { base, phone, headers, bridgeJs, refused }) {
  const ctx = await browser.newContext({
    viewport: { width: phone.width, height: phone.height }, deviceScaleFactor: config.device.scale, isMobile: true, hasTouch: true,
    userAgent: IPHONE_UA, serviceWorkers: "block",
  });
  await ctx.addInitScript(phoneSide, { headers, answers: ANSWERS });
  await ctx.addInitScript({ content: bridgeJs });
  await ctx.addInitScript(pluginScripts, headers);
  await ctx.addInitScript(() => { try { localStorage.setItem("gt3-guide-seen", "1"); } catch {} });
  // The web's API, as it answers the app: the app's origin is allowed (next.config.ts APP_ORIGINS), this page's
  // localhost is not, so the answer is fetched here and handed over with the app's CORS. Reads only.
  await ctx.route((url) => url.origin === API_ORIGIN, async (route) => {
    const req = route.request();
    if (!readOnly(req.method(), req.url())) { refused.push(`${req.method()} ${req.url().split("?")[0]}`); return route.abort("blockedbyclient"); }
    const cors = { "access-control-allow-origin": req.headers().origin || "*", "access-control-allow-headers": "content-type, authorization", "access-control-allow-methods": "GET, POST, OPTIONS", vary: "Origin" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const r = await route.fetch({ headers: { ...req.headers(), origin: "capacitor://localhost" } });
    return route.fulfill({ response: r, headers: { ...r.headers(), ...cors } });
  });
  // Everything else leaving the phone: reads pass, writes are refused.
  await ctx.route((url) => url.origin !== new URL(base).origin && url.origin !== API_ORIGIN && /^https?:$/.test(url.protocol), (route) => {
    const req = route.request();
    if (readOnly(req.method(), req.url())) return route.continue();
    refused.push(`${req.method()} ${req.url().split("?")[0]}`);
    return route.abort("blockedbyclient");
  });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: phone.top, topMax: phone.top, bottom: phone.bottom, bottomMax: phone.bottom, left: 0, leftMax: 0, right: 0, rightMax: 0 } });
  // Reached as a signed-out customer reaches it: the app's launch (/ → the menu), then the taps screens.json names.
  await page.goto(base + "/", { waitUntil: "load" });
  await page.waitForFunction(() => window.__native?.calls.some((c) => c.plugin === "SplashScreen" && c.method === "hide"), null, { timeout: 20000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(1500);
  await page.evaluate(SETTLE);
  await page.waitForURL((u) => u.pathname === "/menu", { timeout: 20000 });
  for (const step of s.reach ?? []) {
    await page.getByRole(step.role, { name: new RegExp(step.name, "i") }).first().click();
    await page.waitForTimeout(1500); await page.waitForLoadState("networkidle").catch(() => {}); await page.evaluate(SETTLE);
  }
  const reached = await page.evaluate(() => ({ path: location.pathname, signedIn: Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)) }));
  if (reached.path !== s.route) throw new Error(`${s.name}: from the launch screen, ${JSON.stringify(s.reach ?? [])} reaches ${reached.path}, not ${s.route}`);
  if (reached.signedIn) throw new Error(`${s.name}: a session is present — the set is of a signed-out customer`);
  if (s.tapButton) { await tapExact(page, s.tapButton).click(); await page.waitForSelector('[role="dialog"]', { timeout: 20000 }); await page.waitForTimeout(1500); await page.evaluate(SETTLE); }
  // Example entries typed into a form (screens.json "fill") — typed only, never sent.
  for (const f of s.fill ?? []) await (f.selector ? page.locator(f.selector) : page.getByPlaceholder(f.placeholder, { exact: true })).first().fill(f.value);
  if (s.fill?.length) { await page.evaluate(() => document.activeElement?.blur()); await page.waitForTimeout(400); }
  // Positioned: scrolled to the screen's strongest part, then nudged until nothing is cut by a bar or an edge.
  const fit = await page.evaluate(fitInPage, { scrollTo: s.scroll ?? null, offset: s.scroll?.offset ?? 24, insetTop: phone.top, insetBottom: phone.bottom });
  if (fit.error) throw new Error(`${s.name}: ${fit.error}`);
  if (process.env.APPSTORE_DEBUG) console.log((await page.evaluate(() => window.__fitLog || [])).sort((a, b) => parseInt(a) - parseInt(b)).join("\n"));
  await page.waitForTimeout(700);   // NativeBridge looks again at the ground under the status bar 400ms after a screen settles
  await page.evaluate(SETTLE);
  const seen = await page.evaluate(() => ({
    path: location.pathname,
    native: document.documentElement.dataset.native ?? null,
    platform: window.Capacitor?.getPlatform?.() ?? null,
    isNative: window.Capacitor?.isNativePlatform?.() ?? false,
    build: document.documentElement.dataset.build ?? null,
    style: window.__native.calls.filter((c) => c.plugin === "SystemBars" && c.method === "setStyle").at(-1)?.options.style ?? null,
    inset: (() => { const p = document.createElement("div"); p.style.cssText = "position:fixed;padding-top:env(safe-area-inset-top);visibility:hidden"; document.body.appendChild(p); const v = parseFloat(getComputedStyle(p).paddingTop); p.remove(); return v; })(),
  }));
  assertPublic(seen.path);
  if (seen.platform !== "ios" || !seen.isNative || seen.native !== "ios" || seen.build !== "app") throw new Error(`${s.name}: the page does not see the iPhone app (${JSON.stringify(seen)})`);
  if (seen.inset !== phone.top) throw new Error(`${s.name}: the safe-area inset read ${seen.inset}, the phone has ${phone.top}`);
  const raw = await page.screenshot();
  await ctx.close();
  return { raw, seen, fit };
}

async function webShot(browser, s) {
  const { device, origin } = config;
  const ctx = await browser.newContext({
    viewport: { width: device.width, height: device.height }, deviceScaleFactor: device.scale, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });
  await ctx.addInitScript(() => { try { localStorage.setItem("gt3-guide-seen", "1"); sessionStorage.setItem("gt3-splash-shown", "1"); } catch {} });
  await ctx.route(() => true, (route) => (readOnly(route.request().method(), route.request().url()) ? route.continue() : route.abort("blockedbyclient")));
  const page = await ctx.newPage();
  await page.goto(origin + s.route, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  if (s.tapButton) { await tapExact(page, s.tapButton).click(); await page.waitForTimeout(2000); }
  assertPublic(new URL(page.url()).pathname);
  const raw = await page.screenshot();
  await ctx.close();
  return { raw, seen: { path: new URL(page.url()).pathname } };
}

export function parseArgs(argv) {
  const opt = { outDir: ".appstore", source: "native", bundle: "out", commit: process.env.GT3_BUILD_COMMIT || null };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--source") opt.source = argv[++i];
    else if (a === "--bundle") opt.bundle = argv[++i];
    else if (a === "--commit") opt.commit = argv[++i];
    else rest.push(a);
  }
  if (rest[0]) opt.outDir = rest[0];
  if (!SOURCES.includes(opt.source)) throw new Error(`--source is native or web (got ${opt.source})`);
  return opt;
}

export async function capture({ outDir = ".appstore", source = "native", bundle = "out", commit = null } = {}) {
  mkdirSync(outDir, { recursive: true });
  const { device, canvas, screens } = config;
  const phone = PHONES.find((p) => p.width === device.width && p.height === device.height);
  if (!phone) throw new Error(`no phone in scripts/smoke.native.mjs PHONES is ${device.width} × ${device.height}`);
  let bundleInfo = null, srv = null, native = null;
  if (source === "native") {
    bundle = resolve(bundle);
    commit = commit || execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
    bundleInfo = checkBundle(bundle, commit);
    // The set is of the build in review: screens.json names it, and a bundle of another commit is refused.
    if (config.build?.commit && commit !== config.build.commit) throw new Error(`the bundle is ${commit}, but screens.json says the set is of build ${config.build.number} at ${config.build.commit}`);
    bundleInfo.build = config.build ?? null;
    const plugins = nativePlugins(ROOT);
    native = {
      headers: plugins.map(({ name, own, methods }) => ({ name, own, methods })),
      bridgeJs: readFileSync(join(ROOT, "node_modules", "@capacitor", "ios", "Capacitor", "Capacitor", "assets", "native-bridge.js"), "utf8"),
      phone, refused: [],
    };
    srv = await serve(bundle);
    native.base = srv.base;
    console.log(`native: ${bundle} — commit ${commit.slice(0, 8)}, backend ${bundleInfo.backend}, served at ${srv.base}`);
  }
  const markSvg = readFileSync(join(here, "brand", "pb_white_on-black.svg"), "utf8");
  const { layout, qa } = config;
  const browser = await chromium.launch(existsSync(process.env.PW_CHROME || "/opt/pw-browsers/chromium/chrome-linux/chrome") ? { executablePath: process.env.PW_CHROME || "/opt/pw-browsers/chromium/chrome-linux/chrome" } : {});
  const manifest = [], frames = [], pngs = [], problems = [];
  try {
    for (const s of screens) {
      assertPublic(s.route);
      const { raw, seen, fit } = source === "native" ? await nativeShot(browser, s, native) : await webShot(browser, s);
      const errs = [];
      let empty = null;
      if (fit) {
        // What a person sees on the phone may not be what the caption says, nor be cut, nor be mostly empty.
        for (const line of [s.headline, s.subline]) { const hit = redundancy(line, fit.text); if (hit.length) errs.push(`caption repeats the screen: "${hit.join('", "')}"`); }
        errs.push(...fictional(fit.text));
        if (fit.cut.length) errs.push(`cut at the edge: ${fit.cut.map((c) => `${c.el} "${c.text}" ${c.top}–${c.bottom} across ${c.line}`).join("; ")}`);
        empty = await emptyRatio(raw, { top: fit.top * device.scale, bottom: fit.bottom * device.scale });
        if (empty > (s.maxEmpty ?? qa.maxEmpty)) errs.push(`${Math.round(empty * 100)}% of the visible screen is empty (max ${Math.round((s.maxEmpty ?? qa.maxEmpty) * 100)}%)`);
      }
      const bottomBand = await sharp(raw).extract({ left: 0, top: (device.height - phone.bottom) * device.scale, width: device.width * device.scale, height: phone.bottom * device.scale }).greyscale().stats();
      const homeInk = bottomBand.channels[0].mean > 128 ? "#000" : "#fff";
      const barSvg = source === "native" ? statusBarSvg({ width: phone.width, top: phone.top, style: seen.style }) : "";
      const fctx = await browser.newContext({ viewport: { width: canvas.width, height: canvas.height }, deviceScaleFactor: 1 });
      const fp = await fctx.newPage();
      await fp.setContent(frameHtml({ ...s, shotDataUrl: "data:image/png;base64," + raw.toString("base64"), markSvg, barSvg, homeInk, layout, phone, width: canvas.width, height: canvas.height }), { waitUntil: "networkidle" });
      await fp.evaluate(() => document.fonts.ready);
      const m = await fp.evaluate(measureFrame);
      errs.push(...checkFrame(m, qa));
      const png = await flatten(await fp.screenshot({ clip: { x: 0, y: 0, width: canvas.width, height: canvas.height } }));
      await fctx.close();
      validateShot(png, canvas);
      const file = `${s.name}.png`;
      writeFileSync(join(outDir, file), png);
      writeFileSync(join(outDir, `${s.name}.raw.png`), raw);
      frames.push(m); pngs.push(png);
      for (const e of errs) problems.push(`${s.name}: ${e}`);
      manifest.push({ file, route: s.route, bytes: png.length, sha256: sha256(png), width: canvas.width, height: canvas.height,
        ...(source === "native" ? { platform: seen.platform, statusBarStyle: seen.style, scrollTop: fit.scrollTop, emptyRatio: Number(empty.toFixed(3)), reachedBy: s.reach ?? [], signedOut: true, liveData: s.liveData ?? null } : {}),
        qa: errs.length ? errs : "pass" });
      console.log(`${errs.length ? "✗" : "✓"} ${file}  ${png.length} B  ${s.route}${seen.platform ? `  (${seen.platform}, status bar ${seen.style}, scrolled ${fit.scrollTop} in ${fit.scroller}, target at ${fit.targetTop}, top line ${Math.round(fit.top)}, empty ${Math.round(empty * 100)}%)` : ""}`);
      for (const e of errs) console.log(`    ${e}`);
      if (fit?.atTarget && process.env.APPSTORE_DEBUG) console.log(`    at the target: ${JSON.stringify(fit.atTarget)}`);
    }
  } finally { await browser.close(); srv?.server.close(); }
  for (const e of checkSet(frames, screens)) problems.push(`set: ${e}`);
  // For a person, every run: the set at App Store thumbnail size, and at full size.
  const sheets = await contactSheets(pngs, { thumbWidth: qa.thumbWidth });
  writeFileSync(join(outDir, "contact-thumb.png"), sheets.thumb);
  writeFileSync(join(outDir, "contact-full.png"), sheets.full);
  if (native?.refused.length) console.log(`refused (writes never sent): ${[...new Set(native.refused)].join(", ")}`);
  const out = {
    source, displayType: canvas.displayType, locale: config.locale,
    device: { width: device.width, height: device.height, scale: device.scale, insets: { top: phone.top, bottom: phone.bottom }, userAgent: source === "native" ? IPHONE_UA : "Safari (web)" },
    ...(source === "native" ? { bundle: bundleInfo } : { origin: config.origin }),
    capturedAt: new Date().toISOString(),
    qa: { passed: problems.length === 0, problems },
    screens: manifest,
  };
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(out, null, 2) + "\n");
  if (problems.length) throw new Error(`visual QA failed (the set and its contact sheets are written for review; upload.mjs refuses it):\n  ${problems.join("\n  ")}`);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  (async () => capture(parseArgs(process.argv.slice(2))))().catch((e) => { console.error(e.message); process.exit(1); });
}
