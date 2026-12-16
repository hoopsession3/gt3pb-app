// App Store screenshots, generated — never hand-made.
//   node scripts/appstore/capture.mjs [outDir]          (default .appstore/)
// Opens each public screen in screens.json in a fresh, signed-out iPhone-sized browser,
// then composes the brand frame (the brand-lock wordmark file, never redrawn) at the
// exact App Store canvas size. Writes <name>.png plus manifest.json (sha256, size).
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const config = JSON.parse(readFileSync(join(here, "screens.json"), "utf8"));

// Customer screens only. A crew, vision, present, office or account route never becomes a store image.
export const PUBLIC_ROUTES = ["/menu", "/primal", "/truck", "/shop", "/events", "/reserve", "/academy", "/book"];
export function assertPublic(route) {
  const ok = PUBLIC_ROUTES.some((p) => route === p || route.startsWith(p + "/"));
  if (!ok) throw new Error(`not a public customer screen: ${route}`);
  return true;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export function frameHtml({ headline, subline, shotDataUrl, markDataUrl, width, height }) {
  const shotW = Math.round(width * 0.8);
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;700;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0}
html,body{width:${width}px;height:${height}px;background:#000;overflow:hidden}
body{font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;color:#F5F1E8;display:flex;flex-direction:column;align-items:center}
.mark{margin-top:40px;width:560px;height:auto;margin-bottom:-60px}
.rule{width:120px;height:8px;background:#B82420;border-radius:4px;margin:44px 0 48px}
h1{font-weight:800;font-size:96px;line-height:1.05;letter-spacing:-1px;text-align:center;max-width:1160px;text-wrap:balance}
p{font-weight:500;font-size:46px;line-height:1.3;text-align:center;max-width:1080px;margin-top:32px;color:#d9d4c8;text-wrap:balance}
.shot{margin-top:80px;width:${shotW}px;border-radius:72px;border:10px solid #2A2820;overflow:hidden;box-shadow:0 30px 90px rgba(184,36,32,.25)}
.shot img{display:block;width:100%}
</style></head><body>
<img class="mark" src="${markDataUrl}" alt="">
<div class="rule"></div>
<h1>${esc(headline)}</h1>
<p>${esc(subline)}</p>
<div class="shot"><img src="${shotDataUrl}" alt=""></div>
</body></html>`;
}

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

export async function capture(outDir = ".appstore") {
  mkdirSync(outDir, { recursive: true });
  const { device, canvas, origin, screens } = config;
  const mark = readFileSync(join(here, "brand", "pb_white_on-black.svg"));
  const markDataUrl = "data:image/svg+xml;base64," + mark.toString("base64");
  const browser = await chromium.launch();
  const manifest = [];
  try {
    for (const s of screens) {
      assertPublic(s.route);
      // Fresh context per screen: signed out, no cookies, only the two "seen" flags that skip the first-run overlays.
      const ctx = await browser.newContext({
        viewport: { width: device.width, height: device.height }, deviceScaleFactor: device.scale, isMobile: true, hasTouch: true,
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      });
      await ctx.addInitScript(() => { try { localStorage.setItem("gt3-guide-seen", "1"); sessionStorage.setItem("gt3-splash-shown", "1"); } catch {} });
      const page = await ctx.newPage();
      await page.goto(origin + s.route, { waitUntil: "networkidle" });
      await page.waitForTimeout(1500);
      if (s.tapButton) { await page.getByRole("button", { name: new RegExp("^" + s.tapButton.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().click(); await page.waitForTimeout(2000); }
      const url = new URL(page.url());
      assertPublic(url.pathname);                       // a redirect to sign-in or elsewhere stops the run
      const raw = await page.screenshot();
      await ctx.close();

      const fctx = await browser.newContext({ viewport: { width: canvas.width, height: canvas.height }, deviceScaleFactor: 1 });
      const fp = await fctx.newPage();
      await fp.setContent(frameHtml({ ...s, shotDataUrl: "data:image/png;base64," + raw.toString("base64"), markDataUrl, width: canvas.width, height: canvas.height }), { waitUntil: "networkidle" });
      await fp.evaluate(() => document.fonts.ready);
      const png = await fp.screenshot({ clip: { x: 0, y: 0, width: canvas.width, height: canvas.height } });
      await fctx.close();
      const file = `${s.name}.png`;
      writeFileSync(join(outDir, file), png);
      manifest.push({ file, route: s.route, bytes: png.length, sha256: sha256(png), width: canvas.width, height: canvas.height });
      console.log(`✓ ${file}  ${png.length} B  ${s.route}`);
    }
  } finally { await browser.close(); }
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify({ displayType: canvas.displayType, locale: config.locale, screens: manifest }, null, 2));
  return manifest;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  capture(process.argv[2] || ".appstore").catch((e) => { console.error(e.message); process.exit(1); });
}
