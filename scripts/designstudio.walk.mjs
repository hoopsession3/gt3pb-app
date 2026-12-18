// THE DESIGN STUDIO, WALKED (2026-12-16). A CONSOLE_AFTER walk-through for smoke:console, on the stand-in database
// (scripts/fixtures/fakebase — every migration, 0481 included, under the owner's own row security): it does what an owner
// does in the studio, through the screen, and checks each result — start a design from The store's room, attach a
// customer photo (actual) and a floor-plan sketch (conceptual), edit a sign and the menu, an edit in plain words the
// rules can do and one they can't (the governed door answers "paused"), undo and redo, save, make a picture, change the
// light and save again (the first picture now outdated), compare before and after, approve and publish to the plan.
//
//   npm run designstudio:walk                     # builds against the stand-in (or CONSOLE_NO_BUILD=1 to reuse it)
//   DS_SHOTS=<dir> npm run designstudio:walk      # the studio's pictures written there too
//
// Every picture in it is drawn here, labelled a stand-in; nothing is a real site or a real customer's photo.
import { mkdirSync } from "node:fs";

export default async function walk({ page, device: d, visit: v, ok, out }) {
  if (v.key !== "vision-design-studio") return;
  const dir = process.env.DS_SHOTS || out; mkdirSync(dir, { recursive: true });
  const tag = (s) => `${d.key} · design studio · ${s}`;
  const ds = page.locator(".ds");
  const button = (name) => ds.getByRole("button", { name, exact: true }).first();
  const press = async (name) => { await button(name).click({ timeout: 5000 }); await page.waitForTimeout(500); };
  const choose = async (group, name) => { await ds.getByRole("radiogroup", { name: group }).getByRole("radio", { name, exact: true }).click({ timeout: 5000 }); await page.waitForTimeout(500); };
  const settle = (ms = 900) => page.waitForTimeout(ms);
  const msg = () => ds.locator(".ds-msg").first().innerText().catch(() => "");
  const shot = async (name) => { await ds.scrollIntoViewIfNeeded(); await settle(1200); await ds.screenshot({ path: `${dir}/${name}.png` }); };
  // A stand-in picture, drawn in the page (a plain room in perspective, or a plan sketch), labelled as one.
  const picture = (kind) => page.evaluate((k) => {
    const c = document.createElement("canvas"); c.width = 1200; c.height = 800; const g = c.getContext("2d");
    if (k === "photo") {
      const sky = g.createLinearGradient(0, 0, 0, 800); sky.addColorStop(0, "#d9d2c3"); sky.addColorStop(1, "#8d8577"); g.fillStyle = sky; g.fillRect(0, 0, 1200, 800);
      g.fillStyle = "#6f675a"; g.beginPath(); g.moveTo(0, 800); g.lineTo(300, 520); g.lineTo(900, 520); g.lineTo(1200, 800); g.fill();
      g.fillStyle = "#b9b1a2"; g.fillRect(300, 160, 600, 360); g.fillStyle = "#e8e2d4"; g.fillRect(380, 220, 180, 220); g.fillRect(640, 220, 180, 220);
      g.strokeStyle = "#4d473e"; g.lineWidth = 6; g.strokeRect(300, 160, 600, 360);
    } else {
      g.fillStyle = "#f4f1ea"; g.fillRect(0, 0, 1200, 800); g.strokeStyle = "#2a2820"; g.lineWidth = 8; g.strokeRect(120, 100, 960, 600);
      g.lineWidth = 3; g.strokeRect(200, 160, 420, 90); g.strokeRect(820, 500, 160, 160); g.beginPath(); g.arc(600, 700, 70, Math.PI, 0); g.stroke();
      g.font = "28px sans-serif"; g.fillStyle = "#2a2820"; g.fillText("counter", 330, 215); g.fillText("door", 570, 680);
    }
    g.fillStyle = "rgba(0,0,0,.55)"; g.fillRect(0, 0, 1200, 64); g.fillStyle = "#fff"; g.font = "bold 34px sans-serif";
    g.fillText(k === "photo" ? "STAND-IN PHOTO — not a real site" : "STAND-IN FLOOR PLAN SKETCH — not measured", 24, 44);
    return c.toDataURL("image/png");
  }, kind).then((u) => Buffer.from(u.split(",")[1], "base64"));

  // 1 · a design from the room
  if (!(await page.$(".ds-work"))) { await press("New design from this room"); await page.waitForSelector(".ds-work", { timeout: 10000 }).catch(() => {}); }
  ok(tag("a design starts from The store's room as its first saved revision"), !!(await page.$(".ds-work")) && /Saved · revision [0-9a-f]{8}/.test(await ds.innerText()));

  // 2 · references, each with its provenance
  await choose("Studio panel", "References");
  const attach = async (role, prov, label, kind) => {
    await ds.locator("select").filter({ has: page.locator("option", { hasText: "Customer photo" }) }).first().selectOption(role);
    await ds.locator("select").filter({ has: page.locator("option", { hasText: "Conceptual" }) }).last().selectOption(prov);
    await ds.getByLabel("Label").fill(label);
    await ds.locator("input[type=file]").setInputFiles({ name: `${kind}.png`, mimeType: "image/png", buffer: await picture(kind) });
    await page.waitForFunction((l) => [...document.querySelectorAll(".ds-thumb figcaption")].some((f) => f.textContent.includes(l)), label, { timeout: 10000 }).catch(() => {});
  };
  await attach("photo", "actual", "The space today (stand-in)", "photo");
  await attach("floor_plan", "conceptual", "Plan sketch (stand-in)", "plan");
  const refs = await ds.locator(".ds-thumb figcaption").allInnerTexts();
  ok(tag("a customer photo (actual) and a floor-plan sketch (conceptual) attached, each labelled"), refs.some((t) => /Actual.*Customer photo/i.test(t)) && refs.some((t) => /Conceptual.*Floor plan/i.test(t)), refs);
  await shot("4-references-provenance");

  // 3 · signs and menu text: words over the picture, edited as text
  await choose("Studio panel", "Signs");
  const main = ds.locator("fieldset").first().getByLabel("Text");
  await main.fill("GT3 PERFORMANCE BAR"); await ds.locator("fieldset").first().getByLabel("Tagline").fill("Move. Fuel. Recover."); await ds.locator("fieldset").first().getByLabel("Tagline").blur(); await settle(400);
  if (!(await ds.locator("legend", { hasText: "Menu board" }).count())) await press("Add a menu board");
  const lines = ds.locator("textarea").first();
  await lines.fill("RISE · cold brew · $6\nNitro cold brew · $7\nBone broth · $7\nGrab-and-go bottles · $8"); await lines.blur(); await settle(400);
  const overlay = await page.evaluate(() => [...document.querySelectorAll(".ds-signs text")].map((t) => t.textContent));
  ok(tag("the sign and menu lines are vector text over the view"), overlay.includes("Move. Fuel. Recover.") && overlay.includes("Nitro cold brew · $7"), overlay);

  // 4 · plain words: the rules, and the governed door (paused)
  await choose("Studio panel", "Edit");
  const words = ds.getByLabel("Say what to change");
  await words.fill("make the lighting warmer"); await press("Apply");
  ok(tag("'make the lighting warmer' is done by the rules"), /Done: warmer light/.test(await msg()), await msg());
  await words.fill("make it feel like a forest retreat"); await press("Apply"); await settle(1500);
  const paused = await msg();
  ok(tag("what the rules can't do goes to the governed door, which says paused — nothing changed"), /paused/i.test(paused), paused);
  await shot("6-natural-language-paused");
  // undo and redo
  const warm = () => ds.getByText(/Warmth · \d+ K/).first().innerText();
  const w0 = await warm(); await press("Undo"); const w1 = await warm(); await press("Redo"); const w2 = await warm();
  ok(tag("undo takes the warmer light back; redo puts it back"), w0 !== w1 && w2 === w0, [w0, w1, w2]);
  // object manipulation: add a fixture (it is picked, in the inspector), turn it, then take it out with Undo
  await choose("Studio view", "Plan"); await settle(800);
  const n0 = await page.locator(".ds .vz-plan .it").count();
  await ds.getByLabel("Add a fixture").selectOption("lounge"); await press("Add");
  const picked = await ds.locator(".ds-insp h3").first().innerText().catch(() => "");
  await press("↻ 90°");
  const turned = /Turned 90°/.test(await ds.locator(".ds-insp").innerText());
  const n1 = await page.locator(".ds .vz-plan .it").count();
  await press("Undo"); await press("Undo"); await settle(400);
  const n2 = await page.locator(".ds .vz-plan .it").count();
  ok(tag("a fixture added to the plan opens in the inspector, turns, and two undos take it out"), /Lounge/i.test(picked) && turned && n1 === n0 + 1 && n2 === n0, { picked, turned, n0, n1, n2 });

  // 5 · save, picture, change, save again: the first picture is outdated
  await choose("Studio view", "3D"); await settle(1500);
  await ds.getByLabel("Note for the next save").fill("Signs, menu, warmer light").catch(() => {});
  await press("Save revision"); await settle(1200);
  await press("Make a picture of this revision"); await settle(1500);
  await shot("1-studio-3d-signs");
  await choose("Studio panel", "Edit"); await ds.getByLabel("Say what to change").fill("make the lighting brighter"); await press("Apply");
  await press("Save revision"); await settle(1200);
  await choose("Studio panel", "Revisions"); await settle(600);
  const tags = await ds.locator(".ds-thumb figcaption").allInnerTexts();
  ok(tag("the picture of the earlier revision is marked outdated after the design changed"), tags.some((t) => /Outdated/i.test(t)), tags);
  const revs = await ds.locator(".ds-row").count();
  ok(tag("revisions are kept: three saved (start, signs, light)"), revs >= 3, revs);
  await shot("3-revisions-outdated-picture");

  // 6 · compare: the customer's photo against the design; then revision against revision
  await choose("Studio view", "Compare"); await settle(1500);
  const sl = ds.locator(".ds-cmp-range"); await sl.fill("42").catch(() => {});
  ok(tag("before-and-after: the customer's photo against the design, on a slider"), (await ds.locator(".ds-cmp-tag.l").innerText()).includes("The space today") && !!(await page.$(".ds-cmp-frame canvas")));
  await shot("2-compare-photo-vs-design");
  const before = ds.getByLabel("Before");
  const firstRev = await before.locator("option").filter({ hasText: /^Revision/ }).last().getAttribute("value");
  await before.selectOption(firstRev); await settle(1500);
  const diff = await ds.locator(".ds-diff").innerText().catch(() => "");
  ok(tag("revision against revision says what changed"), /Lighting|sign|Turned|turned/i.test(diff), diff);
  await shot("5-compare-revisions");

  // 7 · approve and publish into the Deal Room (the plan's picture; a link shows it once republished)
  await choose("Studio view", "3D"); await settle(1200);
  await press("Make a picture of this revision"); await settle(1500);
  await choose("Studio panel", "Publish"); await settle(600);
  const planSel = ds.getByLabel("The plan it is for");
  if (!(await planSel.inputValue())) { const v1 = await planSel.locator("option").nth(1).getAttribute("value"); await planSel.selectOption(v1); await settle(1200); }
  await press("Approve this revision"); await settle(1200);
  ok(tag("the head revision is approved"), /^approved$/i.test(await ds.locator(".ds-bar .k-tag").innerText()), await ds.locator(".ds-bar .k-tag").innerText());
  await press("Publish to the plan"); await page.getByRole("button", { name: "Publish", exact: true }).last().click({ timeout: 5000 }).catch(() => {}); await settle(1500);
  const state = await ds.locator(".ds-bar .k-tag").innerText();
  const says = await ds.locator(".ds-panel").innerText();
  ok(tag("published to the plan, and it says a link shows it only after it is republished"), /^published$/i.test(state) && /published again/.test(says), { state, says: says.slice(0, 300) });
  await shot("7-approved-published");
}
