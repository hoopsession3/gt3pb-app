// UI SMOKE — boots the production build and drives every customer route through a real
// browser, asserting each one: HTTP 200-class, the Design System v1 kit is present
// (masthead + closing-beat signature), no console errors, and no React hydration mismatch.
// This is the page-level safety net for the kit waves: a route that renders blank, throws on
// mount, or loses its kit chrome fails here before it ships. Runs against the guest/demo
// rendering (no Supabase secrets in this env by design) — exactly the shell+CSS contract we
// want to guard. Chromium is preinstalled (PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers).
import { spawn } from "node:child_process";
import { gzipSync } from "node:zlib";
import { setTimeout as sleep } from "node:timers/promises";
import { createRequire } from "node:module";
// Playwright may be installed globally (this sandbox) or locally (CI) — resolve either way.
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); }
catch { ({ chromium } = await import("playwright")); }
// Chromium binary: preinstalled in this sandbox; fall back to Playwright's own resolution in CI.
const CHROME = process.env.PW_CHROME || "/opt/pw-browsers/chromium/chrome-linux/chrome";
// DESIGN at phone width (2026-10-02): the same measurement the Plan fixture uses, run on every
// route in a 390px context — box depth, smallest tap target, smallest text — against per-route
// ceilings that live in ONE place, scripts/design.ratchet.mjs, beside the stylesheet's own.
import { MEASURE, OBSERVE } from "./design.measure.mjs";
import { PRIMARIES } from "./fixtures/primaryActions.mjs";
import { routeVerdict, weightVerdict } from "./design.ratchet.mjs";
// SEARCH AND SHARING (R42): one judge, here against this build and in verify:prod against production.
import { judgeSite } from "./search.read.mjs";
const design = [];        // { path, m } per route
const designErrors = [];  // routes the phone pass could not measure
// WEIGHT (2026-10-02): what a phone downloads to show each route, cold, from this build — script
// and stylesheet bytes as sent (gzip, the way `next start` serves them) and the request count. A
// condition in JSX does not keep a staff feature out of a guest's bundle; only a lazy import does,
// and this is the number that says whether one slipped back in. Ceilings per route live with the
// other ceilings in scripts/design.ratchet.mjs (WEIGHT).
const weight = [];        // { path, w } per route
const weightErrors = [];
/** Routes weighed and nothing else (5b below). */
const WEIGH_ONLY = ["/crew"];
// 5) WEIGHT — deterministic, from the document itself: the script chunks the HTML references (minus the noModule
//    polyfill a modern phone never requests) and its stylesheets, each fetched and gzipped here. Not the browser's
//    network log: once the page is up the router prefetches every link in the bottom nav (24 more chunks on /menu), and
//    how many of those land before `load` depends on how warm the server is. The document does not.
async function weigh(path, ssrHtml) {
  try {
    const refs = [...ssrHtml.matchAll(/<script\b([^>]*)\bsrc="(\/_next\/static\/[^"]+\.js)"([^>]*)>/g)].filter((m) => !/\bnomodule\b/i.test(m[1] + m[3])).map((m) => m[2]);
    const css = [...ssrHtml.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(\/_next\/static\/[^"]+\.css)"/g)].map((m) => m[1]);
    // A file that didn't arrive is not a light one (2026-12-16): a 404's few bytes once let a route measure kilobytes under
    // its real weight — every file must answer 200 with a body, or the route counts as unweighed and the check fails.
    const gz = async (u) => { const r = await fetch(BASE + u); const buf = Buffer.from(await r.arrayBuffer()); if (r.status !== 200 || buf.length < 64) throw new Error(`${u} answered ${r.status} with ${buf.length} bytes`); return gzipSync(buf).length; };
    const js = (await Promise.all([...new Set(refs)].map(gz))).reduce((a, b) => a + b, 0);
    const style = (await Promise.all([...new Set(css)].map(gz))).reduce((a, b) => a + b, 0);
    weight.push({ path, w: { js: Math.round(js / 1024), css: Math.round(style / 1024), chunks: new Set(refs).size } });
  } catch (e) { weightErrors.push(`${path}: ${String(e.message).slice(0, 120)}`); }
}
// axe-core, injected per page. The a11y pass is the first check in this harness that looks at what
// a screen IS rather than what it contains — every other assertion here is a string match.
const AXE_PATH = require.resolve("axe-core/axe.min.js");
// Every animation that ends is let finish first (3s at most); the ones that loop (a live dot, a
// spinner) keep running, as a person would see them. The same function as verify.prod.mjs's.
const SETTLE = async () => {
  const ending = document.getAnimations().filter((a) => Number.isFinite(a.effect?.getComputedTiming?.().endTime));
  await Promise.race([Promise.all(ending.map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 3000))]);
};
const a11y = [];
const a11yErrors = [];
const a11yScanned = new Set();
// Zero, and it started at zero the same day the check was written — the two violations the first
// run found were fixed in the same commit rather than ratcheted around. Both were the same defect:
// an aria-label on an element with NO role, which ARIA prohibits and assistive tech may therefore
// ignore. The 3MPIRE wordmark (an alt="" image plus an aria-hidden span) and a review's star rating
// were both announced as nothing at all, while looking labelled in the source.
export const A11Y_BASELINE = 0;
const fs = require("node:fs");

const PORT = 3210;
const BASE = `http://127.0.0.1:${PORT}`;

