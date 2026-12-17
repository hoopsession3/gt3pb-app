-- 0481 · THE DESIGN STUDIO: DESIGNS, THEIR REVISIONS, REFERENCES, PICTURES AND APPROVALS (DRAFT — HELD, see supabase/held.json)
--
-- Why (2026-12-15 foundation as the draft 0479; 2026-12-16 the studio, renumbered 0481 — 0480 is another change's): a
-- design is one structured document (lib/designStudio/model.ts — the room, its objects with position, rotation, size and
-- material, lighting, camera positions, signs and menu text, references and constraints), started from one of The
-- store's rooms. Every saved state is an immutable REVISION named by its content hash (sha256 of the document's stable
-- JSON, made by the app and re-checked by it on every read) and chained to its parent; a restore moves the head to an
-- earlier revision, so nothing is ever rewritten.
--
--   · design_documents: one per design, for a Store room (layout_id) and, to be shown, a plan (plan_id) — both of the
--     same business. head_hash is the current revision.
--   · design_revisions: append-only. No UPDATE, ever; a DELETE only as part of deleting its design. The parent must be a
--     revision of the same design (a composite key), so a chain can't cross designs or businesses.
--   · design_references: customer photos, floor plans and references attached to a design, each with its PROVENANCE —
--     actual (a photograph of the real space), conceptual (an interpretation), measured (real dimensions). The same
--     picture rules as a plan's pictures (0478): a WebP, JPEG or PNG data: URL of at most ~900 KB whose bytes are that
--     kind of image and whose header says 64–4,096 px a side (no decompression bombs); at most 12 a design.
--   · design_renders: a picture made FROM a revision (a geometric view now; a concept picture once the AI gateway is
--     plugged in) names that revision, so a picture that no longer shows the design is found by hash and marked
--     outdated. A concept render must say how it was made. Kept or deleted, never edited. Its words are never in it:
--     signs are text in the revision, drawn over pictures.
--   · design_approvals: an owner or admin approves ONE saved revision. Publishing it makes its picture one of the plan's
--     pictures (0478's vision_plan_images), so it reaches a partner only under the Deal Room's publication contract
--     (0472/0478): on a link only after the link is reviewed and published again; deleted, gone from every link at once.
--     An approval names its revision and approver forever; only the picture it published and when may be set later.
--   · Every table: the house tenancy (stamp_tenant, the restrictive "tenant isolation" policy), owners and admins only
--     (is_admin, which includes the two-step check), nothing for signed-out people, no TRUNCATE/TRIGGER/REFERENCES for
--     the API role (as 0477), nothing for the reporting role (bi_readonly, as 0478). The guards are SECURITY INVOKER
--     with EXECUTE revoked, and check same-business links under the caller's own row security: the count of callable
--     SECURITY DEFINER functions is unchanged. 0478's header reader (image_header_dims — immutable, not a definer) is
--     made callable by the API role so an invoker guard can use it, and REPLACED so it reads at most the first 64 KB of
--     what it is given (review, 2026-12-16: callable as /rpc/image_header_dims, its JPEG marker walk read the whole
--     input — 4 MiB took 1.3 s). Every caller passes at most ~65 KB already (0478's guard and these), and a header is in
--     the first bytes; a JPEG whose size marker sits past 64 KB is refused, as an oversized header should be.
--   · Publishing is ONE statement (design_publish, security invoker): the plan picture is made from the approved
--     revision's own render, the approval records it, and an earlier studio picture of the design leaves its plan — all
--     or nothing, under a lock on the design; asked again it answers the picture it already made (no duplicates).
--
-- Rollback: drop table public.design_approvals, public.design_renders, public.design_references, public.design_revisions,
--   public.design_documents cascade; drop function public.design_documents_guard(), public.design_revisions_guard(),
--   public.design_renders_guard(), public.design_references_guard(), public.design_approvals_guard(); revoke execute on
--   function public.image_header_dims(bytea) from authenticated; re-run 0478's image_header_dims (uncapped); drop function
--   public.design_publish(uuid, uuid, text, text); take 0481 off the ledger. A picture already published to a plan stays
--   a plan picture (0478) until removed there.
-- lock-timeout: 5s — new tables, but their foreign keys take short locks on tenants, store_layouts, vision_plans and
--   vision_plan_images while they are made; a busy table makes the paste stop and wait to be run again, not queue others
-- changelog: none — the Design Studio; reviewed before it ships

set lock_timeout = '5s';

-- 0478's header reader, the same answers for the same first bytes, reading at most 64 KB (see the header).
create or replace function public.image_header_dims(b bytea) returns int[] language plpgsql immutable set search_path = public as $$
declare n int; i int; m int; len int;
begin
  b := substr(b, 1, 65536);
  n := length(b);
  if n >= 24 and substr(b, 1, 8) = '\x89504e470d0a1a0a'::bytea then
    return array[(get_byte(b,16)<<24)|(get_byte(b,17)<<16)|(get_byte(b,18)<<8)|get_byte(b,19), (get_byte(b,20)<<24)|(get_byte(b,21)<<16)|(get_byte(b,22)<<8)|get_byte(b,23)];
  end if;
  if n >= 30 and substr(b, 1, 4) = '\x52494646'::bytea and substr(b, 9, 4) = '\x57454250'::bytea then
    if substr(b, 13, 4) = '\x56503820'::bytea then
      return array[(get_byte(b,26)|(get_byte(b,27)<<8)) & 16383, (get_byte(b,28)|(get_byte(b,29)<<8)) & 16383];
    elsif substr(b, 13, 4) = '\x5650384c'::bytea then
      return array[1 + (get_byte(b,21) | ((get_byte(b,22) & 63) << 8)), 1 + ((get_byte(b,22) >> 6) | (get_byte(b,23) << 2) | ((get_byte(b,24) & 15) << 10))];
    elsif substr(b, 13, 4) = '\x56503858'::bytea then
      return array[1 + (get_byte(b,24)|(get_byte(b,25)<<8)|(get_byte(b,26)<<16)), 1 + (get_byte(b,27)|(get_byte(b,28)<<8)|(get_byte(b,29)<<16))];
    end if;
    return null;
  end if;
  if n >= 4 and get_byte(b,0) = 255 and get_byte(b,1) = 216 then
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
grant execute on function public.image_header_dims(bytea) to authenticated;

create table if not exists public.design_documents (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  name        text not null check (length(btrim(name)) between 1 and 160),
  layout_id   uuid references public.store_layouts(id) on delete set null,
  plan_id     uuid references public.vision_plans(id) on delete set null,
  head_hash   text check (head_hash is null or head_hash ~ '^[0-9a-f]{64}$'),
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (tenant_id, id)
);
create index if not exists design_documents_by_tenant on public.design_documents (tenant_id, updated_at desc);
create index if not exists design_documents_layout on public.design_documents (layout_id);
create index if not exists design_documents_plan on public.design_documents (plan_id);

create table if not exists public.design_revisions (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  document_id  uuid not null,
  hash         text not null check (hash ~ '^[0-9a-f]{64}$'),
  parent_hash  text check (parent_hash is null or parent_hash ~ '^[0-9a-f]{64}$'),
  body         jsonb not null check (jsonb_typeof(body) = 'object' and coalesce(body ->> 'schema', '') = '1' and length(body::text) <= 1000000),
  note         text check (note is null or length(note) <= 200),
  created_by   uuid not null default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (tenant_id, document_id, hash),
  unique (document_id, hash),
  foreign key (tenant_id, document_id) references public.design_documents (tenant_id, id) on delete cascade,
  foreign key (tenant_id, document_id, parent_hash) references public.design_revisions (tenant_id, document_id, hash),
  check (parent_hash is distinct from hash)
);
create index if not exists design_revisions_by_doc on public.design_revisions (document_id, created_at);
create index if not exists design_revisions_parent on public.design_revisions (tenant_id, document_id, parent_hash);

-- A picture as 0478 keeps one: a WebP, JPEG or PNG data: URL, at most ~900 KB, whose first bytes really are that kind.
create table if not exists public.design_references (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  document_id  uuid not null,
  role         text not null check (role in ('photo', 'floor_plan', 'reference')),
  provenance   text not null check (provenance in ('actual', 'conceptual', 'measured')),
  label        text not null check (length(btrim(label)) between 1 and 80),
  caption      text check (caption is null or length(caption) <= 200),
  data_url     text not null check (data_url ~ '^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$' and length(data_url) <= 900000
                 and encode(decode(substr(data_url, strpos(data_url, ',') + 1, 16), 'base64'), 'hex') ~ '^(ffd8ff|89504e47|52494646........57454250)'),
  created_by   uuid not null default auth.uid(),
  created_at   timestamptz not null default now(),
  foreign key (tenant_id, document_id) references public.design_documents (tenant_id, id) on delete cascade,
  -- what a role may honestly claim (lib/designStudio/references ROLE_PROVENANCE)
  check ((role = 'photo' and provenance in ('actual', 'conceptual')) or (role = 'floor_plan' and provenance in ('measured', 'conceptual')) or (role = 'reference' and provenance in ('conceptual', 'actual')))
);
create index if not exists design_references_by_doc on public.design_references (document_id, created_at);
create index if not exists design_references_doc_fk on public.design_references (tenant_id, document_id);   -- the (tenant_id, document_id) foreign key's own index (R30)

create table if not exists public.design_renders (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  document_id    uuid not null,
  revision_hash  text not null,
  kind           text not null check (kind in ('geometric', 'concept')),
  camera         text check (camera is null or camera ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  data_url       text check (data_url is null or (data_url ~ '^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$' and length(data_url) <= 900000
                   and encode(decode(substr(data_url, strpos(data_url, ',') + 1, 16), 'base64'), 'hex') ~ '^(ffd8ff|89504e47|52494646........57454250)')),
  storage_path   text check (storage_path is null or length(storage_path) <= 400),
  provenance     jsonb not null default '{}'::jsonb check (jsonb_typeof(provenance) = 'object' and length(provenance::text) <= 8000),
  created_by     uuid not null default auth.uid(),
  created_at     timestamptz not null default now(),
  foreign key (tenant_id, document_id, revision_hash) references public.design_revisions (tenant_id, document_id, hash) on delete cascade,
  -- A concept picture always says how it was made.
  check (kind = 'geometric' or coalesce(jsonb_typeof(provenance -> 'model') = 'string' and provenance ->> 'prompt_hash' ~ '^[0-9a-f]{64}$' and jsonb_typeof(provenance -> 'source_refs') = 'array', false))
);
create index if not exists design_renders_by_revision on public.design_renders (tenant_id, document_id, revision_hash);

create table if not exists public.design_approvals (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  document_id    uuid not null,
  revision_hash  text not null,
  note           text check (note is null or length(note) <= 200),
  approved_by    uuid not null default auth.uid(),
  approved_at    timestamptz not null default now(),
  plan_image_id  uuid references public.vision_plan_images(id) on delete set null,
  published_at   timestamptz,
  foreign key (tenant_id, document_id, revision_hash) references public.design_revisions (tenant_id, document_id, hash) on delete cascade
);
create index if not exists design_approvals_by_doc on public.design_approvals (document_id, approved_at desc);
create index if not exists design_approvals_revision on public.design_approvals (tenant_id, document_id, revision_hash);
create index if not exists design_approvals_image on public.design_approvals (plan_image_id);

-- The head names a revision of this design (deferred: a design is made, then its first revision, then its head).
alter table public.design_documents drop constraint if exists design_documents_head_fk;
alter table public.design_documents add constraint design_documents_head_fk foreign key (tenant_id, id, head_hash)
  references public.design_revisions (tenant_id, document_id, hash) deferrable initially deferred;
create index if not exists design_documents_head on public.design_documents (tenant_id, id, head_hash);

-- ── guards (SECURITY INVOKER: a same-business check reads under the caller's own row security) ────────────────────
-- A design keeps its business and its author; its room and plan are its own business's.
create or replace function public.design_documents_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_at := now(); new.updated_at := now();
  else
    if new.tenant_id is distinct from old.tenant_id or new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then
      raise exception 'A design keeps its business and its author.' using errcode = 'PT403';
    end if;
    new.updated_at := now();
  end if;
  if new.layout_id is not null and new.layout_id is distinct from (case when tg_op = 'UPDATE' then old.layout_id end)
     and not exists (select 1 from public.store_layouts l where l.id = new.layout_id and l.tenant_id = new.tenant_id) then
    raise exception 'No such room.' using errcode = 'PT404';
  end if;
  if new.plan_id is not null and new.plan_id is distinct from (case when tg_op = 'UPDATE' then old.plan_id end)
     and not exists (select 1 from public.vision_plans p where p.id = new.plan_id and p.tenant_id = new.tenant_id) then
    raise exception 'No such plan.' using errcode = 'PT404';
  end if;
  return new;
end $$;
revoke all on function public.design_documents_guard() from public, anon, authenticated;
drop trigger if exists design_documents_guard on public.design_documents;
create trigger design_documents_guard before insert or update on public.design_documents for each row execute function public.design_documents_guard();

-- A revision is history: never edited; deleted only with its design (the cascade runs after the design is gone).
create or replace function public.design_revisions_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_at := now();
    return new;
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'A design revision is immutable: save a new one.' using errcode = 'PT409';
  end if;
  if exists (select 1 from public.design_documents d where d.id = old.document_id) then
    raise exception 'A design revision is kept while its design exists.' using errcode = 'PT409';
  end if;
  return old;
end $$;
revoke all on function public.design_revisions_guard() from public, anon, authenticated;
drop trigger if exists design_revisions_guard on public.design_revisions;
create trigger design_revisions_guard before insert or update or delete on public.design_revisions for each row execute function public.design_revisions_guard();

-- A reference: its header must say a real size (0478's rule), at most 12 a design; only its words and provenance change.
create or replace function public.design_references_guard() returns trigger
language plpgsql set search_path = public as $$
declare d int[];
begin
  if tg_op = 'UPDATE' then
    if new.tenant_id is distinct from old.tenant_id or new.document_id is distinct from old.document_id or new.data_url is distinct from old.data_url
       or new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then
      raise exception 'A reference keeps its picture and its design — add a new one.' using errcode = 'PT409';
    end if;
    return new;
  end if;
  new.created_by := coalesce(auth.uid(), new.created_by);
  new.created_at := now();
  d := public.image_header_dims(decode(substr(new.data_url, strpos(new.data_url, ',') + 1, least(length(new.data_url) - strpos(new.data_url, ','), 87384)), 'base64'));
  if d is null or d[1] not between 64 and 4096 or d[2] not between 64 and 4096 or d[1]::bigint * d[2] > 16777216 then
    raise exception 'That isn''t a picture GT3 can keep (its size must be 64–4,096 pixels a side).' using errcode = 'PT422';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('design_references:' || new.document_id::text, 0));
  if (select count(*) from public.design_references r where r.document_id = new.document_id) >= 12 then
    raise exception 'A design holds at most 12 references.' using errcode = 'PT422';
  end if;
  return new;
end $$;
revoke all on function public.design_references_guard() from public, anon, authenticated;
drop trigger if exists design_references_guard on public.design_references;
create trigger design_references_guard before insert or update on public.design_references for each row execute function public.design_references_guard();

-- A render is kept or deleted, never edited (a new picture is a new render); a picture it carries has a real size.
create or replace function public.design_renders_guard() returns trigger
language plpgsql set search_path = public as $$
declare d int[];
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_at := now();
    if new.data_url is not null then
      d := public.image_header_dims(decode(substr(new.data_url, strpos(new.data_url, ',') + 1, least(length(new.data_url) - strpos(new.data_url, ','), 87384)), 'base64'));
      if d is null or d[1] not between 64 and 4096 or d[2] not between 64 and 4096 or d[1]::bigint * d[2] > 16777216 then
        raise exception 'That isn''t a picture GT3 can keep (its size must be 64–4,096 pixels a side).' using errcode = 'PT422';
      end if;
    end if;
    return new;
  end if;
  raise exception 'A render is never edited: make a new one.' using errcode = 'PT409';
end $$;
revoke all on function public.design_renders_guard() from public, anon, authenticated;
drop trigger if exists design_renders_guard on public.design_renders;
create trigger design_renders_guard before insert or update on public.design_renders for each row execute function public.design_renders_guard();

-- An approval is a decision on record: who, which revision, when — never changed. Only the picture it published (a plan
-- picture of the same business) and when may be set; it is deleted only with its design.
create or replace function public.design_approvals_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.approved_by := auth.uid();
    if new.approved_by is null then raise exception 'An approval is a signed-in person''s.' using errcode = 'PT403'; end if;
    new.approved_at := now();
    new.plan_image_id := null; new.published_at := null;   -- published only after it is approved
    return new;
  end if;
  if tg_op = 'DELETE' then
    if exists (select 1 from public.design_documents d where d.id = old.document_id) then
      raise exception 'An approval is kept while its design exists.' using errcode = 'PT409';
    end if;
    return old;
  end if;
  if new.tenant_id is distinct from old.tenant_id or new.document_id is distinct from old.document_id or new.revision_hash is distinct from old.revision_hash
     or new.approved_by is distinct from old.approved_by or new.approved_at is distinct from old.approved_at or new.note is distinct from old.note then
    raise exception 'An approval names its revision and its approver for good — approve again instead.' using errcode = 'PT409';
  end if;
  if new.plan_image_id is not null and new.plan_image_id is distinct from old.plan_image_id
     and not exists (select 1 from public.vision_plan_images i where i.id = new.plan_image_id and i.tenant_id = new.tenant_id) then
    raise exception 'No such plan picture.' using errcode = 'PT404';
  end if;
  if new.plan_image_id is distinct from old.plan_image_id and new.plan_image_id is not null then new.published_at := now(); end if;
  return new;
end $$;
revoke all on function public.design_approvals_guard() from public, anon, authenticated;
drop trigger if exists design_approvals_guard on public.design_approvals;
create trigger design_approvals_guard before insert or update or delete on public.design_approvals for each row execute function public.design_approvals_guard();

-- ── access: owners and admins, one business; nothing signed out ───────────────────────────────────────────────────
-- Row security on, said per table where the drift gate reads it (the loop below says it again; both are idempotent).
alter table public.design_documents enable row level security;
alter table public.design_revisions enable row level security;
alter table public.design_references enable row level security;
alter table public.design_renders enable row level security;
alter table public.design_approvals enable row level security;
do $$
declare t text;
begin
  foreach t in array array['design_documents','design_revisions','design_references','design_renders','design_approvals'] loop
    execute format('drop trigger if exists stamp_tenant_tg on public.%I', t);
    execute format('create trigger stamp_tenant_tg before insert on public.%I for each row execute function public.stamp_tenant()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "design admin" on public.%I', t);
    execute format('create policy "design admin" on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
    execute format('drop policy if exists "tenant isolation" on public.%I', t);
    execute format('create policy "tenant isolation" on public.%I as restrictive for all using (tenant_id = (select public.effective_tenant())) with check (tenant_id = (select public.effective_tenant()))', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    -- 0047's default privileges give the reporting role SELECT on every new table (and it may bypass RLS): not these.
    if exists (select 1 from pg_roles where rolname = 'bi_readonly') then execute format('revoke all on public.%I from bi_readonly', t); end if;
  end loop;
end $$;
-- Audit lines for designs and approvals (revisions, references and renders are records themselves, and carry pictures
-- too large for a line).
drop trigger if exists admin_audit_design_documents on public.design_documents;
create trigger admin_audit_design_documents after insert or update or delete on public.design_documents for each row execute function public.log_admin_audit();
drop trigger if exists admin_audit_design_approvals on public.design_approvals;
create trigger admin_audit_design_approvals after insert or update or delete on public.design_approvals for each row execute function public.log_admin_audit();

grant select, insert, update, delete on public.design_documents to authenticated;
grant select, insert on public.design_revisions to authenticated;
grant select, insert, update, delete on public.design_references to authenticated;
grant select, insert, delete on public.design_renders to authenticated;
grant select, insert, update on public.design_approvals to authenticated;

-- ── publishing, all or nothing ────────────────────────────────────────────────────────────────────────────────────
-- An approved revision's render becomes its plan's studio picture: the bytes are the render's own (never sent again), the
-- label must name the approved revision, the approval records the picture, and the design's earlier studio pictures
-- leave the plan (so every link, at once — 0478). One design publishes one at a time (the row lock); asked again for an
-- approval that already published, it answers that picture. SECURITY INVOKER: the caller's own row security decides
-- (owners and admins of the design's business), and 0478's guard checks the picture.
create or replace function public.design_publish(p_approval uuid, p_render uuid, p_label text, p_caption text) returns uuid
language plpgsql set search_path = public as $$
declare a public.design_approvals; r public.design_renders; d public.design_documents; img uuid; old uuid;
begin
  select * into a from public.design_approvals where id = p_approval;
  if not found then raise exception 'No such approval.' using errcode = 'PT404'; end if;
  select * into d from public.design_documents where id = a.document_id for update;
  if not found then raise exception 'No such design.' using errcode = 'PT404'; end if;
  select * into a from public.design_approvals where id = p_approval;   -- read again under the lock
  if a.plan_image_id is not null and exists (select 1 from public.vision_plan_images i where i.id = a.plan_image_id) then
    return a.plan_image_id;                                              -- already published: the same picture, no second one
  end if;
  if d.plan_id is null then raise exception 'Choose the plan this design is for first.' using errcode = 'PT422'; end if;
  select * into r from public.design_renders where id = p_render and document_id = a.document_id;
  if not found or r.revision_hash <> a.revision_hash or r.data_url is null then
    raise exception 'That picture isn''t of the approved revision.' using errcode = 'PT422';
  end if;
  if position(left(a.revision_hash, 8) in coalesce(p_label, '')) = 0 then
    raise exception 'The picture''s label must name the approved revision.' using errcode = 'PT422';
  end if;
  insert into public.vision_plan_images (plan_id, kind, label, caption, data_url)
    values (d.plan_id, case when r.kind = 'concept' then 'concept' else 'render' end, p_label, p_caption, r.data_url)
    returning id into img;
  update public.design_approvals set plan_image_id = img where id = a.id;
  for old in select x.plan_image_id from public.design_approvals x where x.document_id = a.document_id and x.id <> a.id and x.plan_image_id is not null loop
    delete from public.vision_plan_images where id = old;
  end loop;
  return img;
end $$;
revoke all on function public.design_publish(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.design_publish(uuid, uuid, text, text) to authenticated;

select public.record_migration('0481_design_studio');
reset lock_timeout;
