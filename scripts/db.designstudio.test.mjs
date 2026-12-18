// 0481 — THE DESIGN STUDIO: DESIGNS, REVISIONS, REFERENCES, RENDERS AND APPROVALS (in Postgres: PGlite with every
// migration, through the real grants and policies). DRAFT and HELD: applied here only. Also proves the studio's way out:
// an approved revision's picture reaches a Deal Room link only through 0478's plan pictures and 0472's republish. Proves: owners and admins only, nothing signed out; one business can't
// read, chain onto or render another's design; a revision is never edited and is deleted only with its design; a
// render's revision must exist (in the same design and business); a concept render says how it was made; the head
// names a real revision; a second run changes nothing.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { fullSchema } from "./fixtures/schema.full.mjs";
import { loadTs } from "./search.read.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SQL = readFileSync(join(ROOT, "supabase/migrations/0481_design_studio.sql"), "utf8");
const DM = loadTs("lib/designStudio/model.ts"), PUB = loadTs("lib/designStudio/publish.ts"), REFS = loadTs("lib/designStudio/references.ts");
// tiny real images (0478's test's): a 96×64 PNG and WebP; an 8×8 PNG (too small); an HTML file claiming to be a PNG
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAjklEQVR4Xu3SMRHAIADAwFIlDPifkYcCWLJ+JOR+7DU/3fvNeWeQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQgiqEUQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQgiqEUQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQgiqEUQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQ57FwF8qlf51QAAAABJRU5ErkJggg==";
const WEBP = "data:image/webp;base64,UklGRlIAAABXRUJQVlA4IEYAAAAwBACdASpgAEAAPm02mUmkIyKhIWgAgA2JaQB2AAAYV2bNmzZs2bNmzRAA/vA4Q//G83mta3//9cB/84D/5wH8rAAAAAAA";
const TINY = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFklEQVR4XmPcoaLAgA0wYRVlYBikEgDKiAEMw9C4FgAAAABJRU5ErkJggg==";
const FAKE = "data:image/png;base64," + Buffer.from("<html><script>alert(1)</script></html>").toString("base64");
let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → ${JSON.stringify(got)?.slice(0, 400)}` : "")); } };
const T1 = "00000000-0000-0000-0000-000000000001", T2 = "0c46e000-0000-4000-8000-0000000000b2";
const OWNER = "0d5e0000-0000-4000-8000-0000000000a1", ADMIN = "0d5e0000-0000-4000-8000-0000000000a2", CREW = "0d5e0000-0000-4000-8000-0000000000a3", OTHER = "0d5e0000-0000-4000-8000-0000000000a4";

const db = await fullSchema({});
const q = async (s, p) => (await db.query(s, p)).rows, q1 = async (s, p) => (await q(s, p))[0];
// Supabase's own grant (the API roles use auth.uid() in defaults and policies); the fixture leaves it out.
await db.exec(`grant usage on schema auth to anon, authenticated;`);
await db.exec(`create or replace function public.two_step_ok() returns boolean language sql stable as $$ select true $$;`);
await db.exec(`begin; set local gt3.allow_second_tenant = 'on'; insert into public.tenants (id, slug, name) values ('${T2}', 'other-business', 'Other business'); commit;`);
for (const [id, role, t] of [[OWNER, "owner", T1], [ADMIN, "admin", T1], [CREW, "server", T1], [OTHER, "owner", T2]]) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [id, `${role}-${id.slice(-2)}@example.test`]);
  await q(`update public.profiles set role = $2, tenant_id = $3 where id = $1`, [id, role, t]);
}
const as = async (uid, sql, p) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
  try { return (await db.query(sql, p)).rows; } catch (e) { return { error: e.message, code: e.code }; } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
};
const anon = async (sql) => { await db.exec(`set role anon;`); try { return (await db.query(sql)).rows; } catch (e) { return { code: e.code }; } finally { await db.exec(`reset role;`); } };

// A real document and its real hashes, from the app's own model.
const doc0 = DM.emptyDoc({ name: "Illustrative room", width_in: 240, depth_in: 300, ceiling_in: 120, measured: false });
const doc1 = DM.applyOps(doc0, [{ op: "add", object: { id: "counter", kind: "order_counter", label: null, x_in: 120, y_in: 60, rot_deg: 0, w_in: 96, d_in: 30, h_in: 42, material: null, library_ref: null } }]).doc;
const H0 = DM.contentHash(doc0), H1 = DM.contentHash(doc1);
const P = "ab".repeat(32);

// ── who may make a design ──────────────────────────────────────────────────────────────────────────────────────────
const mk = (uid, name = "Café concept") => as(uid, `insert into public.design_documents (name) values ($1) returning id, tenant_id, created_by`, [name]);
const d = await mk(OWNER);
ok("an owner makes a design; its business and author are stamped", !d.error && d[0].tenant_id === T1 && d[0].created_by === OWNER, d);
ok("an admin makes one too", !(await mk(ADMIN)).error);
ok("crew can't", (await mk(CREW)).code === "42501");
ok("crew can't read designs", ((await as(CREW, `select count(*)::int n from public.design_documents`))[0]?.n ?? -1) === 0);
for (const t of ["design_documents", "design_revisions", "design_renders", "design_references", "design_approvals"]) ok(`signed-out people can't read ${t}`, (await anon(`select count(*) from public.${t}`)).code === "42501");
ok("the API role holds no TRUNCATE, TRIGGER or REFERENCES on any of them", (await q1(`select count(*)::int n from information_schema.role_table_grants where table_name like 'design_%' and grantee in ('authenticated','anon') and privilege_type in ('TRUNCATE','TRIGGER','REFERENCES')`)).n === 0);
ok("revisions: authenticated may only select and insert", JSON.stringify((await q(`select privilege_type p from information_schema.role_table_grants where table_name = 'design_revisions' and grantee = 'authenticated' order by 1`)).map((r) => r.p)) === '["INSERT","SELECT"]');
ok("the reporting role holds nothing on them", (await q1(`select count(*)::int n from information_schema.role_table_grants where table_name like 'design_%' and grantee = 'bi_readonly'`)).n === 0);
const D = d[0].id;
const rev = (uid, hash, parent, body = doc0, docId = D) => as(uid, `insert into public.design_revisions (document_id, hash, parent_hash, body, note) values ($1, $2, $3, $4::jsonb, 'n') returning id, tenant_id`, [docId, hash, parent, JSON.stringify(body)]);