// route → the kit markers that MUST be in the rendered HTML (proves it's on the system,
// not just that it returned 200). Guest-context routes render the public/demo variant.
const ROUTES = [
  { path: "/truck", must: ["s-find", "k-title", "Carolinas, Georgia"] },     // Find Us
  { path: "/events", must: ["s-find"] },                                       // same surface
  { path: "/menu", must: ["k-mast-light", "k-sec", "Carolinas, Georgia"] },   // light context
  { path: "/reserve", must: ["k-mast", "Carolinas, Georgia"] },
  { path: "/delivery", must: ["k-mast"] },
  { path: "/3mpire", must: ["k-mast"] },
  { path: "/craft", must: ["k-mast", "Carolinas, Georgia"] },
  { path: "/book", must: ["k-mast", "Carolinas, Georgia"] },
  // academy's kit surface is behind STAFF sign-in (a guest gets <SignIn/> in prod, the k-title
  // fallback in this env) — a guest-context smoke can't reach the real page, and its heavy client
  // chunk flakes only under the sandbox `next start`. Reachability-only here; the authed page is
  // verified by the prod deploy. `soft` = assert SSR status + real 5xx, skip marker/console asserts.
  { path: "/academy", must: [], soft: true },
  { path: "/office", must: [], soft: true },        // B2B customer portal (auth-dependent content)
  { path: "/scan", must: [], soft: true },          // staff-only (guest → wall)
  { path: "/architecture", must: [], soft: true },  // owner-only (guest → wall)
  { path: "/playbook", must: [], soft: true },      // owner-only (guest → wall)
  { path: "/driver", must: [], soft: true },        // crew-only (guest → bounce)
  { path: "/agreement", must: [], soft: true },     // the operator's own copy of their deal (0319 round)
  { path: "/offer", must: [], soft: true },         // the candidate's side of the hiring flow
  // public partner share (real share key). Renders correctly (curl: 200 + k-mast + Carolinas +
  // "Partner share"), but the SSR-fetch marker check is flaky under the sandbox's dynamic-route
  // first-compile in `next start` — reachability-only here; curl + prod deploy verify the kit.
  { path: "/built/gt3-built-k7m9x4q2", must: [], soft: true },
  { path: "/display", must: [], soft: true },       // signage kiosk — bespoke by design, reachability only
  { path: "/vision", must: [], soft: true },        // R52: the roadmap and the store — crew-only (guest → wall)
  { path: "/present", must: [], soft: true },       // R52: a private link to the plan — its token in the fragment
  { path: "/vision/deal", must: [], soft: true },   // 0485: a deal, worked in one place — owners and admins only (guest → sign in)
  // Four public routes this harness had never visited (found 2026-10-02 while measuring every
  // route at phone width): the merch shop, the Primal index, and the two legal pages.
  { path: "/shop", must: ["k-mast"] },
  { path: "/primal", must: ["k-mast"] },
  // The ticket (R3b): one order to whoever holds its link. With no ?t= it lists the orders this phone keeps — none in a
  // fresh browser — and its prerendered HTML is the screen's frame; an order itself needs a ticket and a backend.
  { path: "/order", must: ["s-ticket"] },
  // EVERY SCREEN (2026-12-17, the DUO review): the three a guest reaches that this harness had never visited — the texting
  // program's public page, a printed card's QR landing, and a Primal lesson (the app's own lesson page, by its link).
  { path: "/texts", must: [] },
  { path: "/c/WELCOME", must: [], soft: true },
  { path: "/primal/l/hydration-basics", must: [], soft: true },
  { path: "/privacy", must: [] },
  { path: "/terms", must: [] },
  { path: "/", must: [] },   // Today redirects to /truck for guests — just must not crash
];

// Console noise we tolerate (third-party / expected-in-demo); anything else is a failure.
const IGNORE = [
  /Download the React DevTools/i,
  /Supabase.*not configured/i,
  /\[Fast Refresh\]/i,
  /favicon/i,
  // ephemeral `next start` (turbopack) intermittently 500s a heavy lazy chunk under Playwright
  // load — a TEST-SERVER artifact, not an app fault. The authoritative failure signals stay
  // intact: SSR status + markers (fetch) and non-asset 5xx (response listener) both still fail
  // the run. The browser's generic chunk-load console/pageerror noise is tolerated because a real
  // route/API 500 is caught independently by realServerErrors. See the route loop.
  /_next\/static\/chunks\/.*\b(500|MIME type)/i,
  /Refused to execute script.*_next\/static\/chunks/i,
  /ChunkLoadError/i,
  /Failed to load chunk/i,
  /Failed to load resource.*status of 500/i,
  /Failed to load resource.*status of 404/i,
];

let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.log(`  ✗ ${name}${detail ? ` → ${detail}` : ""}`); } };

// EVERY SCREEN IS A ROUTE HERE (2026-12-17, the DUO review — "one primary action per screen" covers a screen only if it is
// visited): every page the app serves (app/**/page.tsx) matches a route above — a [segment] by any one value of it. The
// crew console (/crew) is scripts/smoke.console.mjs's, section by section (it checks its own list against lib/streams).
{
  const { readdirSync, statSync } = await import("node:fs");
  const pages = [];
  const walk = (dir, at) => { for (const n of readdirSync(dir)) { const f = `${dir}/${n}`; if (statSync(f).isDirectory()) { if (n !== "api") walk(f, `${at}/${n}`); } else if (n === "page.tsx") pages.push(at || "/"); } };
  walk("app", "");
  const shape = (p) => new RegExp(`^${p.replace(/\[[^\]]+\]/g, "[^/]+")}$`);
  const unvisited = pages.filter((p) => p !== "/crew" && !ROUTES.some((r) => shape(p).test(r.path.split("?")[0])));
  ok(`every screen: all ${pages.length} pages the app serves are visited here (or, /crew, by smoke.console)`, unvisited.length === 0, unvisited.join(", "));
}

// ── THIS SUITE MUST TEST ITS OWN SERVER ────────────────────────────────────────────────────────
// It once did not. A `next start` left running by an earlier verify held port 3210 with a build
// from before two new routes existed; this script's own spawn failed to bind, said nothing, and
// Playwright happily drove the stranger's server — reporting 404 for two routes that were in the
// build and served 200 on any other port. The failure was real-looking, reproducible, and about
// nothing.
//
// A suite that will silently test somebody else's server is a suite whose green is worth nothing,
// which is the same defect as a gate that cannot fail. So: refuse to start if the port is taken,
// and name the fix rather than making the next person work it out.
try {
  const stale = await fetch(BASE + "/truck", { signal: AbortSignal.timeout(2000) });
  console.log(`UI SMOKE: something is already serving ${BASE} (status ${stale.status}).`);
  console.log("  This suite would have tested THAT server, not the build you just made.");
  console.log("  Stop it first:  pkill -f 'next start' ; pkill -f next-server");
  process.exit(1);
} catch { /* nothing listening — which is what we want */ }

