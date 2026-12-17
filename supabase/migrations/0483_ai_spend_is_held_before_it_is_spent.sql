set lock_timeout = '5s';
-- 0483 · AI SPEND IS HELD BEFORE IT IS SPENT, AND A CONCEPT PICTURE AN AI MADE IS A DRAFT, NEVER A LINK'S
--
-- Why (2026-12-16, after PR #147 put the AI gateway's workload identity live): the first paid gateway work the owner
-- approved is small and bounded — a $5 evaluation of image-editing models, and at most $1 of it to correct the GVL concept
-- pictures (0478). lib/aiGateway refuses every paid call without a reservation, and says an in-memory reserver is not
-- acceptable: the holds must survive a function's death and be shared by every instance. Nothing in the database held
-- money before it was spent (ai_usage, 0190, is a log written after a call), so this is that ledger.
--
-- What it holds (one business's rows, 0480's rules: tenant_id stamped, the restrictive "tenant isolation" policy, no
-- TRUNCATE/TRIGGER/REFERENCES for the API roles, definer functions that act only on the business they are told):
--   · ai_spend_caps         — the caps, per business: 'total' (the $5 = 500 cents) and one 'opportunity:<tag>' row per
--                             APPROVED opportunity (gvl-correction = 100 cents, image-eval = 400 cents). No 'total' row, or
--                             no row for the opportunity asked, → nothing can be reserved (default deny: the opportunity
--                             list is an allow-list, so a variant like 'gvl-correction-2' or 'GVL-correction' can't slip
--                             past its sub-cap; opportunity tags are lower-case by rule).
--   · ai_spend_reservations — one row per paid call: held → settled (what it cost) or released (refused before it could
--                             cost). Attributed: entity (the business), opportunity, capability, model, operation.
--                             At most ONE held per business (a unique index — two requests at once: one dispatches).
--                             A call is recorded at most at what was reserved (the per-call cap): what the provider
--                             REPORTED beyond that is kept in reported_cents and flagged (over_reserved), never hidden,
--                             and never lets the caps be passed.
--   · vision_plan_image_drafts — a concept picture an AI edited from a plan's picture: always a NEW row, provenance
--                             'conceptual', linked to the source picture, the model, the prompt's SHA-256 and its
--                             reservation. Nothing publishes it: vision_share_payload (0478) reads vision_plan_images
--                             only, so a draft reaches no link. Promoting one is a person's later, separate act.
-- Writes come only from the server (service_role, the owner/admin routes); owners and admins read their own business's rows.
--
-- Functions (service_role only; each takes the business explicitly and acts on nothing else):
--   ai_spend_reserve(tenant, worst_cents, entity, opportunity, capability, model, operation, by) → id, or refuses with
--     PT409 (one already in flight), PT402 (a cap would be passed), PT403 (no cap set), PT422 (a bad amount or tag).
--   ai_spend_settle(tenant, id, actual_cents) → over_reserved (records least(actual, reserved); keeps the report);
--   ai_spend_release(tenant, id, reason).
--   ai_spend_sweep()   — a hold older than 15 minutes (its function died mid-call) is settled at its worst case: the
--                        provider may have charged, so it is counted, never forgotten. Every 10 minutes ('ai-spend-sweep').
--   ai_gateway_watchdog() — the automated identity check (app/api/ai-gateway/probe) stamps ops_heartbeat id 2 each run;
--                        no stamp in two hours raises one alert (kind 'ai_gateway_stale'). Every 30 minutes.
--
-- HELD (supabase/held.json) until the owner authorises the paid evaluation. Applying it changes nothing for anyone:
-- the routes stay default-deny while AI_SPEND_PAUSED is not exactly "false".
-- Rollback: select cron.unschedule('ai-spend-sweep'); select cron.unschedule('ai-gateway-watchdog');
--   drop table public.vision_plan_image_drafts, public.ai_spend_reservations, public.ai_spend_caps;
--   drop function public.ai_spend_reserve(uuid, numeric, text, text, text, text, text, uuid),
--     public.ai_spend_settle(uuid, uuid, numeric), public.ai_spend_release(uuid, uuid, text), public.ai_spend_sweep(),
--     public.ai_gateway_watchdog(), public.vision_plan_image_draft_guard(), public.ai_spend_tag_ok(text);
--   delete from public.ops_heartbeat where id = 2; take 0483 off the ledger.
-- lock-timeout: above. Locks: new tables only, and a row in ops_heartbeat's neighbourhood (none taken on it).
-- changelog: none — nothing anyone sees changes until paid spend is switched on

create or replace function public.ai_spend_tag_ok(t text) returns boolean language sql immutable set search_path = public as $$
  select t is not null and t ~ '^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,79}$'
$$;
revoke all on function public.ai_spend_tag_ok(text) from public, anon, authenticated;

create table if not exists public.ai_spend_caps (
  tenant_id  uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  scope      text not null check (scope = 'total' or scope ~ '^opportunity:[a-z0-9][a-z0-9-]{0,40}$'),
  cap_cents  numeric not null check (cap_cents >= 0 and cap_cents <= 10000),
  note       text check (length(note) <= 200),
  set_at     timestamptz not null default now(),
  primary key (tenant_id, scope)
);
insert into public.ai_spend_caps (tenant_id, scope, cap_cents, note) values
  ('00000000-0000-0000-0000-000000000001', 'total', 500, 'the approved $5 evaluation of AI image editing'),
  ('00000000-0000-0000-0000-000000000001', 'opportunity:gvl-correction', 100, 'at most $1 of it: correcting the GVL concept pictures'),
  ('00000000-0000-0000-0000-000000000001', 'opportunity:image-eval', 400, 'the rest: evaluating the image-editing models')
on conflict (tenant_id, scope) do nothing;

create table if not exists public.ai_spend_reservations (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  status          text not null default 'held' check (status in ('held', 'settled', 'released')),
  reserved_cents  numeric not null check (reserved_cents > 0 and reserved_cents <= 500),
  actual_cents    numeric check (actual_cents >= 0 and actual_cents <= reserved_cents),   -- counted: never above the hold
  reported_cents  numeric check (reported_cents >= 0 and reported_cents <= 1000000),      -- what the provider reported
  over_reserved   boolean generated always as (coalesce(reported_cents, 0) > reserved_cents) stored,
  entity          text not null check (public.ai_spend_tag_ok(entity)),
  opportunity     text not null check (opportunity ~ '^[a-z0-9][a-z0-9-]{0,40}$'),
  capability      text not null check (public.ai_spend_tag_ok(capability)),
  model           text not null check (public.ai_spend_tag_ok(model)),
  operation       text not null check (public.ai_spend_tag_ok(operation)),
  reason          text check (length(reason) <= 120),
  created_by      uuid,
  created_at      timestamptz not null default now(),
  closed_at       timestamptz,
  check ((status = 'held') = (closed_at is null)),
  check (status <> 'settled' or actual_cents is not null)
);
-- ONE IN FLIGHT per business: a second hold while one is open is refused by the index itself, whatever the timing.
create unique index if not exists ai_spend_one_in_flight on public.ai_spend_reservations (tenant_id) where status = 'held';
create index if not exists ai_spend_reservations_tenant_opportunity on public.ai_spend_reservations (tenant_id, opportunity);

create table if not exists public.vision_plan_image_drafts (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  plan_id          uuid not null references public.vision_plans(id) on delete cascade,
  source_image_id  uuid references public.vision_plan_images(id) on delete set null,
  kind             text not null default 'concept' check (kind = 'concept'),
  provenance       text not null default 'conceptual' check (provenance = 'conceptual'),
  label            text not null check (length(btrim(label)) between 1 and 160),
  -- 0478's rule for a picture's bytes: a WebP, JPEG or PNG data: URL, at most ~900 KB, whose first bytes really are one
  data_url         text not null check (data_url ~ '^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$' and length(data_url) <= 900000
                     and encode(decode(substr(data_url, strpos(data_url, ',') + 1, 16), 'base64'), 'hex') ~ '^(ffd8ff|89504e47|52494646........57454250)'),
  model            text not null check (public.ai_spend_tag_ok(model)),
  prompt_sha256    text not null check (prompt_sha256 ~ '^[0-9a-f]{64}$'),
  source_sha256    text check (source_sha256 ~ '^[0-9a-f]{64}$'),
  reservation_id   uuid not null references public.ai_spend_reservations(id),
  created_by       uuid,
  created_at       timestamptz not null default now()
);
create index if not exists vision_plan_image_drafts_plan on public.vision_plan_image_drafts (plan_id, created_at desc);
create index if not exists vision_plan_image_drafts_source on public.vision_plan_image_drafts (source_image_id);
create index if not exists vision_plan_image_drafts_reservation on public.vision_plan_image_drafts (reservation_id);

drop trigger if exists stamp_tenant_tg on public.ai_spend_caps;
create trigger stamp_tenant_tg before insert on public.ai_spend_caps for each row execute function public.stamp_tenant();
drop trigger if exists stamp_tenant_tg on public.ai_spend_reservations;
create trigger stamp_tenant_tg before insert on public.ai_spend_reservations for each row execute function public.stamp_tenant();
drop trigger if exists stamp_tenant_tg on public.vision_plan_image_drafts;
create trigger stamp_tenant_tg before insert on public.vision_plan_image_drafts for each row execute function public.stamp_tenant();

-- A draft is written once and never changed (delete it instead); its plan, source picture and reservation are its own
-- business's; its source picture is a picture of the same plan; its reservation was settled (it was paid for); its
-- header says a real size (0478's rule, no decompression bombs).
create or replace function public.vision_plan_image_draft_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare d int[];
begin
  if tg_op = 'UPDATE' then raise exception 'A draft picture is never changed — add a new one.' using errcode = 'PT403'; end if;
  if not exists (select 1 from public.vision_plans p where p.id = new.plan_id and p.tenant_id = new.tenant_id) then
    raise exception 'No such plan.' using errcode = 'PT404';
  end if;
  if new.source_image_id is not null and not exists (select 1 from public.vision_plan_images i
      where i.id = new.source_image_id and i.plan_id = new.plan_id and i.tenant_id = new.tenant_id) then
    raise exception 'No such picture on that plan.' using errcode = 'PT404';
  end if;
  if not exists (select 1 from public.ai_spend_reservations r where r.id = new.reservation_id and r.tenant_id = new.tenant_id and r.status = 'settled') then
    raise exception 'A draft names the settled reservation that paid for it.' using errcode = 'PT422';
  end if;
  d := public.image_header_dims(decode(substr(new.data_url, strpos(new.data_url, ',') + 1, least(length(new.data_url) - strpos(new.data_url, ','), 87384)), 'base64'));
  if d is null or d[1] not between 64 and 4096 or d[2] not between 64 and 4096 or d[1]::bigint * d[2] > 16777216 then
    raise exception 'That isn''t a picture GT3 can show (its size must be 64–4,096 pixels a side).' using errcode = 'PT422';
  end if;
  return new;
end $$;
revoke all on function public.vision_plan_image_draft_guard() from public, anon, authenticated;
drop trigger if exists vision_plan_image_drafts_guard on public.vision_plan_image_drafts;
create trigger vision_plan_image_drafts_guard before insert or update on public.vision_plan_image_drafts
  for each row execute function public.vision_plan_image_draft_guard();

-- Row-level security: owners and admins (is_admin(), 0035) read their own business's rows (and may delete a draft); the
-- restrictive "tenant isolation" policy bounds them to it (0480's rule); nobody signed in writes the
-- ledger or the caps, or adds a draft — the server does, as service_role, after its own owner check.
alter table public.ai_spend_caps enable row level security;
alter table public.ai_spend_reservations enable row level security;
alter table public.vision_plan_image_drafts enable row level security;
drop policy if exists "owner read" on public.ai_spend_caps;
drop policy if exists "admin read" on public.ai_spend_caps;
create policy "admin read" on public.ai_spend_caps for select using ((select public.is_admin()));
drop policy if exists "owner read" on public.ai_spend_reservations;
drop policy if exists "admin read" on public.ai_spend_reservations;
create policy "admin read" on public.ai_spend_reservations for select using ((select public.is_admin()));
drop policy if exists "owner read" on public.vision_plan_image_drafts;
drop policy if exists "admin read" on public.vision_plan_image_drafts;
create policy "admin read" on public.vision_plan_image_drafts for select using ((select public.is_admin()));
drop policy if exists "owner delete" on public.vision_plan_image_drafts;
drop policy if exists "admin delete" on public.vision_plan_image_drafts;
create policy "admin delete" on public.vision_plan_image_drafts for delete using ((select public.is_admin()));
do $$ declare t text; begin
  foreach t in array array['ai_spend_caps', 'ai_spend_reservations', 'vision_plan_image_drafts'] loop
    execute format('drop policy if exists "tenant isolation" on public.%I', t);
    execute format('create policy "tenant isolation" on public.%I as restrictive for all using (tenant_id = (select public.effective_tenant())) with check (tenant_id = (select public.effective_tenant()))', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    if exists (select 1 from pg_roles where rolname = 'bi_readonly') then execute format('revoke all on public.%I from bi_readonly', t); end if;
  end loop;
end $$;
grant delete on public.vision_plan_image_drafts to authenticated;

-- ── the ledger's doors (service_role only) ─────────────────────────────────────────────────────────────────────────
create or replace function public.ai_spend_reserve(p_tenant uuid, p_worst_cents numeric, p_entity text, p_opportunity text,
  p_capability text, p_model text, p_operation text, p_by uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare cap numeric; opp_cap numeric; spent numeric; opp_spent numeric; rid uuid;
begin
  if p_tenant is null or not exists (select 1 from public.tenants where id = p_tenant) then
    raise exception 'ai_spend: no such business' using errcode = 'PT404';
  end if;
  if p_worst_cents is null or not (p_worst_cents > 0 and p_worst_cents <= 500) then
    raise exception 'ai_spend: the worst case must be above 0 and at most 500 cents' using errcode = 'PT422';
  end if;
  if not (public.ai_spend_tag_ok(p_entity) and coalesce(p_opportunity ~ '^[a-z0-9][a-z0-9-]{0,40}$', false) and public.ai_spend_tag_ok(p_capability)
          and public.ai_spend_tag_ok(p_model) and public.ai_spend_tag_ok(p_operation)) then
    raise exception 'ai_spend: every tag must be a short id' using errcode = 'PT422';
  end if;
  -- one business's holds are decided one at a time: the cap check and the insert can't interleave
  perform pg_advisory_xact_lock(hashtextextended('ai_spend:' || p_tenant::text, 0));
  if exists (select 1 from public.ai_spend_reservations where tenant_id = p_tenant and status = 'held') then
    raise exception 'ai_spend_in_flight: another paid call is in flight' using errcode = 'PT409';
  end if;
  select cap_cents into cap from public.ai_spend_caps where tenant_id = p_tenant and scope = 'total';
  if cap is null then raise exception 'ai_spend_no_cap: no spend cap is set' using errcode = 'PT403'; end if;
  -- what counts against a cap: every hold still open at its worst case, every settled call at what it cost
  select coalesce(sum(case status when 'held' then reserved_cents when 'settled' then actual_cents else 0 end), 0) into spent
    from public.ai_spend_reservations where tenant_id = p_tenant;
  if spent + p_worst_cents > cap then
    raise exception 'ai_spend_cap: the % cent cap would be passed (% spent or held, % asked)', cap, spent, p_worst_cents using errcode = 'PT402';
  end if;
  -- the opportunity must be an approved one: its own cap row (an allow-list — no row, no spend)
  select cap_cents into opp_cap from public.ai_spend_caps where tenant_id = p_tenant and scope = 'opportunity:' || p_opportunity;
  if opp_cap is null then raise exception 'ai_spend_no_cap: % is not an approved opportunity (no cap row)', p_opportunity using errcode = 'PT403'; end if;
  begin
    select coalesce(sum(case status when 'held' then reserved_cents when 'settled' then actual_cents else 0 end), 0) into opp_spent
      from public.ai_spend_reservations where tenant_id = p_tenant and opportunity = p_opportunity;
    if opp_spent + p_worst_cents > opp_cap then
      raise exception 'ai_spend_cap: the % cent cap for % would be passed (% spent or held, % asked)', opp_cap, p_opportunity, opp_spent, p_worst_cents using errcode = 'PT402';
    end if;
  end;
  insert into public.ai_spend_reservations (tenant_id, reserved_cents, entity, opportunity, capability, model, operation, created_by)
    values (p_tenant, p_worst_cents, p_entity, p_opportunity, p_capability, p_model, p_operation, p_by) returning id into rid;
  return rid;
end $$;

create or replace function public.ai_spend_settle(p_tenant uuid, p_id uuid, p_actual_cents numeric) returns boolean
language plpgsql security definer set search_path = public as $$
declare over boolean;
begin
  if p_actual_cents is null or p_actual_cents < 0 or p_actual_cents = 'NaN'::numeric then raise exception 'ai_spend: a cost is 0 or more cents' using errcode = 'PT422'; end if;
  -- counted at most at the hold (the per-call cap); what was reported is kept, and flags over_reserved when above it
  update public.ai_spend_reservations set status = 'settled', actual_cents = least(p_actual_cents, reserved_cents),
      reported_cents = least(p_actual_cents, 1000000), closed_at = now()
    where id = p_id and tenant_id = p_tenant and status = 'held' returning over_reserved into over;
  if not found then raise exception 'ai_spend: no open hold %', p_id using errcode = 'PT404'; end if;
  return over;
end $$;

create or replace function public.ai_spend_release(p_tenant uuid, p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.ai_spend_reservations set status = 'released', reason = left(coalesce(p_reason, ''), 120), closed_at = now()
    where id = p_id and tenant_id = p_tenant and status = 'held';
  if not found then raise exception 'ai_spend: no open hold %', p_id using errcode = 'PT404'; end if;
end $$;

-- A hold whose function died mid-call: the provider may have charged. Counted at its worst case, never forgotten.
create or replace function public.ai_spend_sweep() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.ai_spend_reservations set status = 'settled', actual_cents = reserved_cents, reason = 'abandoned: settled at its worst case', closed_at = now()
    where status = 'held' and created_at < now() - interval '15 minutes';
  get diagnostics n = row_count;
  return n;
end $$;

-- existing rows: ai_gateway_watchdog — a new producer: no 'ai_gateway_stale' alert has ever been written, so none needs restating
-- The automated identity check stamps ops_heartbeat id 2 (source 'ai-gateway:pass' or 'ai-gateway:fail'); no stamp in two
-- hours → one alert, raised again only after a stamp newer than the last one (0255's shape).
create or replace function public.ai_gateway_watchdog() returns void
language plpgsql security definer set search_path = public as $$
declare hb timestamptz;
begin
  select seen_at into hb from public.ops_heartbeat where id = 2;
  if hb is not null and hb > now() - interval '2 hours' then return; end if;
  if exists (select 1 from public.alerts where kind = 'ai_gateway_stale' and ack_at is null) then return; end if;
  if hb is not null and exists (select 1 from public.alerts where kind = 'ai_gateway_stale' and created_at > hb) then return; end if;
  insert into public.alerts (severity, category, title, body, link, kind)
  values ('important', 'system', 'AI connection not checked',
    case when hb is null then 'The automated AI gateway check has never reported.'
         else 'The automated AI gateway check last reported ' || to_char(hb at time zone 'America/New_York', 'Dy Mon DD, HH12:MI AM') || ' ET.' end
      || ' Settings › AI › AI connection shows the last result.', '/crew?s=settings&a=set-ai', 'ai_gateway_stale');
end $$;

do $$ declare f text; begin
  foreach f in array array['ai_spend_reserve(uuid, numeric, text, text, text, text, text, uuid)', 'ai_spend_settle(uuid, uuid, numeric)',
    'ai_spend_release(uuid, uuid, text)', 'ai_spend_sweep()', 'ai_gateway_watchdog()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    if exists (select 1 from pg_roles where rolname = 'service_role') then execute format('grant execute on function public.%s to service_role', f); end if;
  end loop;
end $$;

-- scheduled once: a second run unschedules first (pg_cron's schedule by name also replaces; this is explicit)
do $$ begin perform cron.unschedule('ai-spend-sweep'); exception when others then null; end $$;
do $$ begin perform cron.unschedule('ai-gateway-watchdog'); exception when others then null; end $$;
do $$ begin
  perform cron.schedule('ai-spend-sweep', '*/10 * * * *', 'select public.ai_spend_sweep()');
  perform cron.schedule('ai-gateway-watchdog', '*/30 * * * *', 'select public.ai_gateway_watchdog()');
exception when others then null; end $$;

select public.record_migration('0483_ai_spend_is_held_before_it_is_spent');