// ── revisions: a chain, append-only ────────────────────────────────────────────────────────────────────────────────
const r0 = await rev(OWNER, H0, null);
ok("the first revision is saved", !r0.error, r0);
ok("the next chains to it", !(await rev(OWNER, H1, H0, doc1)).error);
ok("a parent that isn't a revision of this design is refused", !!(await rev(OWNER, "cd".repeat(32), "ef".repeat(32))).error);
ok("the same hash twice in one design is refused", !!(await rev(OWNER, H1, H0, doc1)).error);
ok("a hash that isn't 64 hex is refused", !!(await rev(OWNER, "nothex", null)).error);
ok("a body that isn't a schema-1 document is refused", !!(await rev(OWNER, "12".repeat(32), H1, { hello: "world" })).error);
ok("crew can't add a revision", (await rev(CREW, "34".repeat(32), H1, doc1)).code === "42501");
const upd = await as(OWNER, `update public.design_revisions set note = 'rewritten' where hash = $1`, [H0]);
ok("a revision can't be edited by its owner (no UPDATE grant)", upd.code === "42501", upd);
const sup = await (async () => { try { await q(`update public.design_revisions set body = '{"schema":1}' where hash = $1`, [H0]); return null; } catch (e) { return e.code; } })();
ok("…not even by the database's own role", sup === "PT409", sup);
const del = await (async () => { try { await q(`delete from public.design_revisions where hash = $1`, [H1]); return null; } catch (e) { return e.code; } })();
ok("a revision can't be deleted while its design exists", del === "PT409", del);
ok("the API role can't delete revisions at all", (await as(OWNER, `delete from public.design_revisions where hash = $1`, [H1])).code === "42501");

