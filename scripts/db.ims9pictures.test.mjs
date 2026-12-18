// 0478 — A PLAN SHOWS ITS PICTURES (in Postgres, through the real doors and grants). A picture reaches a link only when
// the link is reviewed and published; an edited picture doesn't reach a published link; a deleted one leaves it at once;
// a turned-off link sends nothing; owners and admins only; one business can't hang a picture on another's plan; the
// bytes must really be an image; a second run of 0478 changes nothing.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { fullSchema } from "./fixtures/schema.full.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const M = readFileSync(join(ROOT, "supabase/migrations/0478_a_plan_shows_its_pictures.sql"), "utf8");
let pass = 0, fail = 0;
const ok = (n, c, got) => { if (c) pass++; else { fail++; console.log(`  ✗ ${n}` + (got !== undefined ? ` → ${JSON.stringify(got)?.slice(0, 400)}` : "")); } };
const T1 = "00000000-0000-0000-0000-000000000001", T2 = "0c46e000-0000-4000-8000-0000000000b2";
const OWNER = "0c46e000-0000-4000-8000-0000000000a1", CREW = "0c46e000-0000-4000-8000-0000000000a3", OTHER = "0c46e000-0000-4000-8000-0000000000a4";
// tiny real images: a 1×1 PNG and a 1×1 WebP; and an HTML file that claims to be a PNG
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAjklEQVR4Xu3SMRHAIADAwFIlDPifkYcCWLJ+JOR+7DU/3fvNeWeQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQgiqEUQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQgiqEUQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQgiqEUQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQ57FwF8qlf51QAAAABJRU5ErkJggg==";
const WEBP = "data:image/webp;base64,UklGRlIAAABXRUJQVlA4IEYAAAAwBACdASpgAEAAPm02mUmkIyKhIWgAgA2JaQB2AAAYV2bNmzZs2bNmzRAA/vA4Q//G83mta3//9cB/84D/5wH8rAAAAAAA";
const JPG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCABAAGADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDj6KKK8c/QgooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/9k=";
const TINY = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFklEQVR4XmPcoaLAgA0wYRVlYBikEgDKiAEMw9C4FgAAAABJRU5ErkJggg==";
const BOMB = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgABhqAAAYagCAIAAABqVuVZAAAAjklEQVR4Xu3SMRHAIADAwFIlDPifkYcCWLJ+JOR+7DU/3fvNeWeQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQgiqEUQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQgiqEUQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQgiqEUQQS2CCGoRRFCLIIJaBBHUIoigFkEEtQ57FwF8qlf51QAAAABJRU5ErkJggg==";
const FAKE = "data:image/png;base64," + Buffer.from("<html><script>alert(1)</script></html>").toString("base64");