// Spawn next DIRECTLY, not through npx. `npx next start` is three processes — npx, then sh -c,
// then next-server — and the real server survives a SIGTERM sent to the wrapper. That is why the
// finally below leaked the port on every single run, and why a leaked run poisoned the next one.
// Resolving the bin ourselves makes server.pid the actual server, so killing it kills it. npx
// stays as a fallback for an environment where next cannot be resolved from here.
let NEXT_BIN = null;
try { NEXT_BIN = require.resolve("next/dist/bin/next"); } catch { /* fall back to npx */ }
const server = NEXT_BIN
  ? spawn(process.execPath, [NEXT_BIN, "start", "-p", String(PORT)],
      { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"], detached: true })
  : spawn("npx", ["next", "start", "-p", String(PORT)],
      { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"], detached: true });

// Kill the whole process GROUP, and escalate. A polite signal the server outlives leaks the port
// exactly as before, only with better intentions.
const signalGroup = (sig) => {
  try { process.kill(-server.pid, sig); } catch { /* already gone */ }
  try { server.kill(sig); } catch { /* already gone */ }
};
const stopServer = async () => {
  signalGroup("SIGTERM");
  for (let i = 0; i < 12; i++) {                             // ~3s of grace
    await sleep(250);
    try { process.kill(-server.pid, 0); } catch { return; }  // the group is gone
  }
  signalGroup("SIGKILL");
};
// A crash or a Ctrl-C must not leak it either. `exit` handlers cannot await, so they go straight
// to the blunt instrument.
process.on("exit", () => signalGroup("SIGKILL"));
process.on("SIGINT", () => { signalGroup("SIGKILL"); process.exit(130); });

let up = false;
let bindFailed = false;
server.stdout.on("data", (d) => { if (/Ready|started server|Local:/i.test(String(d))) up = true; });
// EADDRINUSE arrives on stderr and used to be swallowed whole.
server.stderr.on("data", (d) => { if (/EADDRINUSE|address already in use/i.test(String(d))) bindFailed = true; });
server.on("exit", (code) => { if (!up && code !== 0) bindFailed = true; });

try {
  for (let i = 0; i < 60 && !up && !bindFailed; i++) {
    await sleep(500);
    try { const r = await fetch(BASE + "/truck"); if (r.status < 500) { up = true; } } catch { /* not up yet */ }
  }
  if (bindFailed) { console.log(`UI SMOKE: could not bind ${BASE} — another server has it.`); process.exit(1); }
  if (!up) { console.log("UI SMOKE: server never came up"); process.exit(1); }

  // 0) SEARCH AND SHARING (R42 — the standards' "Search and sharing", lib/seo): what a search engine and a share card
  //    read of this build, before any script — robots.txt, the sitemap, every public page's head, the pages kept out, the
  //    API's noindex, the share card, the menu's structured data against its page. scripts/search.read.mjs, the judge
  //    verify:prod runs against production after a push. No database here: the menu is the code list's, no lesson listed.
  await judgeSite(BASE, { ok, production: false });

  const launchOpts = fs.existsSync(CHROME) ? { executablePath: CHROME } : {};
  const browser = await chromium.launch(launchOpts);
  const ctx = await browser.newContext();
  // The phone context pre-dismisses the marketing splash: it is a finding of its own (17s per
  // session on every customer route — in the audit, Ryan's call), not the page's structure.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await phone.addInitScript(() => { try { sessionStorage.setItem("gt3-splash-shown", "1"); } catch { /* */ } });
  // What moves after paint is only visible from before the page loads (SHIFT in design.ratchet.mjs).
  await phone.addInitScript(OBSERVE);

  for (const route of ROUTES) {
    // 1) SSR CONTRACT (deterministic): the raw server response carries status + kit markers.
    //    Next SSRs client components, so every kit marker appears here — no dependence on the
    //    post-hydration DOM (which a flaky lazy-chunk can drop to the Suspense loader).
    let ssrStatus = 0, ssrHtml = "";
    // follow redirects → the real final body for marker checks (e.g. / → /truck for guests)
    try { const r = await fetch(BASE + route.path); ssrStatus = r.status; ssrHtml = await r.text(); }
    catch (e) { ok(`${route.path} · reachable`, false, e.message); continue; }
    ok(`${route.path} · 200-class`, (ssrStatus >= 200 && ssrStatus < 400), `status ${ssrStatus}`);
    for (const m of route.must) ok(`${route.path} · has "${m}"`, ssrHtml.includes(m));

    // 2) RUNTIME HEALTH (browser): no page errors, no hydration mismatch, no REAL 5xx.
    //    A 5xx on a _next/static asset is the ephemeral test-server flaking — tolerated; a 5xx on
    //    a route/API is a real failure — caught.
    const page = await ctx.newPage();
    const consoleErrors = [], realServerErrors = [];
    const keep = (t) => !IGNORE.some((re) => re.test(t));
    page.on("console", (m) => { if (m.type() === "error" && keep(m.text())) consoleErrors.push(m.text()); });
    page.on("pageerror", (e) => { const t = `pageerror: ${e.message}`; if (keep(t)) consoleErrors.push(t); });
    page.on("response", (r) => { if (r.status() >= 500 && !/_next\/static\//.test(r.url())) realServerErrors.push(`${r.status()} ${r.url()}`); });
    try { await page.goto(BASE + route.path, { waitUntil: "domcontentloaded", timeout: 20000 }); } catch { /* status already asserted via SSR */ }
    await sleep(600); // let hydration + effects run so pageerrors surface

    if (!route.soft) {
      ok(`${route.path} · no page/console errors`, consoleErrors.length === 0, consoleErrors.slice(0, 2).join(" | "));
      ok(`${route.path} · no hydration mismatch`, !/hydrat|Text content does not match|#418|#423/i.test(consoleErrors.join(" ")));
    }
    // real route/API 5xx is always a failure, even for soft routes
    ok(`${route.path} · no server 5xx (non-asset)`, realServerErrors.length === 0, realServerErrors.slice(0, 2).join(" | "));

    // 3) ACCESSIBILITY — axe-core, WCAG 2.1 A/AA.
    //    Retried once, because /truck client-navigates on mount and destroyed the execution
    //    context mid-run on the first pass. An UNSCANNED route counts as a failure below, not as
    //    a clean one — "we could not look" and "we looked and it was fine" are different answers,
    //    and letting them share a result is how a gate starts lying.
    //    Read once the page has stopped moving — verify.prod.mjs's SETTLE, here too (2026-10-10). The
    //    sign-in now arrives in half a second, not 1.45, and CI's axe caught it part-way through its fade
    //    on /scan, /agreement and /offer: cream at a fraction of its opacity is a contrast failure nobody
    //    ever sees. Before, axe read those pages before the fade began, so the form was never read at all.
    const scan = async () => {
      try { await page.waitForLoadState("networkidle", { timeout: 4000 }); } catch { /* settled enough */ }
      await page.evaluate(SETTLE);
      await page.addScriptTag({ path: AXE_PATH });
      return page.evaluate(async () =>
        await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }, resultTypes: ["violations"] }));
    };
    try {
      let res;
      try { res = await scan(); } catch { await sleep(800); res = await scan(); }
      a11yScanned.add(route.path);
      for (const v of res.violations) {
        a11y.push({ path: route.path, id: v.id, impact: v.impact, n: v.nodes.length, help: v.help, nodes: v.nodes.map((x) => ({ t: x.target.join(" "), html: x.html.slice(0, 160) })) });
      }
    } catch (e) { a11yErrors.push(`${route.path}: ${String(e.message).slice(0, 120)}`); }

    await page.close();

    // 4) DESIGN at phone width — structure, not strings. Retried once like axe; an unmeasured
    //    route is a failure below, never a quiet pass.
    const pp = await phone.newPage();
    try {
      const run = async () => {
        await pp.goto(BASE + route.path, { waitUntil: "domcontentloaded", timeout: 20000 });
        try { await pp.waitForLoadState("networkidle", { timeout: 4000 }); } catch { /* settled enough */ }
        await sleep(700);
        return pp.evaluate(MEASURE);
      };
      let m;
      try { m = await run(); } catch { await sleep(800); m = await run(); }
      design.push({ path: route.path, m });
      // One primary action a region (DUO 45 — the console's check, scripts/fixtures/primaryActions.mjs, on every customer route).
      const prim = await pp.evaluate(PRIMARIES);
      ok(`primary · ${route.path} · one primary action a region`, prim.length === 0, JSON.stringify(prim));
    } catch (e) { designErrors.push(`${route.path}: ${String(e.message).slice(0, 120)}`); }
    await pp.close();

    // 5) WEIGHT — from the document itself (weigh, above).
    await weigh(route.path, ssrHtml);
  }

  // 5b) THE CONSOLE, WEIGHED (R38 — the fresh audit's PERF11-04). /crew — the heaviest route, open all day on the crew's
  //     phones and the Pass — had no row, so its growth went unmeasured. Weighed only: its screens are the crew's, signed
  //     in (scripts/smoke.authed.mjs), and what a guest gets at its door is the sign-in.
  for (const path of WEIGH_ONLY) {
    try { await weigh(path, await (await fetch(BASE + path)).text()); }
    catch (e) { weightErrors.push(`${path}: ${String(e.message).slice(0, 120)}`); }
  }

  // 6) THE ORDER PATH ON A PHONE, AND THE RAIL IN THE FRAME (2026-10-02; reworked 2026-10-08, the iPhone
  //    chrome round). This walks the one path that makes money — tap a drink, add it, open the checkout.
  //    ON A PHONE there is no rail and no floating button (components/FloatRail, QuickDock): Ask us is the
  //    button beside the account avatar, and Connect and Display are rows in the account menu, each opening
  //    its own sheet — measured: each opens, on screen, and the checkout still opens from the cart bar.
  //    IN THE FRAME the rail stays. At 600×900, the narrowest frame, the expanded rail is still the toolbar
  //    it became on 2026-10-02 (app/globals.css, THE RAIL ON A PHONE IS A TOOLBAR), so it is measured there
  //    as it was: the first docked version opened the Display panel 117px off the left of the screen, and
  //    the second sat exactly on the cart bar, so "Review 1 drink" could not be tapped with the rail open.
  //    Nothing but a measurement sees either.
  {
    const rp = await phone.newPage();
    try {
      await rp.goto(BASE + "/menu", { waitUntil: "domcontentloaded", timeout: 20000 });
      try { await rp.waitForLoadState("networkidle", { timeout: 4000 }); } catch { /* settled enough */ }
      await sleep(500);
      const box = async (sel) => rp.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; }).catch(() => null);
      const shown = async (sel) => rp.$eval(sel, (el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0; }).catch(() => false);
      const closeSheet = async () => { await rp.keyboard.press("Escape"); try { await rp.waitForSelector(".sheet2-scrim", { state: "detached", timeout: 3000 }); } catch { /* judged by the next check */ } await sleep(200); };
      // the order path: a drink opens its sheet, "Add to order" puts it in the cart bar
      await rp.click(".entry"); await sleep(500);
      ok("order · tapping a drink opens its sheet", !!(await rp.$("#drink-sheet-title")));
      // THE SHEET THAT NEVER LEFT (components/Sheet.tsx, 2026-10-02): closing a sheet by tapping
      // outside it left the scrim mounted for ever. Measured on production before the fix.
      await rp.mouse.click(200, 40);
      try { await rp.waitForSelector(".sheet2-scrim", { state: "detached", timeout: 3000 }); } catch { /* judged below */ }
      ok("sheet · tapping outside a drink's sheet removes it — scrim and all", !(await rp.$(".sheet2-scrim")));
      ok("phone · no floating rail and no floating button on a phone", !(await shown(".rail")) && !(await shown(".qd-fab")) && !(await shown(".conc-fab")));
      await rp.click(".entry"); await sleep(500);
      await rp.click(".sheet2 .btn-pri.btn-wide"); await sleep(600);
      const cartText = await rp.$eval(".cartbar", (e) => e.textContent).catch(() => "");
      ok("order · adding it shows the cart bar with one drink and its price", /1 drink/.test(cartText) && /\$\d/.test(cartText), cartText);
      // THE PRICE ADDS IT (2026-10-13, R2 of the customer audit): the + on the next drink's price adds it and becomes its
      // counter in place — the rows under it do not move (the first counter was 4px shorter than the pill, and every row
      // below jumped), and its − and + wear the page's face, not the browser's grey one (the first build's did).
      const tops = () => rp.$$eval(".entry", (els) => els.slice(0, 5).map((e) => Math.round(e.getBoundingClientRect().top)));
      const second = rp.locator(".entry").nth(1);
      const t0 = await tops();
      await second.locator("button.entry-px.order").click(); await sleep(400);
      const t1 = await tops();
      const qty = await second.locator(".entry-qty").evaluate((q) => ({
        text: q.textContent.replace(/\s+/g, " ").trim(),
        faces: [...q.querySelectorAll("button")].map((b) => { const cs = getComputedStyle(b); return `${cs.backgroundColor}/${cs.borderTopWidth}/${cs.appearance}`; }),
      })).catch(() => null);
      ok("menu · the + on a price adds the drink and becomes its counter, in place — nothing under it moves",
        !!qty && /^−\s*1 · \$\d+\s*\+$/.test(qty.text) && t0.join() === t1.join() && /2 drinks/.test(await rp.$eval(".cartbar", (e) => e.textContent).catch(() => "")), JSON.stringify({ qty, t0, t1 }));
      ok("menu · the counter's − and + paint no face of their own", !!qty && qty.faces.length === 2 && qty.faces.every((f) => f === "rgba(0, 0, 0, 0)/0px/none"), JSON.stringify(qty?.faces));
      await second.getByRole("button", { name: /^Remove one / }).click(); await sleep(400);
      ok("menu · its − takes the drink back out, and the price is a + again", (await second.locator("button.entry-px.order").count()) === 1 && /1 drink/.test(await rp.$eval(".cartbar", (e) => e.textContent).catch(() => "")) && (await tops()).join() === t0.join());
      // Ask us, beside the avatar
      await rp.click('button[aria-label^="Ask us"]'); await sleep(500);
      ok("phone · Ask us, beside the account avatar, opens the concierge", !!(await rp.$("#concierge-title")));
      await closeSheet();
      // the account menu's Help & display rows
      for (const [row, sel, what] of [["Display & text size", ".rdg-sizes", "Display"], ["Connect with GT3", ".chub-groups", "Connect"]]) {
        await rp.click('button.acct-av[aria-label="Your account"]'); await sleep(500);
        await rp.locator(".acs-row", { hasText: row }).first().click(); await sleep(500);
        const panel = await box(sel);
        ok(`phone · the account menu's ${what} row opens it as a sheet, on screen`, !!panel && panel.x >= 0 && panel.right <= 390 && panel.y >= 0 && panel.bottom <= 844, JSON.stringify(panel));
        await closeSheet();
      }
      // the tap that matters: the cart bar still opens the checkout
      let opened = false;
      try { await rp.click(".cartbar", { timeout: 3000 }); await sleep(600); opened = !!(await rp.$("#checkout-title")); } catch { opened = false; }
      ok("order · the cart bar opens the checkout", opened);
      const lines = await rp.$$eval(".co-line", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim())).catch(() => []);
      ok("order · the checkout lists the drink and a total", lines.length >= 2 && /Total/.test(lines[lines.length - 1]), lines.join(" | "));
      await closeSheet();
      ok("order · Escape closes the checkout", !(await rp.$(".sheet2-scrim")));
    } catch (e) { ok("order · could be exercised on /menu on a phone", false, String(e.message).slice(0, 120)); }
    await rp.close();
  }
  {
    const frame = await browser.newContext({ viewport: { width: 600, height: 900 } });
    await frame.addInitScript(() => { try { sessionStorage.setItem("gt3-splash-shown", "1"); } catch { /* */ } });
    const fp = await frame.newPage();
    try {
      await fp.goto(BASE + "/menu", { waitUntil: "domcontentloaded", timeout: 20000 });
      try { await fp.waitForLoadState("networkidle", { timeout: 4000 }); } catch { /* settled enough */ }
      await sleep(500);
      const box = async (sel) => fp.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; }).catch(() => null);
      const handle = await box(".rail-open");
      ok("rail · in the frame, its handle is painted", !!handle && handle.h > 0, handle ? "" : "no rail handle at 600×900");
      await fp.click(".entry"); await sleep(500);
      await fp.click(".sheet2 .btn-pri.btn-wide"); await sleep(600);
      await fp.click(".rail-open");
      await sleep(120);   // on purpose: inside the old animation window
      const app = await box(".app"), rail = await box(".rail"), nav = await box(".nav"), cart = await box(".cartbar");
      ok("rail · expanded in the narrowest frame, it is a toolbar as wide as the app", !!rail && !!app && rail.x <= app.x + 1 && rail.w >= app.w - 2, JSON.stringify({ rail, app }));
      ok("rail · …between the cart bar and the nav, touching neither", !!rail && !!nav && !!cart && rail.bottom <= nav.y && rail.y >= cart.bottom, `cart bottom ${cart?.bottom}, rail ${rail?.y}–${rail?.bottom}, nav top ${nav?.y}`);
      const tabs = await fp.$$eval(".rail > *", (els) => els.map((e) => Math.round(e.getBoundingClientRect().y)));
      ok("rail · every tab sits on the same line", tabs.length >= 3 && new Set(tabs).size === 1, tabs.join(","));
      await fp.click(".rdg-fab"); await sleep(150);
      const panel = await box(".rdg-panel");
      ok("rail · the Display panel opens inside the app", !!panel && !!app && panel.x >= app.x && panel.right <= app.right && panel.y >= 0, JSON.stringify(panel));
      await fp.click(".rdg-fab"); await sleep(150);
      await fp.click(".chub-tab"); await sleep(300);
      const hub = await box(".chub-panel");
      ok("rail · the Connect panel opens inside the app", !!hub && !!app && hub.x >= app.x && hub.right <= app.right && hub.y >= 0, JSON.stringify(hub));
      await fp.click(".chub-tab"); await sleep(150);
      let opened = false;
      try { await fp.click(".cartbar", { timeout: 3000 }); await sleep(600); opened = !!(await fp.$("#checkout-title")); } catch { opened = false; }
      ok("order · with the rail open, the cart bar still opens the checkout", opened);
      await fp.keyboard.press("Escape");
      try { await fp.waitForSelector(".sheet2-scrim", { state: "detached", timeout: 3000 }); } catch { /* judged below */ }
      await sleep(200);
      ok("order · Escape closes the checkout and the rail comes back", !(await fp.$(".sheet2-scrim")) && !!(await box(".rail")));
      await fp.click(".rail-fold", { timeout: 3000 }).catch(() => {}); await sleep(200);
      const folded = await box(".rail-open");
      ok("rail · it folds back to the handle", !!folded && folded.h > 0);
    } catch (e) { ok("rail · could be exercised on /menu in the frame", false, String(e.message).slice(0, 120)); }
    await fp.close();
    await frame.close();
  }

  // 6b) THE SWIPES (2026-10-05, the gesture round). Ryan: "I have to hit the X button to get out of
  //     here." Driven with real touch events (CDP), so the browser's own scrolling and touch rules
  //     decide alongside the app's: a drink's sheet pulls down from its content and goes; a short slow
  //     pull settles back; the shop's two aisles turn with a sideways swipe — anywhere on the screen,
  //     the empty space under a short aisle included.
  {
    const gp = await phone.newPage();
    try {
      const cdp = await phone.newCDPSession(gp);
      const pt = (x, y) => [{ x, y, id: 1, radiusX: 3, radiusY: 3, force: 1 }];
      const swipe = async (a, b, ms = 200, steps = 12, hold = 0) => {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(a.x, a.y) });
        for (let i = 1; i <= steps; i++) {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps) });
          await sleep(ms / steps);
        }
        if (hold) await sleep(hold);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      };
      const body = async () => gp.$eval(".sheet2-body", (el) => { const r = el.getBoundingClientRect(); return { y: r.y }; }).catch(() => null);
      await gp.goto(BASE + "/menu", { waitUntil: "domcontentloaded", timeout: 20000 });
      try { await gp.waitForLoadState("networkidle", { timeout: 4000 }); } catch { /* settled enough */ }
      await sleep(500);
      await gp.click(".entry"); await sleep(600);
      let b = await body();
      await swipe({ x: 200, y: b.y + 40 }, { x: 200, y: b.y + 120 }, 700, 10, 150);   // slow, 80px, held still
      await sleep(600);
      ok("swipe · a short, slow pull on a drink's sheet settles back", !!(await gp.$("#drink-sheet-title")));
      b = await body();
      await swipe({ x: 200, y: b.y + 40 }, { x: 200, y: b.y + 170 }, 110, 7);           // a flick from the content
      try { await gp.waitForSelector(".sheet2-scrim", { state: "detached", timeout: 3000 }); } catch { /* judged below */ }
      ok("swipe · a flick down from a drink's content closes its sheet — no X needed", !(await gp.$(".sheet2-scrim")));
      await gp.goto(BASE + "/shop", { waitUntil: "domcontentloaded", timeout: 20000 });
      try { await gp.waitForLoadState("networkidle", { timeout: 4000 }); } catch { /* settled enough */ }
      await sleep(500);
      const aisle = () => gp.$eval(".shop-sections .k-seg-opt.on", (e) => e.textContent.trim()).catch(() => null);
      const a0 = await aisle();
      await swipe({ x: 330, y: 640 }, { x: 80, y: 646 }, 200);
      await sleep(900);
      const a1 = await aisle();
      await swipe({ x: 80, y: 600 }, { x: 330, y: 606 }, 200);
      await sleep(900);
      const a2 = await aisle();
      ok("swipe · the shop's aisles turn with a sideways swipe, and back", !!a0 && !!a1 && a0 !== a1 && a2 === a0 && /\/shop/.test(gp.url()), `${a0} → ${a1} → ${a2} at ${gp.url()}`);
    } catch (e) { ok("swipe · could be exercised on /menu and /shop", false, String(e.message).slice(0, 120)); }
    await gp.close();
  }

  // 6c) BACK, AND THE TITLE BAR (2026-10-08, the navigation round: redesigns 2 and 3, approved). A sheet is a
  //     step Back closes (lib/appHistory): a drink's sheet adds one entry at the same address, Back closes it
  //     and the menu stays, Escape's close takes the entry back, and Back with the checkout open closes the
  //     checkout. A screen reached from the menu carries "‹ Menu" at the top left in 44pt of its own; scrolled
  //     past its heading, the bar names it, a tap on the name goes to the top, and its ‹ goes back. A tab's own
  //     screen has no bar; the Academy's ‹ (known from its address) is drawn by the server.
  {
    const np = await phone.newPage();
    try {
      await np.goto(BASE + "/menu", { waitUntil: "domcontentloaded", timeout: 20000 });
      try { await np.waitForLoadState("networkidle", { timeout: 4000 }); } catch { /* settled enough */ }
      await sleep(500);
      const state = () => np.evaluate(() => ({ path: location.pathname, n: history.state?.gt3n ?? null, step: history.state?.gt3Step ?? null, sheet: !!document.querySelector(".sheet2-scrim") }));
      const s0 = await state();
      await np.click(".entry"); await sleep(600);
      const s1 = await state();
      ok("back · a drink's sheet is a step: one entry, at the same address", s1.sheet && s1.path === "/menu" && s1.n === s0.n + 1 && !!s1.step, JSON.stringify({ s0, s1 }));
      await np.goBack(); await sleep(700);
      const s2 = await state();
      ok("back · Back closes the drink's sheet, and the menu stays", !s2.sheet && s2.path === "/menu" && s2.n === s0.n, JSON.stringify(s2));
      await np.click(".entry"); await sleep(600);
      await np.keyboard.press("Escape"); await sleep(800);
      const s3 = await state();
      ok("back · a sheet closed by Escape takes its entry back with it", !s3.sheet && s3.path === "/menu" && s3.n === s0.n && !s3.step, JSON.stringify(s3));
      // A drink in the order — the one section 6 added is kept on the phone, so its sheet may offer to remove it:
      // then it is left in, and the sheet closed.
      await np.click(".entry"); await sleep(600);
      const offer = (await np.$eval(".sheet2 .btn-pri.btn-wide", (e) => e.textContent).catch(() => "")) || "";
      if (/remove/i.test(offer)) await np.keyboard.press("Escape"); else await np.click(".sheet2 .btn-pri.btn-wide");
      await sleep(800);
      await np.waitForSelector(".cartbar", { timeout: 8000 });
      await np.click(".cartbar"); await sleep(800);
      const s4 = await state();
      await np.goBack(); await sleep(800);
      const s5 = await state();
      ok("back · with the checkout open, Back closes the checkout — not the menu", s4.sheet && !s5.sheet && s5.path === "/menu", JSON.stringify({ s4, s5 }));
      await np.click('.k-legal a[href="/privacy"]');
      await np.waitForURL(/\/privacy$/, { timeout: 8000 }); await sleep(800);
      const bar = () => np.evaluate(() => {
        const t = document.querySelector("[data-tbar]"); if (!t) return null;
        const b = t.querySelector('button[aria-label^="Back to"]'); const r = b?.getBoundingClientRect(); const tr = t.getBoundingClientRect();
        return { h: Math.round(tr.height), compact: t.hasAttribute("data-compact"), back: b?.textContent ?? null, bh: r ? Math.round(r.height) : 0, x: r ? Math.round(r.x) : -1 };
      });
      const b0 = await bar();
      ok("title bar · a screen reached from the menu carries ‹ Menu at the top left, in 44pt of its own", b0?.h === 44 && b0.back === "Menu" && b0.bh >= 44 && b0.x <= 12 && !b0.compact, JSON.stringify(b0));
      await np.evaluate(() => document.getElementById("body").scrollTo(0, 700)); await sleep(600);
      const b1 = await bar();
      const title = await np.$eval('[data-tbar] button[aria-label$="back to the top"]', (e) => e.textContent).catch(() => null);
      ok("title bar · scrolled past its heading, the bar names the screen", !!b1?.compact && title === "Privacy", JSON.stringify({ b1, title }));
      await np.click('[data-tbar] button[aria-label$="back to the top"]'); await sleep(1000);
      ok("title bar · a tap on the name goes back to the top", (await np.evaluate(() => document.getElementById("body").scrollTop)) < 5);
      await np.click('[data-tbar] button[aria-label="Back to Menu"]');
      await np.waitForURL(/\/menu$/, { timeout: 8000 }); await sleep(500);
      ok("title bar · its ‹ goes back to the menu, and a tab's own screen has no bar", /\/menu$/.test(np.url()) && !(await np.$("[data-tbar]")));
    } catch (e) { ok("back · could be exercised on /menu and /privacy", false, String(e.message).slice(0, 160)); }
    await np.close();
    const academy = await fetch(BASE + "/academy").then((r) => r.text()).catch(() => "");
    ok("title bar · the server draws a Back the address decides (‹ 3MPIRE on the Academy), so nothing moves when the page wakes",
      /data-tbar=""[^>]*class="sticky top-0 z-20 h-11"/.test(academy) && /aria-label="Back to 3MPIRE"/.test(academy));
  }

  // 6d) THE PAGE STEPS BACK (2026-10-08, the navigation round: redesign 3, approved). Behind a tall sheet on a
  //     phone the page shrinks a little and rounds its corners, as behind every iPhone sheet, and comes home when
  //     the sheet closes; the checkout opens full, never half-height; in the frame (a desktop, an iPad) a sheet is
  //     a centred card and nothing steps back.
  {
    const look = (pg) => pg.evaluate(() => {
      const main = document.getElementById("body"), t = main ? getComputedStyle(main).transform : "none";
      return { receded: !!document.querySelector(".app")?.classList.contains("receded"), scale: t === "none" ? 1 : new DOMMatrixReadOnly(t).a,
        radius: main ? parseFloat(getComputedStyle(main).borderTopLeftRadius) || 0 : 0, detent: [...document.querySelectorAll(".sheet2")].pop()?.dataset.detent ?? null,
        sheets: document.querySelectorAll(".sheet2").length };
    });
    const sp = await phone.newPage();
    try {
      await sp.goto(BASE + "/menu", { waitUntil: "domcontentloaded", timeout: 20000 });
      try { await sp.waitForLoadState("networkidle", { timeout: 4000 }); } catch { /* settled enough */ }
      await sleep(500);
      await sp.click(".entry"); await sleep(900);
      const a = await look(sp);
      ok("sheet · behind a drink's sheet on a phone the page steps back — smaller, its corners rounded", a.receded && a.scale > 0.9 && a.scale < 0.95 && a.radius >= 10, JSON.stringify(a));
      await sp.keyboard.press("Escape"); await sleep(900);
      const b = await look(sp);
      ok("sheet · closed, the page comes home", !b.receded && b.scale === 1 && b.radius === 0 && b.sheets === 0, JSON.stringify(b));
      await sp.click(".entry"); await sleep(700);
      const offer = (await sp.$eval(".sheet2 .btn-pri.btn-wide", (e) => e.textContent).catch(() => "")) || "";
      if (/remove/i.test(offer)) await sp.keyboard.press("Escape"); else await sp.click(".sheet2 .btn-pri.btn-wide");
      await sleep(800);
      await sp.waitForSelector(".cartbar", { timeout: 8000 });
      await sp.click(".cartbar"); await sleep(900);
      const c = await look(sp);
      ok("sheet · the checkout opens full on a phone, never half-height", c.sheets === 1 && c.detent !== "half", JSON.stringify(c));
      await sp.keyboard.press("Escape"); await sleep(600);
    } catch (e) { ok("sheet · could be exercised on /menu at phone width", false, String(e.message).slice(0, 160)); }
    await sp.close();
    const frame = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const fp = await frame.newPage();
    try {
      await fp.goto(BASE + "/menu", { waitUntil: "domcontentloaded", timeout: 20000 });
      try { await fp.waitForLoadState("networkidle", { timeout: 4000 }); } catch { /* settled enough */ }
      await sleep(500);
      await fp.click(".entry"); await sleep(900);
      const f = await look(fp);
      ok("sheet · in the frame a sheet is a card, and nothing steps back", f.sheets === 1 && !f.receded && f.scale === 1 && f.detent !== "half", JSON.stringify(f));
    } catch (e) { ok("sheet · could be exercised on /menu in the frame", false, String(e.message).slice(0, 160)); }
    await fp.close();
    await frame.close();
  }

  // 7) THE NAV THAT MOVED UNDER YOUR THUMB (components/BottomNav.tsx, 2026-10-02). On production
  //    every guest watched the three shared tabs slide one slot left a quarter second after paint:
  //    the server painted the member shape, the client re-shaped it. Now both identity tabs are in
  //    the DOM and <html data-viewer> — set before first paint — picks one. This build has no
  //    Supabase, so the script that sets the hint is not emitted (nobody is a guest without one)
  //    and the production twin (verify:prod, SHIFT) is what proves the script; what is proved here
  //    is the contract the script relies on: the server sends both tabs, and the attribute alone —
  //    set before load, as the script sets it — decides the shape, with nothing moving afterwards.
  {
    const ssr = await fetch(BASE + "/menu").then((r) => r.text()).catch(() => "");
    const fors = [...ssr.matchAll(/class="tab[^"]*"[^>]*data-for="([a-z]+)"/g)].map((m) => m[1]);
    ok("nav · the server sends both identity tabs, Today for a member and Join for a guest, with the three shared ones", fors.join(",") === "member,all,all,all,guest", fors.join(","));
    const shape = async (viewer) => {
      const vp = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      await vp.addInitScript(() => { try { sessionStorage.setItem("gt3-splash-shown", "1"); } catch { /* */ } });
      await vp.addInitScript(OBSERVE);
      // An init script runs before <html> exists; the real script runs from inside <head>. Set the
      // attribute the moment the root element appears — still before any paint.
      if (viewer) await vp.addInitScript((v) => {
        const set = () => { if (!document.documentElement) return false; document.documentElement.setAttribute("data-viewer", v); return true; };
        if (!set()) new MutationObserver((_, o) => { if (set()) o.disconnect(); }).observe(document, { childList: true });
      }, viewer);
      const np = await vp.newPage();
      await np.goto(BASE + "/menu", { waitUntil: "domcontentloaded", timeout: 20000 });
      try { await np.waitForLoadState("networkidle", { timeout: 4000 }); } catch { /* settled enough */ }
      await sleep(600);
      const r = await np.evaluate(() => ({
        shown: [...document.querySelectorAll(".nav .tab")].filter((t) => t.getBoundingClientRect().height > 0).map((t) => t.getAttribute("data-for")),
        shift: (window.__gt3shifts || []).filter((e) => e.chrome).reduce((a, e) => a + e.v, 0),
      }));
      await vp.close();
      return r;
    };
    const guest = await shape("guest"), member = await shape("member"), none = await shape(null);
    ok("nav · a guest's first paint shows Join and not Today — four tabs", guest.shown.join(",") === "all,all,all,guest", guest.shown.join(","));
    ok("nav · a member's first paint shows Today and not Join — four tabs", member.shown.join(",") === "member,all,all,all", member.shown.join(","));
    ok("nav · no hint at all is the member shape (a build with no Supabase has no guests)", none.shown.join(",") === "member,all,all,all", none.shown.join(","));
    ok("nav · and in none of the three does a tab move after paint", guest.shift === 0 && member.shift === 0 && none.shift === 0, `${guest.shift} ${member.shift} ${none.shift}`);
  }

  // 8) THE FRONT DOOR (proxy.ts, 2026-10-03). "/" is the PWA's start_url and a member's home; a
  //    guest used to load it, hydrate it, watch a skeleton, and be sent to /truck by the page. Now
  //    a request whose cookie says guest is sent there before a byte of "/" is served. Three
  //    requests, nothing else running: a guest is redirected, a member is not, and nobody (no
  //    cookie — a first visit) is not. The page's own slow redirect still covers the last two.
  {
    const door = async (cookie) => {
      const r = await fetch(BASE + "/?ref=smoke", { redirect: "manual", headers: cookie ? { cookie } : {} });
      return { status: r.status, location: r.headers.get("location") || "", cache: r.headers.get("cache-control") || "" };
    };
    const guest = await door("gt3-viewer=guest"), member = await door("gt3-viewer=member"), nobody = await door(null);
    ok("door · a known guest is sent to /truck before the page is served — query string and all", guest.status === 307 && /\/truck\?ref=smoke$/.test(guest.location), JSON.stringify(guest));
    ok("door · …and the redirect is marked private, so no shared cache ever hands it to a member", /private/.test(guest.cache) && /no-store/.test(guest.cache), guest.cache);
    ok("door · a member gets the page", member.status === 200, JSON.stringify(member));
    ok("door · no cookie at all (a first visit) gets the page, exactly as before", nobody.status === 200, JSON.stringify(nobody));
    const elsewhere = await fetch(BASE + "/menu", { redirect: "manual", headers: { cookie: "gt3-viewer=guest" } });
    ok("door · the door is on \"/\" alone — a guest on /menu is not touched", elsewhere.status === 200, String(elsewhere.status));
  }

  await browser.close();
} finally {
  await stopServer();
}