// ── the head ───────────────────────────────────────────────────────────────────────────────────────────────────────
ok("the head can point at a revision of this design", !(await as(OWNER, `update public.design_documents set head_hash = $1 where id = $2 returning id`, [H1, D])).error);
const badHead = await as(OWNER, `update public.design_documents set head_hash = $1 where id = $2 returning id`, ["99".repeat(32), D]);
ok("…never at a hash that isn't one", !!badHead.error, badHead);
const moveBiz = await as(OWNER, `update public.design_documents set tenant_id = $1 where id = $2 returning id`, [T2, D]);
ok("a design never changes business", !!moveBiz.error, moveBiz);

// ── renders ────────────────────────────────────────────────────────────────────────────────────────────────────────
const render = (uid, hash, kind = "geometric", prov = {}, docId = D) => as(uid, `insert into public.design_renders (document_id, revision_hash, kind, camera, provenance) values ($1, $2, $3, 'hero', $4::jsonb) returning id, tenant_id`, [docId, hash, kind, JSON.stringify(prov)]);
ok("a geometric render of a real revision is kept", !(await render(OWNER, H0)).error);
ok("a render's revision must exist", !!(await render(OWNER, "77".repeat(32))).error);
ok("a concept render without its model and prompt hash is refused", !!(await render(OWNER, H1, "concept", { model: "x" })).error);
const concept = await render(OWNER, H1, "concept", { model: "google/gemini-3-pro-image", prompt_hash: P, source_refs: ["render:geometric"] });
ok("a concept render that says how it was made is kept", !concept.error, concept);
ok("a render can't be edited through the API (no UPDATE grant)", (await as(OWNER, `update public.design_renders set camera = 'entrance' where id = $1`, [concept[0]?.id])).code === "42501");
ok("…nor by the database's own role (PT409)", await (async () => { try { await q(`update public.design_renders set camera = 'entrance' where id = $1`, [concept[0]?.id]); return false; } catch (e) { return e.code === "PT409"; } })());
ok("a kind other than geometric or concept is refused", !!(await render(OWNER, H0, "photo")).error);
// staleRenders agrees with the table: against the head (H1), the H0 render is stale.
{ const rows = await as(OWNER, `select id, revision_hash from public.design_renders where document_id = $1 order by created_at`, [D]);
  const stale = DM.staleRenders(doc1, rows.map((r) => ({ id: r.id, revisionHash: r.revision_hash, kind: "geometric", camera: null, provenance: { model: null, promptHash: null, sourceRefs: [] } })));
  ok("staleRenders over the stored renders: the revision-0 one is stale, the head's isn't", rows.length === 2 && stale.length === 1 && stale[0].revisionHash === H0, { rows, stale }); }

// ── one business can't reach another's ─────────────────────────────────────────────────────────────────────────────
ok("another business's owner sees no designs, revisions or renders here", JSON.stringify(await as(OTHER, `select (select count(*) from public.design_documents)::int a, (select count(*) from public.design_revisions)::int b, (select count(*) from public.design_renders)::int c`)) === '[{"a":0,"b":0,"c":0}]');
const crossRev = await rev(OTHER, "56".repeat(32), H1, doc1);
ok("…can't add a revision to this business's design (even knowing its id and head): the business is in the key", crossRev.code === "23503", crossRev);
const crossRender = await render(OTHER, H1);
ok("…can't hang a render on it (the key again)", crossRender.code === "23503", crossRender);
const crossUpd = await as(OTHER, `update public.design_documents set name = 'taken' where id = $1 returning id`, [D]);
ok("…can't rename it (no row reached)", Array.isArray(crossUpd) && crossUpd.length === 0);
const forged = await as(OTHER, `insert into public.design_documents (tenant_id, name) values ($1, 'forged') returning tenant_id`, [T1]);
ok("…and can't make a design in this business by naming it", !!forged.error || forged[0]?.tenant_id === T2, forged);
const own = await mk(OTHER, "Theirs");
ok("their own design is theirs", !own.error && own[0].tenant_id === T2);
ok("…and this business's owner can't see it", ((await as(OWNER, `select count(*)::int n from public.design_documents where id = $1`, [own[0].id]))[0].n) === 0);
const forgedAuthor = await as(OWNER, `insert into public.design_documents (name, created_by) values ('x', $1) returning created_by`, [ADMIN]);
ok("who made a design is the caller, never what the insert claims", forgedAuthor[0]?.created_by === OWNER, forgedAuthor);

