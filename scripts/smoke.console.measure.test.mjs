// THE WALK'S TAP-TARGET MEASURE, HELD TO WHAT IT SAYS (2026-12-17, DUO 47 follow-up).
//
// smoke:console's MEASURE runs in the page and holds every visible tap target to 44 by 44. What can't be seen can't be
// tapped, so hidden content is not measured — behind aria-hidden or inert, in a closed dialog, inside a closed <details>
// (all but its summary). This runs the walk's own MEASURE (read from scripts/smoke.console.mjs, not a copy) on small
// pages in Chromium and checks both sides: a visible 36px button still fails; the same button in a closed <details>
// is not counted; opened, it is counted again.
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = await import("playwright")); }
const CHROME = process.env.PW_CHROME || "/opt/pw-browsers/chromium/chrome-linux/chrome";

const src = readFileSync(new URL("./smoke.console.mjs", import.meta.url), "utf8");
const start = src.indexOf("const MEASURE = () => {");
const end = src.indexOf("\n};\n", start);
let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → got ${JSON.stringify(got)?.slice(0, 600)}` : "")); } };
ok("smoke.console.mjs defines MEASURE", start >= 0 && end > start);
const measure = `(${src.slice(start + "const MEASURE = ".length, end + 2).replace(/;\s*$/, "")})()`;

const BTN = `<button type="button" style="height:36px;width:160px;padding:0;margin:0;border:0">+ Another room</button>`;
const page36 = (body) => `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body style="margin:20px;font:16px sans-serif">${body}</body></html>`;
const browser = await chromium.launch(existsSync(CHROME) ? { executablePath: CHROME } : {});
try {
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const small = async (body) => { await page.setContent(page36(body)); const m = await page.evaluate(measure); return m.small; };
  const isSmall = (list) => list.some((s) => /Another room/.test(s));

  ok("a visible 36px button fails the 44 by 44 rule", isSmall(await small(BTN)), await small(BTN));
  ok("…and fails inside an OPEN <details>", isSmall(await small(`<details open><summary style="min-height:44px">Room</summary>${BTN}</details>`)));
  ok("…and fails inside a <summary> of a closed <details> (the summary is what's shown)",
    isSmall(await small(`<details><summary style="min-height:44px">Room ${BTN}</summary><p>body</p></details>`)));
  ok("inside a CLOSED <details> it is hidden, so it is not measured",
    !isSmall(await small(`<details><summary style="min-height:44px">Room</summary><div>${BTN}</div></details>`)));
  ok("nested deeper in a closed <details>, still not measured",
    !isSmall(await small(`<details><summary style="min-height:44px">Room</summary><div><div class="vz-row">${BTN}</div></div></details>`)));
  ok("behind aria-hidden, not measured", !isSmall(await small(`<div aria-hidden="true">${BTN}</div>`)));
  ok("display:none, not measured", !isSmall(await small(`<div style="display:none">${BTN}</div>`)));
  ok("a 44px button passes", !isSmall(await small(BTN.replace("height:36px", "height:44px"))));
} finally {
  await browser.close();
}
console.log(`THE WALK'S TAP MEASURE (smoke.console MEASURE): ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