// ── ACCESSIBILITY ──────────────────────────────────────────────────────────────────────────────
// The first a11y check this app has ever had. Everything else in this repo guards the database and
// the logic; the UI layer was verified by a person opening it and looking, which is why three
// screenshots in a row found things a thousand-odd assertions did not.
//
// KNOWN LIMIT, stated rather than implied: this harness runs UNAUTHENTICATED, so it covers the
// customer-facing routes and not the crew console — the surface the owner actually uses all day.
// Extending it needs a test account, which is a credential decision, not a code one. Until then
// this says "the pages a guest can reach are clean", and nothing more.
{
  const byRule = new Map();
  for (const v of a11y) {
    const k = `${v.impact}:${v.id}`;
    const e = byRule.get(k) ?? { impact: v.impact, id: v.id, help: v.help, nodes: 0, paths: new Set() };
    e.nodes += v.n; e.paths.add(v.path); byRule.set(k, e);
  }
  const order = { critical: 0, serious: 1, moderate: 2, minor: 3 };
  const rules = [...byRule.values()].sort((a, b) => (order[a.impact] ?? 9) - (order[b.impact] ?? 9) || b.nodes - a.nodes);
  const total = a11y.reduce((n, v) => n + v.n, 0);
  console.log(`\nA11Y (WCAG 2.1 A/AA, axe-core): ${rules.length} rule(s) violated, ${total} element(s), across ${new Set(a11y.map((v) => v.path)).size} route(s)`);
  for (const r of rules) {
    console.log(`  ${String(r.impact).padEnd(8)} ${r.id.padEnd(28)} ${String(r.nodes).padStart(4)} el  ${[...r.paths].slice(0, 4).join(" ")}${r.paths.size > 4 ? ` +${r.paths.size - 4}` : ""}`);
    console.log(`           ${r.help}`);
  }
  if (process.env.A11Y_NODES) for (const v of a11y) for (const nd of v.nodes ?? []) console.log(`    ${v.path}  ${nd.t}\n      ${nd.html}`);
  if (a11yErrors.length) console.log(`  (axe could not run on ${a11yErrors.length} route(s): ${a11yErrors.slice(0, 2).join("; ")})`);

  // Two ways to fail, and the second one matters as much as the first.
  ok(`a11y: no WCAG 2.1 A/AA violations (baseline ${A11Y_BASELINE})`, total <= A11Y_BASELINE,
    rules.slice(0, 3).map((r) => `${r.impact} ${r.id} ×${r.nodes}`).join(" | "));
  ok("a11y: every route was actually scanned — an unscanned route is not a clean one",
    a11yErrors.length === 0, a11yErrors.slice(0, 2).join("; "));
}