// ── a design's room and plan are its own business's ────────────────────────────────────────────────────────────────
{ const layout = await q1(`select id from public.store_layouts where tenant_id = $1 limit 1`, [T1]), plan = await q1(`select id from public.vision_plans where tenant_id = $1 limit 1`, [T1]);
  const mine = await as(OWNER, `update public.design_documents set layout_id = $1, plan_id = $2 where id = $3 returning layout_id, plan_id`, [layout?.id, plan?.id, D]);
  ok("a design is for one of this business's rooms and plans", !mine.error && mine[0]?.plan_id === plan?.id && !!layout, mine);
  const theirs = await as(OTHER, `insert into public.design_documents (name, plan_id) values ('Taken', $1) returning id`, [plan.id]);
  ok("another business can't make a design for this business's plan (knowing its id)", theirs.code === "PT404", theirs);
  const theirRoom = await as(OTHER, `insert into public.design_documents (name, layout_id) values ('Taken', $1) returning id`, [layout.id]);
  ok("…nor for its room", theirRoom.code === "PT404", theirRoom); }

// ── references: customer photos, floor plans, inspiration — with their provenance, under 0478's picture rules ────────
const ref = (uid, role, provenance, src = PNG, docId = D) => as(uid, `insert into public.design_references (document_id, role, provenance, label, data_url) values ($1, $2, $3, 'The space today', $4) returning id, tenant_id, created_by`, [docId, role, provenance, src]);
const r1 = await ref(OWNER, "photo", "actual");
ok("an owner attaches a customer photo, labelled actual; business and author stamped", !r1.error && r1[0].tenant_id === T1 && r1[0].created_by === OWNER, r1);
ok("an admin attaches a measured floor plan (WebP)", !(await ref(ADMIN, "floor_plan", "measured", WEBP)).error);
ok("a photo can't claim to be measured (the database agrees with the app)", (await ref(OWNER, "photo", "measured")).code === "23514" && REFS.ROLE_PROVENANCE.photo.includes("measured") === false);
ok("a provenance outside actual / conceptual / measured is refused", (await ref(OWNER, "reference", "probably")).code === "23514");
ok("a file that only claims to be a PNG is refused", !!(await ref(OWNER, "photo", "actual", FAKE)).error);
ok("an 8×8 picture is refused by its header (PT422)", (await ref(OWNER, "photo", "actual", TINY)).code === "PT422");
ok("crew can't attach one", (await ref(CREW, "photo", "actual")).code === "42501");
ok("another business can't attach one to this design (the business is in the key)", (await ref(OTHER, "photo", "actual")).code === "23503");
ok("its words and provenance may change", !(await as(OWNER, `update public.design_references set label = 'Before', provenance = 'conceptual' where id = $1 returning id`, [r1[0].id])).error);
ok("…its picture may not (PT409)", (await as(OWNER, `update public.design_references set data_url = $1 where id = $2`, [WEBP, r1[0].id])).code === "PT409");
{ for (let i = 0; i < 10; i++) await ref(OWNER, "reference", "conceptual");
  ok("at most 12 references a design (PT422 on the 13th)", (await ref(OWNER, "reference", "conceptual")).code === "PT422"); }

