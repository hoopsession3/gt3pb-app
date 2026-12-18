// THE DESIGN STUDIO, END TO END (2026-12-17 — the owner: "don't equate component tests with operational capability").
// The whole stack, locally: the stand-in Supabase (scripts/fixtures/fakebase — every migration through 0481 in PGlite,
// under row security; signed-out requests run as anon), the app's production build served by `next start`, and Playwright
// at an iPhone 17 and a desktop. As the owner, through the screens: a design from a Store room, a reference photo, object
// edits, a sign, undo/redo, revisions saved and restored, both comparisons, approval, publishing to a plan — then a
// partner link made in the Links studio, opened SIGNED OUT, republished and turned off. The page is reloaded between steps
// and the state read again. Every step is logged pass/fail with what it saw; every step leaves a picture.
//
//   npm run designstudio:e2e                     # builds against the stand-in (E2E_NO_BUILD=1 reuses .next-console)
//   E2E_OUT=<dir> E2E_DEVICES=iphone-17,desktop npm run designstudio:e2e
//
// Stand-in data only: the made-up week of scripts/fixtures/consoleWorld, pictures drawn here and labelled "stand-in".
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { createRequire } from "node:module";
import { startFakebase } from "./fixtures/fakebase.mjs";
import { seedConsoleWorld, OWNER } from "./fixtures/consoleWorld.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const CHROME = process.env.PW_CHROME || "/opt/pw-browsers/chromium/chrome-linux/chrome";
const DB_PORT = 54329, PORT = 3219, DB_URL = `http://127.0.0.1:${DB_PORT}`, BASE = `http://127.0.0.1:${PORT}`, DIST = ".next-console";
const OUT = process.env.E2E_OUT || ".smoke-console/e2e";
mkdirSync(OUT, { recursive: true });
const DEVICES = [
  { key: "iphone-17", w: 402, h: 874, dpr: 3, mobile: true, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1" },
  { key: "desktop", w: 1440, h: 900, dpr: 1, mobile: false, ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15" },
].filter((d) => !process.env.E2E_DEVICES || process.env.E2E_DEVICES.split(",").includes(d.key));

// ── the build and the stack ─────────────────────────────────────────────────────────────────────────────────────────
const ENV = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: DB_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: "fixture-anon-not-a-key", GT3_DIST_DIR: DIST, NEXT_TELEMETRY_DISABLED: "1" };
delete ENV.SUPABASE_SERVICE_ROLE_KEY;
if (!process.env.E2E_NO_BUILD || !existsSync(`${DIST}/BUILD_ID`)) {
  const tsconfig = readFileSync("tsconfig.json", "utf8");
  const b = spawnSync(process.execPath, [require.resolve("next/dist/bin/next"), "build"], { env: ENV, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
  writeFileSync("tsconfig.json", tsconfig);
  if (b.status !== 0) { console.log(String(b.stderr).slice(-2000)); process.exit(1); }
}
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
const userObject = { id: OWNER.id, aud: "authenticated", role: "authenticated", email: OWNER.email, email_confirmed_at: new Date().toISOString(), app_metadata: { provider: "email", providers: ["email"] }, user_metadata: { full_name: OWNER.name }, factors: [], created_at: new Date(Date.now() - 864e5 * 200).toISOString() };
// Not a credential: an unsigned token for a made-up account, read only by the stand-in in this process.
const token = `${b64({ alg: "none", typ: "JWT" })}.${b64({ sub: OWNER.id, role: "authenticated", aud: "authenticated", email: OWNER.email, exp, aal: "aal2", amr: [{ method: "totp", timestamp: exp - 3600 }], session_id: "fixture" })}.fixture`;
const session = () => ({ access_token: token, refresh_token: "fixture-refresh", expires_in: 6 * 3600, expires_at: exp, token_type: "bearer", user: userObject });
const fb = await startFakebase({ port: DB_PORT, signedOut: process.env.E2E_SIGNED_OUT !== "0", user: { id: OWNER.id, email: OWNER.email, object: userObject, session }, seed: async (db) => {
  await seedConsoleWorld(db);
  await db.exec(`grant usage on schema auth to anon, authenticated`);   // Supabase's own grant (see smoke.console)
} });
const db = fb.db;
const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-p", String(PORT)], { env: ENV, stdio: ["ignore", "pipe", "pipe"], detached: true });
const kill = () => { try { process.kill(-server.pid, "SIGKILL"); } catch { /* gone */ } };
process.on("exit", kill);
for (let i = 0, up = false; i < 80 && !up; i++) { await sleep(500); try { up = (await fetch(`${BASE}/privacy`)).status < 500; } catch { /* not yet */ } }

// The room the run designs in (the first Store room), and the plan it is for: a partnership-shaped one (lib/visionPartner),
// so the link made for it is a PARTNER's link (made shareable — a link shows only plans marked to show; the stand-in world
// marks none).
const room = (await db.query(`select id, name from public.store_layouts order by created_at limit 1`)).rows[0];
const plan = (await db.query(`select p.id, p.name, g.title program from public.vision_plans p join public.vision_programs g on g.id = p.program_id
   where p.deal in ('tbd','partnership','rev_share','license_fee','none') order by (p.layout_id = $1) desc nulls last, p.created_at limit 1`, [room.id])).rows[0];
await db.query(`update public.vision_plans set shareable = true where id = $1`, [plan.id]);

// ── the log ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const log = [];
let pass = 0, fail = 0;
const record = (dev, n, step, ok, saw) => { log.push({ device: dev, n, step, result: ok ? "PASS" : "FAIL", saw }); if (ok) pass++; else fail++; console.log(`${ok ? "  ✓" : "  ✗"} ${dev} · ${String(n).padStart(2, "0")} ${step}${ok ? "" : ` → ${JSON.stringify(saw).slice(0, 2400)}`}`); };

const picture = (page, kind) => page.evaluate((k) => {
  const c = document.createElement("canvas"); c.width = 1200; c.height = 800; const g = c.getContext("2d");
  const sky = g.createLinearGradient(0, 0, 0, 800); sky.addColorStop(0, "#d9d2c3"); sky.addColorStop(1, "#8d8577"); g.fillStyle = sky; g.fillRect(0, 0, 1200, 800);
  g.fillStyle = "#6f675a"; g.beginPath(); g.moveTo(0, 800); g.lineTo(300, 520); g.lineTo(900, 520); g.lineTo(1200, 800); g.fill();
  g.fillStyle = "#b9b1a2"; g.fillRect(300, 160, 600, 360); g.strokeStyle = "#4d473e"; g.lineWidth = 6; g.strokeRect(300, 160, 600, 360);
  g.fillStyle = "rgba(0,0,0,.55)"; g.fillRect(0, 0, 1200, 64); g.fillStyle = "#fff"; g.font = "bold 34px sans-serif"; g.fillText(`STAND-IN ${k} — not a real site`, 24, 44);
  return c.toDataURL("image/png");
}, kind).then((u) => Buffer.from(u.split(",")[1], "base64"));

const SIGN_APPROVED = "MOVE FUEL RECOVER", SIGN_INTERNAL = "INTERNAL DRAFT NOT FOR PARTNERS";
const browser = await chromium.launch(existsSync(CHROME) ? { executablePath: CHROME } : {});
try {
  for (const d of DEVICES) {
    const ctxOpts = { viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.dpr, isMobile: d.mobile, hasTouch: d.mobile, userAgent: d.ua, reducedMotion: "reduce", bypassCSP: true };
    const ctx = await browser.newContext(ctxOpts);
    await ctx.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); localStorage.setItem("gt3-guide-seen", "1"); sessionStorage.setItem("gt3-splash-shown", "1"); } catch { /* */ } }, ["sb-127-auth-token", JSON.stringify(session())]);
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message.slice(0, 200)));
    page.on("dialog", (dl) => void dl.dismiss());
    let n = 0;
    const shot = async (name) => { await page.waitForTimeout(700); await page.screenshot({ path: `${OUT}/${d.key}-${String(n).padStart(2, "0")}-${name}.png` }).catch(() => {}); };
    const step = async (name, fn) => {
      n++;
      let ok = false, saw = null;
      try { const r = await fn(); ok = r?.ok !== false; saw = r?.saw ?? r ?? null; } catch (e) { saw = String(e?.message ?? e).split("\n").filter((l) => l.trim()).slice(0, 14).join(" | ").slice(0, 2400); }
      record(d.key, n, name, ok, saw);
      await shot(name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48));
      return ok;
    };
    const ds = page.locator(".ds");
    const btn = (name, scope = ds) => scope.getByRole("button", { name, exact: true }).filter({ visible: true }).first();
    // A tap as a person makes it: the control scrolled to the middle of the screen first (clear of a phone's tab bar).
    const tap = async (loc) => { await loc.evaluate((e) => e.scrollIntoView({ block: "center" })).catch(() => {}); await loc.click({ timeout: 8000 }); await page.waitForTimeout(600); };
    const press = (name, scope = ds) => tap(btn(name, scope));
    const choose = async (group, name) => { await ds.getByRole("radiogroup", { name: group }).getByRole("radio", { name, exact: true }).click({ timeout: 8000 }); await page.waitForTimeout(500); };
    const msg = () => ds.locator(".ds-msg").first().innerText().catch(() => "");
    const head = async () => (/revision ([0-9a-f]{8})/.exec(await ds.locator(".ds-bar").innerText()) ?? [])[1] ?? null;
    const tab = async (name) => { await page.getByRole("radiogroup", { name: "The vision" }).getByRole("radio", { name, exact: true }).click({ timeout: 10000 }); await page.waitForTimeout(800); };
    /** Open the studio as a person does: the vision, The store (a phone opens it full screen: Done), the studio, the design. */
    const openStudio = async () => {
      await page.goto(`${BASE}/vision`, { waitUntil: "load" }); await page.waitForSelector(".vz-board", { timeout: 20000 });
      await tab("The store");
      const done = page.getByRole("button", { name: "Done — back to the vision" });
      if (await done.isVisible().catch(() => false)) { await done.click(); await page.waitForTimeout(600); }
      await page.getByRole("button", { name: "Open the design studio", exact: true }).click({ timeout: 10000 });
      await page.waitForSelector(".ds", { timeout: 10000 });
      await page.waitForSelector(".ds-work, .ds p", { timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(800);
    };
    const reload = async () => { await openStudio(); await page.waitForSelector(".ds-work", { timeout: 15000 }); await ds.scrollIntoViewIfNeeded(); };
    const signText = () => page.evaluate(() => [...document.querySelectorAll(".ds-signs text")].map((t) => t.textContent));
    const objects = async () => { await choose("Studio view", "Plan"); await page.waitForTimeout(500); return page.locator(".ds .vz-plan .it").count(); };

    // 1 · a design from the room, saved; it survives a reload
    let r1 = null;
    await step("Create a design from a Store layout", async () => {
      await openStudio();
      const before = await ds.locator("select").nth(1).locator("option").count().catch(() => 0);
      await press("New design from this room"); await page.waitForSelector(".ds-work", { timeout: 15000 });
      r1 = await head();
      return { ok: !!r1 && /Saved/.test(await ds.locator(".ds-bar").innerText()), saw: { r1, before } };
    });
    await step("Reload: the design and its first revision are there", async () => { await reload(); return { ok: (await head()) === r1, saw: await head() }; });

    // 2 · a reference photo
    const refLabel = `The space today (${d.key} stand-in)`;
    await step("Attach a reference photo (actual)", async () => {
      await choose("Studio panel", "References");
      await ds.getByLabel("What it is").selectOption("photo"); await ds.getByLabel("Provenance").selectOption("actual"); await ds.getByLabel("Label").fill(refLabel);
      await ds.locator("input[type=file]").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: await picture(page, "PHOTO") });
      await page.waitForFunction((l) => [...document.querySelectorAll(".ds-thumb figcaption")].some((f) => f.textContent.includes(l)), refLabel, { timeout: 15000 });
      return { saw: await ds.locator(".ds-thumb figcaption").allInnerTexts() };
    });

    // 3 · object edits on the plan: add, move, rotate, resize, remove
    let count0 = 0;
    await step("Edit objects: add, move, rotate, resize", async () => {
      count0 = await objects();
      await choose("Studio panel", "Edit");
      await ds.getByLabel("Add a fixture").selectOption("lounge"); await press("Add");
      const insp = ds.locator(".ds-insp");
      const name = await insp.locator("h3").first().innerText();
      await insp.getByLabel("Across (in)").fill("150"); await insp.getByLabel("Across (in)").blur(); await page.waitForTimeout(400);
      await press("↻ 90°");
      await insp.getByLabel("Wide (in)").fill("60"); await insp.getByLabel("Wide (in)").blur(); await page.waitForTimeout(400);
      const text = await insp.innerText();
      const across = await insp.getByLabel("Across (in)").inputValue(), wide = await insp.getByLabel("Wide (in)").inputValue();
      const c1 = await page.locator(".ds .vz-plan .it").count();
      return { ok: /lounge/i.test(name) && across === "150" && wide === "60" && /Turned 90°/.test(text) && c1 === count0 + 1, saw: { name, across, wide, turned: /Turned 90°/.test(text), count0, c1 } };
    });
    await step("Edit objects: remove one (picked on the plan)", async () => {
      await press("Done");
      await tap(page.locator(".ds .vz-plan .it").first());
      const picked = await ds.locator(".ds-insp h3").first().innerText();
      await press("Remove");
      const c = await page.locator(".ds .vz-plan .it").count();
      return { ok: c === count0, saw: { picked, count0, now: c, said: await msg() } };
    });
    await step("Undo brings the removed object back; redo takes it out again", async () => {
      await press("Undo"); const a = await page.locator(".ds .vz-plan .it").count();
      await press("Redo"); const b = await page.locator(".ds .vz-plan .it").count();
      return { ok: a === count0 + 1 && b === count0, saw: { afterUndo: a, afterRedo: b } };
    });

    // 4 · the sign, and undo/redo on it
    await step("Edit the sign's text; undo and redo it", async () => {
      await choose("Studio panel", "Signs");
      const f = ds.locator("fieldset").first().getByLabel("Text");
      await f.fill(SIGN_APPROVED); await f.blur(); await page.waitForTimeout(500);
      await choose("Studio view", "3D");
      const a = await signText(); await press("Undo"); const b = await signText(); await press("Redo"); const c = await signText();
      return { ok: a.includes(SIGN_APPROVED) && !b.includes(SIGN_APPROVED) && c.includes(SIGN_APPROVED), saw: { a, b, c } };
    });

    // 5 · save, reload, state survives
    let r2 = null, count2 = 0;
    await step("Save revision 2", async () => {
      await choose("Studio panel", "Revisions"); await ds.getByLabel("Note for the next save").fill("Lounge, sign");
      await press("Save revision"); await page.waitForTimeout(1200); r2 = await head();
      count2 = await objects();
      return { ok: !!r2 && r2 !== r1 && /Saved/.test(await ds.locator(".ds-bar").innerText()), saw: { r1, r2 } };
    });
    await step("Reload: revision 2, its sign, its objects and the reference survive", async () => {
      await reload(); await choose("Studio view", "3D");
      const s = await signText(); const c = await objects(); await choose("Studio panel", "References");
      const refs = await ds.locator(".ds-thumb figcaption").allInnerTexts();
      return { ok: (await head()) === r2 && s.includes(SIGN_APPROVED) && c === count2 && refs.some((t) => t.includes(refLabel)), saw: { head: await head(), s, c, count2 } };
    });

    // 6 · restore an older revision, and back
    await step("Restore revision 1 (the newer one kept); reload confirms", async () => {
      await choose("Studio panel", "Revisions");
      await tap(ds.locator(".ds-row", { hasText: r1 }).getByRole("button", { name: "Restore" })); await page.waitForTimeout(1200);
      await reload(); await choose("Studio view", "3D");
      const s = await signText(); await choose("Studio panel", "Revisions");
      const rows = await ds.locator(".ds-row").count();
      return { ok: (await head()) === r1 && !s.includes(SIGN_APPROVED) && rows >= 2, saw: { head: await head(), s, rows } };
    });
    await step("Restore revision 2 again", async () => {
      await tap(ds.locator(".ds-row", { hasText: r2 }).getByRole("button", { name: "Restore" })); await page.waitForTimeout(1200);
      await reload();
      return { ok: (await head()) === r2, saw: await head() };
    });

    // 7 · compare: revision against revision, photo against design
    await step("Compare revision 1 with revision 2 (slider and what changed)", async () => {
      await choose("Studio view", "Compare"); await page.waitForTimeout(800);
      const full = (await db.query(`select hash from public.design_revisions where left(hash, 8) = $1`, [r1])).rows[0].hash;
      await ds.getByLabel("Before").selectOption(`rev:${full}`);
      await page.waitForTimeout(1200);
      const diff = await ds.locator(".ds-diff").innerText();
      await ds.locator(".ds-cmp-range").fill("35");
      return { ok: /sign/i.test(diff) && /Lounge|Added/i.test(diff), saw: diff.slice(0, 300) };
    });
    await step("Compare the reference photo with the design", async () => {
      const opt = await ds.getByLabel("Before").locator("option", { hasText: refLabel }).getAttribute("value");
      await ds.getByLabel("Before").selectOption(opt); await page.waitForTimeout(1200);
      return { ok: (await ds.locator(".ds-cmp-tag.l").innerText()).includes("The space today") && (await page.locator(".ds-cmp-frame img").count()) > 0 };
    });

    // 8 · a partner link made BEFORE the design is published (so republishing is what brings it)
    let linkToken = null;
    const linkLabel = `Partner e2e ${d.key}`;
    await step("Make a partner link in the Links studio (plan ticked)", async () => {
      await tab("Links");
      const studio = page.locator("[aria-label='Make a link']");
      await studio.getByLabel("Who it's for", { exact: true }).fill(linkLabel);
      await tap(studio.getByRole("radio", { name: "A partner", exact: true }));
      const exactly = (t) => new RegExp(`^\\s*${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);
      await studio.locator("label.prod-toggle").filter({ hasText: exactly(plan.program) }).first().locator("input").check();
      await page.waitForTimeout(400);
      // the plan, under "Which plans it shows" (its label can read the same as its program's: the last one is the plan's)
      await studio.locator("label.prod-toggle").filter({ hasText: exactly(plan.name) }).last().locator("input").check();
      await press("Review what it sends", studio); await page.waitForTimeout(2000);
      // Any finding that needs confirming is confirmed, as the owner would after reading it.
      for (const c of await studio.locator("input[type=checkbox]:not(:checked)").all()) await c.check().catch(() => {});
      await press("Preview it", studio); await press("Ready to share", studio); await page.waitForTimeout(1500);
      await press("Create the link", studio); await page.waitForSelector("[aria-label='Link made']", { timeout: 15000 });
      linkToken = (await db.query(`select token from public.vision_shares where label = $1 order by created_at desc limit 1`, [linkLabel])).rows[0]?.token ?? null;
      const sh = (await db.query(`select plan_ids from public.vision_shares where token = $1`, [linkToken])).rows[0];
      return { ok: !!linkToken && (sh?.plan_ids ?? []).includes(plan.id), saw: { made: await page.locator("[aria-label='Link made'] b").innerText(), token: !!linkToken, plan: plan.name, plan_ids: sh?.plan_ids } };
    });

    // 9 · approve and publish revision 2 into the plan
    let r3 = null;
    await step("Make a picture of revision 2, approve it, publish it to the plan", async () => {
      await reload(); await choose("Studio view", "3D"); await page.waitForTimeout(1500);
      await press("Make a picture of this revision"); await page.waitForTimeout(1500);
      await choose("Studio panel", "Publish");
      const sel = ds.getByLabel("The plan it is for");
      if ((await sel.inputValue()) !== plan.id) { await sel.selectOption(plan.id); await page.waitForTimeout(1500); }
      await press("Approve this revision"); await page.waitForTimeout(1200);
      await press("Publish to the plan"); await page.getByRole("button", { name: "Publish", exact: true }).last().click({ timeout: 8000 }); await page.waitForTimeout(2000);
      const says = await ds.locator(".ds-panel").innerText();
      return { ok: /published/i.test(await ds.locator(".ds-bar .k-tag").innerText()) && says.includes(`Revision ${r2} is the plan's picture`), saw: says.slice(0, 300) };
    });
    await step("Reload: approved and published survive", async () => { await reload(); return { ok: /published/i.test(await ds.locator(".ds-bar .k-tag").innerText()), saw: await ds.locator(".ds-bar").innerText() }; });

    // 10 · an unapproved later edit, saved
    await step("A later edit (internal sign text), saved, NOT approved", async () => {
      await choose("Studio panel", "Signs");
      const f = ds.locator("fieldset").first().getByLabel("Text"); await f.fill(SIGN_INTERNAL); await f.blur(); await page.waitForTimeout(400);
      await press("Save revision"); await page.waitForTimeout(1200); r3 = await head();
      await choose("Studio panel", "Publish");
      const says = await ds.locator(".ds-panel").innerText();
      return { ok: !!r3 && r3 !== r2 && /stay inside GT3/.test(says), saw: { r3, says: says.slice(0, 300) } };
    });

    // 11 · signed out: the link, before and after it is republished; then turned off
    const anon = await browser.newContext(ctxOpts);
    const guest = await anon.newPage();
    const sent = async () => {
      const resp = guest.waitForResponse((r) => /\/rest\/v1\/rpc\/vision_shared/.test(r.url()), { timeout: 20000 });
      await guest.goto("about:blank"); await guest.goto(`${BASE}/present#${linkToken}`, { waitUntil: "load" });
      const r = await resp; const j = await r.json().catch(() => null);
      await guest.waitForTimeout(1500);
      return { status: r.status(), j };
    };
    // This run's own design's pictures (another device's run designs for the same plan: its picture is its own design's).
    const studioPics = (j) => (j?.plans ?? []).find((p) => p.id === plan.id)?.images?.filter((i) => /studio design/.test(i.label) && (i.label.includes(r2) || i.label.includes(r3 ?? "—"))) ?? [];
    const gshot = async (name) => { await guest.screenshot({ path: `${OUT}/${d.key}-${String(n).padStart(2, "0")}-${name}.png` }).catch(() => {}); };
    await step("Signed out: the link (not yet republished) shows no studio picture", async () => {
      const { status, j } = await sent(); await gshot("signed-out-before-republish");
      return { ok: status === 200 && !!j && studioPics(j).length === 0 && !JSON.stringify(j).includes(SIGN_INTERNAL), saw: { status, pics: studioPics(j).length } };
    });
    await step("Owner republishes the link (Review and share the changes)", async () => {
      await page.goto(`${BASE}/vision`, { waitUntil: "load" }); await page.waitForSelector(".vz-board", { timeout: 20000 }); await tab("Links");
      const row = page.locator("li, .k-row, [class*=row]", { hasText: linkLabel }).first();
      await page.waitForTimeout(2500);
      if (!(await page.getByRole("button", { name: "Review and share the changes" }).count())) return { ok: false, saw: { failures: fb.failures.slice(-4), text: (await page.locator(".vz").last().innerText()).slice(-1200) } };
      await page.getByRole("button", { name: "Review and share the changes" }).first().waitFor({ timeout: 15000 }); await tap(page.getByRole("button", { name: "Review and share the changes" }).first()); await page.waitForTimeout(2500);
      const conf = page.getByRole("button", { name: /^(Share|Publish|Share the changes|Share them)/ }).last();
      if (await conf.isVisible().catch(() => false)) { await conf.click().catch(() => {}); await page.waitForTimeout(2000); }
      const rev = (await db.query(`select revision from public.vision_shares where label = $1 order by created_at desc limit 1`, [linkLabel])).rows[0]?.revision;
      return { ok: rev >= 2, saw: { revision: rev, row: (await row.innerText().catch(() => "")).slice(0, 160) } };
    });
    await step("Signed out: the republished link shows the APPROVED picture and its sign text, not the later edit", async () => {
      const { status, j } = await sent();
      const pics = studioPics(j), text = JSON.stringify(j ?? {});
      // through the slides to "What it could look like"
      for (let k = 0; k < 14 && !(await guest.locator(".vp-pic img").count()); k++) { await guest.keyboard.press("ArrowRight"); await guest.waitForTimeout(700); }
      const shown = await guest.locator(".vp-pics figcaption").allInnerTexts().catch(() => []);
      await gshot("signed-out-approved-picture");
      return { ok: status === 200 && pics.length === 1 && pics[0].label.includes(r2) && (pics[0].caption ?? "").includes(SIGN_APPROVED) && !text.includes(SIGN_INTERNAL) && !text.includes(r3) && shown.some((t) => t.includes(SIGN_APPROVED) && t.includes(r2)),
        saw: { pics: pics.map((p) => ({ label: p.label, caption: p.caption })), onScreen: shown } };
    });
    await step("Owner turns the link off", async () => {
      await page.goto(`${BASE}/vision`, { waitUntil: "load" }); await page.waitForSelector(".vz-board", { timeout: 20000 }); await tab("Links");
      await page.locator(".k-rows > *").filter({ hasText: linkLabel }).first().waitFor({ timeout: 15000 });
      const offBtn = page.locator(".k-rows > *").filter({ hasText: linkLabel }).first().getByRole("button", { name: "Turn off", exact: true });
      await tap(offBtn); await page.getByRole("button", { name: "Turn it off", exact: true }).click({ timeout: 8000 }); await page.waitForTimeout(1500);
      const off = (await db.query(`select revoked_at from public.vision_shares where label = $1`, [linkLabel])).rows[0]?.revoked_at;
      return { ok: !!off, saw: { revoked_at: off } };
    });
    await step("Signed out: the turned-off link is refused", async () => {
      const { status, j } = await sent(); const words = await guest.locator("body").innerText();
      await gshot("signed-out-refused");
      return { ok: (j === null || !j?.plans) && !JSON.stringify(j ?? {}).includes(SIGN_APPROVED) && /isn.t live|not live|turned off|no longer/i.test(words), saw: { status, j: JSON.stringify(j).slice(0, 160), words: words.slice(0, 160) } };
    });
    await anon.close();
    record(d.key, ++n, "No error on the page during the run", errors.length === 0, errors.slice(0, 3));
    await ctx.close();
  }
} finally {
  if (process.env.E2E_DEBUG) console.log(JSON.stringify(fb.failures.slice(0, 10), null, 1), fb.calls.slice(0, 40).map((c) => `${c.method} ${c.path}`));
  await browser.close(); kill(); await fb.close();
  writeFileSync(`${OUT}/e2e-log.json`, JSON.stringify(log, null, 1));
  writeFileSync(`${OUT}/e2e-log.md`, ["# Design Studio — end-to-end run", "", `Run ${new Date().toISOString()} · stand-in Supabase (every migration through 0481, signed-out as anon) · next start (production build) · Playwright`, "", "| Device | # | Step | Result | Saw |", "|---|---|---|---|---|",
    ...log.map((l) => `| ${l.device} | ${l.n} | ${l.step} | ${l.result} | ${JSON.stringify(l.saw ?? "").replace(/\|/g, "\\|").slice(0, 300)} |`), "", `**${pass} passed, ${fail} failed.**`].join("\n"));
}
console.log(`DESIGN STUDIO END TO END: ${pass} passed, ${fail} failed · ${OUT}/`);
process.exit(fail ? 1 : 0);