// ── DESIGN AT PHONE WIDTH ───────────────────────────────────────────────────────────────────────
// Every public route, 390px, splash dismissed: how deep the boxes nest, the smallest thing a thumb
// is asked to hit, the smallest text. Ceilings per route live in scripts/design.ratchet.mjs. May
// improve freely; may not get worse; a ceiling left slack is a failure too, same as lint.
{
  const worst = design.reduce((a, d) => Math.max(a, d.m.maxLeafDepth), 0);
  const tiniest = design.reduce((a, d) => (d.m.smallestTap !== null && d.m.smallestTap < a.v) ? { v: d.m.smallestTap, p: d.path, w: d.m.smallestTapWhat } : a, { v: 999, p: "", w: "" });
  console.log(`\nDESIGN (phone, 390px): ${design.length} route(s) measured — deepest box ${worst}, smallest tap target ${tiniest.v === 999 ? "n/a" : `${tiniest.v}px (${tiniest.p}: ${tiniest.w})`}`);
  for (const d of design) {
    const problems = routeVerdict(d.path, d.m);
    ok(`design · ${d.path} · depth ${d.m.maxLeafDepth}, tap ${d.m.smallestTap}px, text ${d.m.smallestText}px, shift ${d.m.shift ? d.m.shift.total.toFixed(3) : "?"} within the recorded ceilings`, problems.length === 0, problems.slice(0, 2).join(" | "));
  }
  ok("design: every route was actually measured — an unmeasured route is not a clean one", designErrors.length === 0, designErrors.slice(0, 2).join("; "));
}

// ── WEIGHT ──────────────────────────────────────────────────────────────────────────────────────
{
  const heaviest = weight.reduce((a, d) => (d.w.js > a.js ? { ...d.w, path: d.path } : a), { js: -1, path: "" });
  console.log(`\nWEIGHT (cold, phone): ${weight.length} route(s) — heaviest ${heaviest.path} at ${heaviest.js} KB of script${process.env.WEIGHT_LIST ? "" : " (WEIGHT_LIST=1 prints every route)"}`);
  if (process.env.WEIGHT_LIST) for (const d of weight) console.log(`    ${d.path.padEnd(28)} js ${String(d.w.js).padStart(4)} KB  css ${String(d.w.css).padStart(4)} KB  ${String(d.w.chunks).padStart(3)} chunks`);
  for (const d of weight) {
    const problems = weightVerdict(d.path, d.w);
    ok(`weight · ${d.path} · ${d.w.js} KB script in ${d.w.chunks} chunks, ${d.w.css} KB stylesheet, within the recorded ceilings`, problems.length === 0, problems.join(" | "));
  }
  ok("weight: every route was actually weighed — an unweighed route is not a light one", weightErrors.length === 0, weightErrors.slice(0, 2).join("; "));
}

console.log(`UI SMOKE: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