// ── a render carries its picture, of a real size ──────────────────────────────────────────────────────────────────
const pic = await as(OWNER, `insert into public.design_renders (document_id, revision_hash, kind, camera, data_url) values ($1, $2, 'geometric', 'corner', $3) returning id`, [D, H1, PNG]);
ok("a geometric render of the head carries its picture", !pic.error, pic);
ok("…a picture too small is refused", (await as(OWNER, `insert into public.design_renders (document_id, revision_hash, kind, data_url) values ($1, $2, 'geometric', $3)`, [D, H1, TINY])).code === "PT422");

// ── approval: one saved revision, by an owner or admin, on record for good ────────────────────────────────────────
const approve = (uid, hash, extra = "") => as(uid, `insert into public.design_approvals (document_id, revision_hash, note${extra ? ", plan_image_id" : ""}) values ($1, $2, 'ok'${extra ? ", $3" : ""}) returning id, approved_by, plan_image_id`, extra ? [D, hash, extra] : [D, hash]);
ok("crew can't approve", (await approve(CREW, H1)).code === "42501");
ok("a hash that isn't a revision of this design can't be approved", (await approve(OWNER, "99".repeat(32))).code === "23503");
const ap = await approve(OWNER, H1);
ok("an owner approves the head; the approver is the caller", !ap.error && ap[0].approved_by === OWNER && ap[0].plan_image_id === null, ap);
ok("an approval's revision can't be changed (PT409)", (await as(OWNER, `update public.design_approvals set revision_hash = $1 where id = $2`, [H0, ap[0].id])).code === "PT409");
ok("an approval can't be deleted through the API", (await as(OWNER, `delete from public.design_approvals where id = $1`, [ap[0].id])).code === "42501");

