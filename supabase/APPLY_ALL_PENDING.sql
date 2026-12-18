-- ⚠️ NEVER include files from supabase/pending/ in this bundle — those are soak-gated (see
-- supabase/pending/0224_field_ops_contract.sql) and applying them early is irreversible.
--
-- ── GENERATED FILE — DO NOT EDIT BY HAND ─────────────────────────────────────────────────────
-- Regenerate with:  npm run migrations:pending -- --write
--
-- This file is the OUTPUT of comparing supabase/migrations/ against what production's ledger
-- (public.schema_migrations, via /api/migrations) says has actually been applied. Its previous
-- hand-maintained version said "apply all pending migrations" and stopped at 0035 while this
-- directory held 326 files — wrong by 291 migrations, referenced by nothing, checked by nothing.
--
-- The line below is what stops that happening again: scripts/drift.check.mjs fails the release
-- if supabase/migrations/ ever holds a migration numbered above it.
--
-- EACH MIGRATION IS ITS OWN TRANSACTION (R32 — the 10/10 audit, DB11-04 and OPS11-03). A paste runs as one transaction
-- unless it says otherwise, so a lock one migration took was held to the end of all of them, and one that stopped took
-- the others back with it. Each section below is wrapped in its own begin … commit: its locks end with it, and if one
-- stops (a busy table's lock wait ran out), the ones above it stay applied and nothing below it runs — paste the file
-- again a moment later; a migration already applied changes nothing the second time.
-- pending-from: 0485
-- generated-at: 2026-12-17
-- pending-count: 1
-- ledger-read-from: hand-read from the SQL editor
-- held: 0474_a_customer_book_is_the_owners_and_a_wrong_link_is_counted.sql — NOT in this file; applied by hand once the condition in its header is met
-- held: 0483_ai_spend_is_held_before_it_is_spent.sql — NOT in this file; applied by hand once the condition in its header is met
-- held: 0485_a_deal_is_worked_in_one_place.sql — NOT in this file; applied by hand once the condition in its header is met
-- ============================================================
-- 0478_a_plan_shows_its_pictures.sql
-- ============================================================
begin;   -- 0478, its own transaction: if it stops, what is above it stays applied and nothing below it runs — paste the file again
-- 0478 · A PLAN SHOWS ITS PICTURES: CONCEPT IMAGES, PHOTOS AND RENDERS ON A LINK, UNDER THE PUBLICATION CONTRACT
--
-- Why (2026-12-15, a café partner's link): a partner should see what GT3 could look like in their space, in the
-- Deal Room itself, not in a separate file. A plan now carries pictures, each labelled for what it is:
--   concept — an artist's or AI-generated interpretation (not the actual place, not measured);
--   photo   — a photograph of the actual space (used with the owner's permission);
--   render  — drawn from a studio room (geometrically tied to the design).
-- A picture travels like every other word on a link (0467/0472): only on a plan the link shows; in the reviewed, published
-- revision (an added, changed or replaced picture reaches the link only when someone reviews and republishes it); and
-- the live gate only takes away — a picture deleted is gone from the link at once; turning a link off still ends it.
-- Revoking a link stops the link serving its pictures; it cannot recall a copy a recipient already saved, an open tab or a
-- screenshot. A picture deleted here leaves every link at once, but its bytes stay inside each link's stored revision
-- (vision_shares.published) — on live AND turned-off links, and in backups — until that link is republished (a live one)
-- or its row is deleted (a turned-off one, by the database owner). To honour a withdrawn photo permission: delete the
-- picture, then republish or delete each link that published it. A link with no
-- pictures sends exactly what it sent before 0478 (same response, same fingerprint): nothing reads as changed.
-- The image itself is stored in the row (a data: URL, at most ~900 KB — the app sends a resized WebP), so it sits inside the
-- published revision with nothing else to secure: no bucket, no public address, nothing left reachable after a revoke.
-- Owners and admins only read and write them (a partner's photographs can be confidential); signed-out people never do.
--
-- How: vision_share_payload and vision_share_live are kept as they are and wrapped (renamed *_0467 / *_0472; the new
-- function adds 'images' to each plan) — the allow-lists, gates and pins are untouched. vision_share_texts gains 'src' as a
-- key that carries no one's words (the review's internal-words scan never reads image bytes; lib/sharePreview NOT_TEXT
-- has it too).
--
-- Rollback: drop function public.vision_share_payload(public.vision_shares); alter function
--   public.vision_share_payload_0467(public.vision_shares) rename to vision_share_payload; the same for vision_share_live
--   (_0472); re-run 0472's vision_share_texts; drop table public.vision_plan_images; drop function
--   public.vision_plan_image_guard(); drop function public.image_header_dims(bytea); drop trigger vision_share_size_tg on
--   public.vision_shares; drop function public.vision_share_size_guard(); take 0478 off the ledger. Links
--   published while 0478 stood keep 'images' in their stored revision; without the table the live gate no longer serves
--   them (the rolled-back vision_share_live passes plans through as stored — so republish or turn off such links first).
-- lock-timeout: below
-- changelog: none — pictures on a link the owner sends; nothing changes for a link without them

set lock_timeout = '5s';

-- An image's width and height, read from its own header (PNG IHDR; WebP VP8, VP8L, VP8X; JPEG's SOF marker) — null when the
-- header can't be read. Postgres can't decode pixels: the app re-encodes every picture through the browser before upload,
-- and the Deal Room only ever draws them in <img>. This keeps out oversized or malformed headers (decompression bombs).
create or replace function public.image_header_dims(b bytea) returns int[] language plpgsql immutable set search_path = public as $$
declare n int := length(b); i int; m int; len int;
begin
  if n >= 24 and substr(b, 1, 8) = '\x89504e470d0a1a0a'::bytea then
    return array[(get_byte(b,16)<<24)|(get_byte(b,17)<<16)|(get_byte(b,18)<<8)|get_byte(b,19), (get_byte(b,20)<<24)|(get_byte(b,21)<<16)|(get_byte(b,22)<<8)|get_byte(b,23)];
  end if;
  if n >= 30 and substr(b, 1, 4) = '\x52494646'::bytea and substr(b, 9, 4) = '\x57454250'::bytea then
    if substr(b, 13, 4) = '\x56503820'::bytea then          -- 'VP8 ': 14-bit width/height at 26..29
      return array[(get_byte(b,26)|(get_byte(b,27)<<8)) & 16383, (get_byte(b,28)|(get_byte(b,29)<<8)) & 16383];
    elsif substr(b, 13, 4) = '\x5650384c'::bytea then       -- 'VP8L': 14 bits each after the signature byte
      return array[1 + (get_byte(b,21) | ((get_byte(b,22) & 63) << 8)), 1 + ((get_byte(b,22) >> 6) | (get_byte(b,23) << 2) | ((get_byte(b,24) & 15) << 10))];
    elsif substr(b, 13, 4) = '\x56503858'::bytea then       -- 'VP8X': 24-bit (width-1, height-1) at 24..29
      return array[1 + (get_byte(b,24)|(get_byte(b,25)<<8)|(get_byte(b,26)<<16)), 1 + (get_byte(b,27)|(get_byte(b,28)<<8)|(get_byte(b,29)<<16))];
    end if;
    return null;
  end if;
  if n >= 4 and get_byte(b,0) = 255 and get_byte(b,1) = 216 then   -- JPEG: walk the markers to the first SOFn
    i := 2;
    while i + 9 < n loop
      if get_byte(b,i) <> 255 then return null; end if;
      m := get_byte(b,i+1);
      if m = 255 then i := i + 1; continue; end if;
      len := (get_byte(b,i+2)<<8) | get_byte(b,i+3);
      if m between 192 and 207 and m not in (196, 200, 204) then
        return array[(get_byte(b,i+7)<<8)|get_byte(b,i+8), (get_byte(b,i+5)<<8)|get_byte(b,i+6)];
      end if;
      i := i + 2 + len;
    end loop;
  end if;
  return null;
end $$;
revoke all on function public.image_header_dims(bytea) from public, anon, authenticated;

create table if not exists public.vision_plan_images (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  plan_id     uuid not null references public.vision_plans(id) on delete cascade,
  kind        text not null check (kind in ('concept', 'photo', 'render')),
  caption     text check (length(caption) <= 200),
  label       text not null check (length(btrim(label)) between 1 and 160),
  -- a WebP, JPEG or PNG as a data: URL, at most ~900 KB, whose first bytes really are that kind of image (independent review)
  data_url    text not null check (data_url ~ '^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$' and length(data_url) <= 900000
                and encode(decode(substr(data_url, strpos(data_url, ',') + 1, 16), 'base64'), 'hex') ~ '^(ffd8ff|89504e47|52494646........57454250)'),
  sort        int not null default 0,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists vision_plan_images_plan on public.vision_plan_images (plan_id, sort);

-- its business stamped as every vision table's is (0447/0448), and only onto a plan of that same business (independent
-- review: the plan_id key alone let one business hang a picture on another's plan); at most 8 pictures a plan.
drop trigger if exists stamp_tenant_tg on public.vision_plan_images;
create trigger stamp_tenant_tg before insert on public.vision_plan_images for each row execute function public.stamp_tenant();
create or replace function public.vision_plan_image_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- a picture's business never changes (checked first: the plan lookup below must not answer for another business's ids)
  if tg_op = 'UPDATE' and new.tenant_id is distinct from old.tenant_id then
    raise exception 'A picture''s business never changes.' using errcode = 'PT403';
  end if;
  if tg_op = 'INSERT' then new.created_by := auth.uid(); end if;   -- who added it is the caller, never what they claim
  if not exists (select 1 from public.vision_plans p where p.id = new.plan_id and p.tenant_id = new.tenant_id) then
    raise exception 'No such plan.' using errcode = 'PT404';
  end if;
  -- its header must say a real size: 64–4096 px a side, at most 16.8 megapixels (no decompression bombs)
  declare d int[] := public.image_header_dims(decode(substr(new.data_url, strpos(new.data_url, ',') + 1, least(length(new.data_url) - strpos(new.data_url, ','), 87384)), 'base64')); begin
    if d is null or d[1] not between 64 and 4096 or d[2] not between 64 and 4096 or d[1]::bigint * d[2] > 16777216 then
      raise exception 'That isn''t a picture GT3 can show (its size must be 64–4,096 pixels a side).' using errcode = 'PT422';
    end if;
  end;
  -- one writer at a time per plan, so two uploads can't both pass the limit of 8
  perform pg_advisory_xact_lock(hashtextextended('vision_plan_images:' || new.plan_id::text, 0));
  if (tg_op = 'INSERT' or new.plan_id is distinct from old.plan_id)
     and (select count(*) from public.vision_plan_images i where i.plan_id = new.plan_id and i.id <> new.id) >= 8 then
    raise exception 'A plan shows at most 8 pictures.' using errcode = 'PT422';
  end if;
  return new;
end $$;
revoke all on function public.vision_plan_image_guard() from public, anon, authenticated;
drop trigger if exists vision_plan_images_same_tenant on public.vision_plan_images;
create trigger vision_plan_images_same_tenant before insert or update of plan_id, tenant_id, data_url on public.vision_plan_images
  for each row execute function public.vision_plan_image_guard();

alter table public.vision_plan_images enable row level security;
drop policy if exists "vision admin all" on public.vision_plan_images;
create policy "vision admin all" on public.vision_plan_images for all using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "tenant isolation" on public.vision_plan_images;
create policy "tenant isolation" on public.vision_plan_images as restrictive for all
  using (tenant_id = (select public.effective_tenant())) with check (tenant_id = (select public.effective_tenant()));
revoke all on public.vision_plan_images from public, anon;
grant select, insert, update, delete on public.vision_plan_images to authenticated;
revoke truncate, trigger, references on public.vision_plan_images from authenticated;   -- as 0477
-- a partner's photographs are not reporting data: the read-only reporting role (0047, bypasses RLS) never reads them
do $$ begin if exists (select 1 from pg_roles where rolname = 'bi_readonly') then execute 'revoke all on public.vision_plan_images from bi_readonly'; end if; end $$;

-- what one link may carry: at most 12 MB of published revision (second independent review: 3 plans × 8 pictures made a
-- 21.6 MB answer). Checked when a link is published, never on an open.
create or replace function public.vision_share_size_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if new.published is not null and octet_length(new.published::text) > 12000000 then
    raise exception 'This link carries too many pictures — show fewer plans or pictures.' using errcode = 'PT422';
  end if;
  return new;
end $$;
revoke all on function public.vision_share_size_guard() from public, anon, authenticated;
drop trigger if exists vision_share_size_tg on public.vision_shares;
create trigger vision_share_size_tg before insert or update of published on public.vision_shares for each row execute function public.vision_share_size_guard();

-- the review's text scan: image bytes carry no one's words
create or replace function public.vision_share_texts(j jsonb)
returns table (key text, val text) language sql immutable set search_path = public as $$
  with recursive w(k, v) as (
    select ''::text, j
    union all
    select coalesce(e.key, w.k), e.value
      from w, lateral (
        select o.key, o.value from jsonb_each(case when jsonb_typeof(w.v) = 'object' then w.v else '{}'::jsonb end) o
        union all
        select null::text, a.value from jsonb_array_elements(case when jsonb_typeof(w.v) = 'array' and w.k not in ('pillars', 'waits_on') then w.v else '[]'::jsonb end) a
      ) e
  )
  select w.k, btrim(w.v #>> '{}') from w
   where jsonb_typeof(w.v) = 'string' and btrim(w.v #>> '{}') <> ''
     and not (w.k = any (array['id', 'program_id', 'plan_id', 'layout_id', 'needs_plan_id', 'kind', 'status', 'state', 'horizon', 'format', 'phase',
       'start_on', 'target_on', 'due_on', 'done_on', 'retrieved_at', 'approved_at', 'pinned_at', 'expires_at', 'at', 'reviewBy', 'on', 'confidence',
       'category', 'key', 'demandFrom', 'bearing', 'likelihood', 'impact', 'topic', 'version', 'sort', 'show_asks', 'deal', 'src']))
$$;

-- what a link sends: 0467's answer, each plan with its pictures
do $$ begin   -- a second run changes nothing (the house's rule; the independent review found the bare rename failed)
  if to_regprocedure('public.vision_share_payload_0467(public.vision_shares)') is null then
    alter function public.vision_share_payload(public.vision_shares) rename to vision_share_payload_0467; end if;
end $$;
revoke all on function public.vision_share_payload_0467(public.vision_shares) from public, anon, authenticated;
create or replace function public.vision_share_payload(s public.vision_shares)
returns jsonb language sql stable set search_path = public as $$
  with p as (select public.vision_share_payload_0467(s) j)
  -- BACKWARD COMPATIBLE: a plan with no pictures is sent exactly as 0467 sent it (no 'images' key), so every link without
  -- pictures keeps the same response and the same fingerprint — nothing reads as changed, nothing needs republishing.
  select case when not exists (select 1 from public.vision_plan_images i where i.tenant_id = s.tenant_id and i.plan_id = any(s.plan_ids)) then p.j
    else p.j || jsonb_build_object('plans', coalesce((
    select jsonb_agg(case when im.a is null then e else e || jsonb_build_object('images', im.a) end order by n)
      from jsonb_array_elements(coalesce(p.j -> 'plans', '[]'::jsonb)) with ordinality as x(e, n)
      left join lateral (select jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'caption', i.caption, 'label', i.label, 'src', i.data_url) order by i.sort, i.created_at) a
          from public.vision_plan_images i where i.plan_id = (e ->> 'id')::uuid and i.tenant_id = s.tenant_id) im on true), '[]'::jsonb)) end
  from p
$$;
revoke all on function public.vision_share_payload(public.vision_shares) from public, anon, authenticated;

-- what a published link sends now: 0472's, and a picture since deleted is gone at once (the gate only takes away)
do $$ begin
  if to_regprocedure('public.vision_share_live_0472(public.vision_shares)') is null then
    alter function public.vision_share_live(public.vision_shares) rename to vision_share_live_0472; end if;
end $$;
revoke all on function public.vision_share_live_0472(public.vision_shares) from public, anon, authenticated;
create or replace function public.vision_share_live(s public.vision_shares)
returns jsonb language sql stable set search_path = public as $$
  -- a plan published without pictures passes through untouched (backward compatible); one published with them keeps only
  -- the pictures that still exist
  with p as (select public.vision_share_live_0472(s) j)
  select case when not exists (select 1 from jsonb_array_elements(coalesce(p.j -> 'plans', '[]'::jsonb)) e where e ? 'images') then p.j
    else p.j || jsonb_build_object('plans', coalesce((
    select jsonb_agg(case when not (e ? 'images') then e else e || jsonb_build_object('images', coalesce((
        select jsonb_agg(im order by m) from jsonb_array_elements(e -> 'images') with ordinality as y(im, m)
         where exists (select 1 from public.vision_plan_images i where i.id = (im ->> 'id')::uuid and i.plan_id = (e ->> 'id')::uuid and i.tenant_id = s.tenant_id)), '[]'::jsonb)) end order by n)
      from jsonb_array_elements(coalesce(p.j -> 'plans', '[]'::jsonb)) with ordinality as x(e, n)), '[]'::jsonb)) end
  from p
$$;
revoke all on function public.vision_share_live(public.vision_shares) from public, anon, authenticated;

select public.record_migration('0478_a_plan_shows_its_pictures');
reset lock_timeout;   -- the paste's own wait, not the next query's in this editor
commit;  -- 0478