const db = await fullSchema({});
const q = async (s, p) => (await db.query(s, p)).rows, q1 = async (s, p) => (await q(s, p))[0];
await db.exec(`grant usage on schema public to anon, authenticated, service_role;`);
await db.exec(`create or replace function public.two_step_ok() returns boolean language sql stable as $$ select true $$;`);
await db.exec(`begin; set local gt3.allow_second_tenant = 'on'; insert into public.tenants (id, slug, name) values ('${T2}', 'other-business', 'Other business'); commit;`);
for (const [id, role, t] of [[OWNER, "owner", T1], [CREW, "server", T1], [OTHER, "owner", T2]]) {
  await q(`insert into auth.users (id, email) values ($1, $2)`, [id, `${role}-${id.slice(-2)}@example.test`]);
  await q(`update public.profiles set role = $2, tenant_id = $3 where id = $1`, [id, role, t]);
}
const as = async (uid, sql, p) => {
  await db.exec(`select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
  try { return (await db.query(sql, p)).rows; } catch (e) { return { error: e.message, code: e.code }; } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
};
const door = async (t) => { await db.exec(`set role anon;`); try { return (await db.query(`select public.vision_shared($1) v`, [t])).rows[0].v; } catch (e) { return { code: e.code, error: e.message }; } finally { await db.exec(`reset role;`); } };
const review = async (uid, share, draft) => { const r = await as(uid, `select public.vision_share_review($1, $2::jsonb) v`, [share, draft == null ? null : JSON.stringify(draft)]); return r.error ? r : r[0].v; };
const publish = async (uid, share, draft) => { const r = await review(uid, share, draft); if (r.error) return r; const p = await as(uid, `select public.vision_share_publish($1, $2::jsonb, $3, $4::text[]) v`, [share, JSON.stringify(draft ?? {}), r.fingerprint, r.material]); return p.error ? p : p[0].v; };
const pics = (sent, planId) => (sent?.plans ?? []).find((x) => x.id === planId)?.images ?? null;

const plan = await q1(`select id, program_id from public.vision_plans where tenant_id = $1 order by phase limit 1`, [T1]);
await q(`update public.vision_plans set shareable = true where id = $1`, [plan.id]);
const draft = { label: "A partner", program_ids: [plan.program_id], plan_ids: [plan.id], need_plans: [], layout_ids: [], money_plans: [], research_plans: [], show_asks: false, days: 30 };

// backward compatible: with no pictures, the payload is exactly 0467's (same response, same fingerprint)
{ const made0 = await publish(OWNER, null, draft); const row = await q1(`select * from public.vision_shares where id = $1`, [made0.id]);
  ok("a link without pictures: 0478's answer is byte for byte 0467's", JSON.stringify((await q1(`select public.vision_share_payload(s) a, public.vision_share_payload_0467(s) b from public.vision_shares s where id = $1`, [made0.id])).a) === JSON.stringify((await q1(`select public.vision_share_payload_0467(s) b from public.vision_shares s where id = $1`, [made0.id])).b));
  ok("…and its review doesn't read as changed", (await review(OWNER, made0.id, draft)).changed === false, (await review(OWNER, made0.id, draft)).changed);
  ok("…and the live answer has no 'images' key on any plan", (await door(row.token)).plans.every((p) => !("images" in p))); }
// who may add one
const add = (uid, src = WEBP, planId = plan.id) => as(uid, `insert into public.vision_plan_images (plan_id, kind, label, caption, data_url) values ($1, 'concept', 'Conceptual interpretation', 'A concept', $2) returning id, tenant_id`, [planId, src]);
const first = await add(OWNER);
ok("an owner adds a picture; its business is stamped", !first.error && first[0]?.tenant_id === T1, first);
ok("crew can't add one", (await add(CREW)).code === "42501");
ok("crew can't read them", ((await as(CREW, `select count(*)::int n from public.vision_plan_images`))[0]?.n ?? -1) === 0);
const cross = await add(OTHER);
ok("another business's owner can't hang a picture on this business's plan", !!cross.error, cross);
ok("a file that only claims to be a PNG is refused", !!(await add(OWNER, FAKE)).error);
ok("a real PNG is accepted", !(await add(OWNER, PNG)).error);
ok("a real JPEG is accepted (its size read from its SOF marker)", !(await add(OWNER, JPG)).error);
ok("a picture under 64 px a side is refused", !!(await add(OWNER, TINY)).error);
ok("a header claiming 100,000 × 100,000 px is refused (no decompression bombs)", !!(await add(OWNER, BOMB)).error);
ok("the header reader gives a WebP's real size", JSON.stringify((await q1(`select public.image_header_dims(decode(split_part($1, ',', 2), 'base64')) d`, [WEBP])).d) === "[96,64]");
await q(`delete from public.vision_plan_images where data_url = $1`, [JPG]);
await db.exec(`set role anon;`); let anon; try { anon = await db.query(`select count(*) from public.vision_plan_images`); } catch (e) { anon = { code: e.code }; } await db.exec(`reset role;`);
ok("signed-out people can't read the table", anon.code === "42501", anon);
ok("the reporting role holds nothing on it", ((await q1(`select count(*)::int n from information_schema.role_table_grants where table_name = 'vision_plan_images' and grantee = 'bi_readonly'`)).n) === 0);

// publish, then edit, then delete
const made = await publish(OWNER, null, draft);
ok("a link is published with the plan's pictures", made.token && (pics(await door(made.token), plan.id) ?? []).length === 2, made.error);
await q(`update public.vision_plan_images set caption = 'Edited after publishing' where id = $1`, [first[0].id]);
ok("an edited picture doesn't reach the published link", (pics(await door(made.token), plan.id) ?? []).every((x) => x.caption !== "Edited after publishing"));
ok("…the owner's review says the link changed", (await review(OWNER, made.id, draft)).changed === true);
await q(`delete from public.vision_plan_images where id = $1`, [first[0].id]);
ok("a deleted picture leaves the link at once", (pics(await door(made.token), plan.id) ?? []).every((x) => x.id !== first[0].id) && (pics(await door(made.token), plan.id) ?? []).length === 1);
await as(OWNER, `update public.vision_shares set revoked_at = now() where id = $1`, [made.id]);
const off = await door(made.token);
ok("a turned-off link sends nothing — no plan, no picture", !off?.plans && (off?.live === false || !!off?.code), off);

// second review: no moving pictures onto a full plan; a picture's business never changes; who added it can't be forged
{ const other = await q1(`select id from public.vision_plans where tenant_id = $1 and id <> $2 order by phase limit 1`, [T1, plan.id]);
  const mine = await add(OWNER, WEBP, other.id);
  const chg = await as(OWNER, `update public.vision_plan_images set tenant_id = $1 where id = $2`, [T2, mine[0]?.id]);
  ok("a picture's business never changes (PT403, whatever plan it names)", chg.code === "PT403", chg);
  const forged = await as(OWNER, `insert into public.vision_plan_images (plan_id, kind, label, data_url, created_by) values ($1, 'concept', 'x', $2, $3) returning created_by`, [other.id, WEBP, OTHER]);
  ok("who added a picture is the caller, never what the insert claims", forged[0]?.created_by === OWNER, forged);
  await q(`delete from public.vision_plan_images where plan_id = $1`, [other.id]); }
// at most 8; a second run changes nothing
for (let i = 0; i < 7; i++) await add(OWNER);
ok("a plan shows at most 8 pictures", !!(await add(OWNER)).error);
{ const other = await q1(`select id from public.vision_plans where tenant_id = $1 and id <> $2 order by phase limit 1`, [T1, plan.id]);
  const extra = await add(OWNER, WEBP, other.id);
  const mv = await as(OWNER, `update public.vision_plan_images set plan_id = $1 where id = $2`, [plan.id, extra[0]?.id]);
  ok("moving a picture onto a full plan is refused too", !!mv.error, mv); await q(`delete from public.vision_plan_images where plan_id = $1`, [other.id]); }
{ const big = "x".repeat(12_100_000); const fresh = await publish(OWNER, null, draft);
  let r; try { await q(`update public.vision_shares set published = jsonb_build_object('pad', $1::text) where id = $2`, [big, fresh.id]); r = "stored"; } catch (e) { r = e.message; }
  ok("a link's stored revision is capped at 12 MB", /too many pictures/.test(r), r.slice?.(0, 120)); }
const before = JSON.stringify(await q(`select proname, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'vision_share_%' order by proname`));
// A later migration that wraps the same functions again (0485 wraps vision_share_payload/live as 0478 wrapped 0467/0472)
// is re-run after it, in ledger order: a second run of the ledger from 0478 on changes nothing.
const LATER = readdirSync(join(ROOT, "supabase/migrations")).filter((f) => /^\d{4}_.*\.sql$/.test(f) && f > "0478_" && /function public\.vision_share_(payload|live)\(/.test(readFileSync(join(ROOT, "supabase/migrations", f), "utf8"))).sort();
let rerun = null; try { await db.exec(M); for (const f of LATER) await db.exec(readFileSync(join(ROOT, "supabase/migrations", f), "utf8")); } catch (e) { rerun = e.message; }
ok("a second run of 0478 changes nothing", rerun === null && before === JSON.stringify(await q(`select proname, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'vision_share_%' order by proname`)), rerun);

console.log(`0478 — A PLAN SHOWS ITS PICTURES (in Postgres): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