// ── publication: the approved revision as one of the plan's pictures, under 0472/0478 ─────────────────────────────
{ await db.exec(`grant usage on schema public to anon, authenticated, service_role;`);
  const door = async (t) => { await db.exec(`set role anon;`); try { return (await db.query(`select public.vision_shared($1) v`, [t])).rows[0].v; } catch (e) { return { code: e.code, error: e.message }; } finally { await db.exec(`reset role;`); } };
  const review = async (share, draft) => { const r = await as(OWNER, `select public.vision_share_review($1, $2::jsonb) v`, [share, JSON.stringify(draft)]); return r.error ? r : r[0].v; };
  const publish = async (share, draft) => { const r = await review(share, draft); if (r.error) return r; const p = await as(OWNER, `select public.vision_share_publish($1, $2::jsonb, $3, $4::text[]) v`, [share, JSON.stringify(draft), r.fingerprint, r.material]); return p.error ? p : p[0].v; };
  const plan = await q1(`select p.id, p.program_id from public.vision_plans p join public.design_documents d on d.plan_id = p.id where d.id = $1`, [D]);
  await q(`update public.vision_plans set shareable = true where id = $1`, [plan.id]);
  const draft = { label: "A partner", program_ids: [plan.program_id], plan_ids: [plan.id], need_plans: [], layout_ids: [], money_plans: [], research_plans: [], show_asks: false, days: 30 };
  const link = await publish(null, draft);
  const studioPics = async () => ((await door(link.token))?.plans ?? []).find((x) => x.id === plan.id)?.images?.filter((i) => /studio design/.test(i.label)) ?? [];
  ok("a link is published before the design is", !!link.token && (await studioPics()).length === 0, link);
  const approval = { id: ap[0].id, revision_hash: H1, approved_at: "", plan_image_id: null, published_at: null };
  const render = { id: pic[0].id, revision_hash: H1, kind: "geometric", data_url: PNG, provenance: {} };
  ok("the app's rules allow publishing the approved revision's picture", PUB.publishProblems({ approval, render, planId: plan.id }).length === 0);
  const row = PUB.planImageRow({ approval, render, doc: doc1, planId: plan.id });
  const publishDesign = (uid, approvalId, renderId, label = row.label) => as(uid, `select public.design_publish($1, $2, $3, $4) id`, [approvalId, renderId, label, row.caption]);
  ok("crew can't publish", !!(await publishDesign(CREW, ap[0].id, pic[0].id)).error);
  ok("a label that doesn't name the approved revision is refused (PT422)", (await publishDesign(OWNER, ap[0].id, pic[0].id, "Rendered from the studio design")).code === "PT422");
  const h0render = (await q1(`select id from public.design_renders where document_id = $1 and revision_hash = $2 limit 1`, [D, H0])).id;
  ok("a render of another revision is refused (PT422)", (await publishDesign(OWNER, ap[0].id, h0render)).code === "PT422");
  ok("…and a refusal leaves no plan picture behind", (await q1(`select count(*)::int n from public.vision_plan_images where label like '%studio design%'`)).n === 0);
  const img = await publishDesign(OWNER, ap[0].id, pic[0].id);
  ok("design_publish: the approved revision becomes one of the plan's pictures (0478) in one statement", !img.error && !!img[0]?.id, img);
  const pubRow = await q1(`select plan_image_id, published_at from public.design_approvals where id = $1`, [ap[0].id]);
  ok("…the approval records the picture it published, and when", pubRow.plan_image_id === img[0].id && !!pubRow.published_at, pubRow);
  const twice = await publishDesign(OWNER, ap[0].id, pic[0].id);
  ok("…asked again, it answers the same picture: no duplicate", twice[0]?.id === img[0].id && (await q1(`select count(*)::int n from public.vision_plan_images where label like '%studio design%'`)).n === 1, twice);
  ok("the published link doesn't show it until it is reviewed and published again (0472)", (await studioPics()).length === 0);
  // an edit after approval: a new revision, not approved — nothing of it reaches the plan or the link
  const H2 = DM.contentHash(DM.applyOps(doc1, [{ op: "setLighting", warmthK: 2400 }]).doc);
  ok("an edit after approval is saved as a new revision", !(await rev(OWNER, H2, H1, DM.applyOps(doc1, [{ op: "setLighting", warmthK: 2400 }]).doc)).error);
  const again = await publish(link.id, draft);
  const shown = await studioPics();
  ok("republished, the link shows the approved revision's picture — labelled with ITS hash, not the newer edit's", !again.error && shown.length === 1 && shown[0].label.includes(H1.slice(0, 8)) && !shown[0].label.includes(H2.slice(0, 8)) && shown[0].kind === "render", { again, shown });
  // a newer revision approved and published: the older studio picture leaves the plan (and the link) at once
  const pic2 = await as(OWNER, `insert into public.design_renders (document_id, revision_hash, kind, camera, data_url) values ($1, $2, 'geometric', 'corner', $3) returning id`, [D, H2, PNG]);
  const ap2 = await as(OWNER, `insert into public.design_approvals (document_id, revision_hash, note) values ($1, $2, 'b') returning id`, [D, H2]);
  const row2 = PUB.planImageRow({ approval: { ...approval, id: ap2[0].id, revision_hash: H2 }, render: { ...render, id: pic2[0].id, revision_hash: H2 }, doc: doc1, planId: plan.id });
  const img2 = await as(OWNER, `select public.design_publish($1, $2, $3, $4) id`, [ap2[0].id, pic2[0].id, row2.label, row2.caption]);
  const left = await q(`select id, label from public.vision_plan_images where label like '%studio design%'`);
  ok("publishing a newer approval replaces the older studio picture (one on the plan, the newer)", !img2.error && left.length === 1 && left[0].id === img2[0].id && left[0].label.includes(H2.slice(0, 8)), { img2, left });
  ok("…the older picture leaves the link at once; the newer reaches it only when republished", (await studioPics()).length === 0);
  ok("…and the older approval no longer names a picture (it stays on record)", (await q1(`select plan_image_id from public.design_approvals where id = $1`, [ap[0].id])).plan_image_id === null);
  const cross = await as(OTHER, `update public.design_approvals set plan_image_id = null where id = $1 returning id`, [ap[0].id]);
  ok("another business can't touch this business's approval", Array.isArray(cross) && cross.length === 0); }

// ── deleting a design takes its history with it ────────────────────────────────────────────────────────────────────
const gone = await as(OWNER, `delete from public.design_documents where id = $1 returning id`, [D]);
ok("an owner deletes a design; its revisions, references, renders and approvals go with it", !gone.error && (await q1(`select (select count(*) from public.design_revisions where document_id = $1)::int + (select count(*) from public.design_renders where document_id = $1)::int + (select count(*) from public.design_references where document_id = $1)::int + (select count(*) from public.design_approvals where document_id = $1)::int n`, [D])).n === 0, gone);

// ── a second run ───────────────────────────────────────────────────────────────────────────────────────────────────
const before = JSON.stringify(await q(`select tgname, tgrelid::regclass::text t from pg_trigger where tgrelid::regclass::text like '%design_%' and not tgisinternal order by 1, 2`));
let rerun = null; try { await db.exec(SQL); } catch (e) { rerun = e.message; }
ok("a second run of 0481 changes nothing", rerun === null && before === JSON.stringify(await q(`select tgname, tgrelid::regclass::text t from pg_trigger where tgrelid::regclass::text like '%design_%' and not tgisinternal order by 1, 2`)), rerun);
ok("no new callable SECURITY DEFINER function", (await q1(`select count(*)::int n from pg_proc where proname like 'design_%' and prosecdef`)).n === 0);

// ── the header reader, callable by the API role, reads at most 64 KB (review, 2026-12-16) ─────────────────────────
{ // a JPEG: SOI, then APP segments of 60 000 bytes each, then the size marker (SOF0) — near the start, or past 64 KB
  const jpegWithSofAfter = (segments) => { const parts = [Buffer.from([0xff, 0xd8])]; for (let k = 0; k < segments; k++) { const seg = Buffer.alloc(60004); seg[0] = 0xff; seg[1] = 0xe1; seg.writeUInt16BE(60002, 2); parts.push(seg); } parts.push(Buffer.from([0xff, 0xc0, 0, 17, 8, 0, 200, 1, 44, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])); return Buffer.concat(parts); };
  const dims = async (buf) => { const r = await as(OWNER, `select public.image_header_dims($1::bytea) d`, [buf]); return r.error ? r : r[0].d; };
  ok("a signed-in owner may call it; a size marker in the first 64 KB is read", JSON.stringify(await dims(jpegWithSofAfter(1))) === "[300,200]");
  ok("…a size marker past the first 64 KB is never reached (the input is cut at 64 KB)", (await dims(jpegWithSofAfter(2))) === null);
  const huge = Buffer.concat([jpegWithSofAfter(70)]);   // ~4 MiB of markers
  // the bytes' own cost (sending 4 MiB and reading its length) against the reader's: the walk adds next to nothing
  const t = async (f) => { const t0 = performance.now(); const r = await f(); return [r, performance.now() - t0]; };
  const [, carry] = await t(() => as(OWNER, `select length($1::bytea) n`, [huge]));
  const [hd, ms] = await t(() => dims(huge));
  ok(`…and 4 MiB of markers costs the bytes' own carriage, not a walk (${Math.round(ms)} ms against ${Math.round(carry)} ms)`, hd === null && ms < carry + 150, { hd, ms, carry });
  ok("signed-out callers still can't call it", (await anon(`select public.image_header_dims('\\x00'::bytea)`)).code === "42501");
  ok("design_publish is not callable signed out", (await anon(`select public.design_publish(null, null, null, null)`)).code === "42501");
  ok("the publish function is SECURITY INVOKER", (await q1(`select prosecdef from pg_proc where proname = 'design_publish'`)).prosecdef === false); }

console.log(`0481 — THE DESIGN STUDIO (in Postgres, draft): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
