set lock_timeout = '5s';
-- 0480 · ONE BUSINESS'S OWNER IS NOT ANOTHER BUSINESS'S OWNER: A BUSINESS BOUNDARY ON EVERY DOOR AN OWNER, ADMIN OR CREW
--        MEMBER CAN OPEN, AND A NAMED PLATFORM AUTHORITY FOR WHAT IS GENUINELY THE PLATFORM'S
--
-- Why (2026-12-16, the tenant-boundary assessment): is_admin(), is_owner() and is_staff() answer "is this person an
-- owner / admin / crew member" — of SOME business. Most tables pair them with 0134/0283's restrictive "tenant isolation"
-- policy, so "admin" there already means "admin of the row's business". Not all of them:
--   · 28 API-reachable tables had no restrictive business boundary (the 18 distinct tables behind the snapshot review's
--     9 admin-writable + 16 admin-readable findings, plus content_versions, inspection_research_jobs, markets,
--     merch_fulfillments, schema_migrations, truck_position, workstream_audits, workstream_audit_superseded, product_86
--     and shop_order_items — the last two bounded only through their parent's read policy);
--   · 48 SECURITY DEFINER functions the signed-in may call check a role and then act on any row named to them, whatever
--     its business (admin_set_role, use_credit, void_expense, set_market_live, supersede_agreement, report_sales …);
--   · storage: brand, content, intake, receipts, shop, training and vip are gated by role only, with no business in the
--     path.
-- So the owner of a second business could read the first's customer messages, refunds and disputes, change its site copy,
-- prices and spend categories, change a member's role or spend their credit, and read its receipts. Only one business
-- exists (0305's guard refuses a second unless set local gt3.allow_second_tenant = 'on'), so this is a boundary missing
-- before it is needed, not a leak that has happened — see the assessment for what the evidence does and does not show.
--
-- How — three kinds of resource, three kinds of boundary, and NOTHING changes for the founding business:
--   (a) business-specific rows that carry (or now carry) tenant_id → 0134's own "tenant isolation" policy, verbatim.
--       agreement_hours, customer_messages, square_disputes, square_refunds already carried tenant_id: the policy and the
--       stamp. note_addenda, note_files, offer_approvals, offer_events, operator_agreement_events, content_versions,
--       merch_fulfillments, shop_order_items, product_86, initiative_goals and user_activity are a parent's rows: they gain
--       tenant_id, stamped from the parent row on insert and when the parent key changes (stamp_tenant_from_parent), so a
--       child can never be filed under a business its parent is not in.
--   (b) the founding business's own keyed or singleton tables, whose keys are global today (site_copy.key,
--       subscription_plans.key, spend_categories.slug, markets.slug, os_workstreams.name, kpi_snapshots
--       (metric, period, market), guest_daily.day, truck_position id 1) and the platform's own ledgers (admin_emails,
--       schema_migrations, inspection_research_jobs, workstream_audits and _superseded) → a restrictive "business
--       boundary" policy: in_founding_business(). Giving them tenant_id would not make them per-business (the keys would
--       still collide across businesses); re-keying them is the work to do before a second business needs its own copy,
--       prices or markets. Until then a second business sees and changes none of them.
--   (c) cross-business authority → is_platform_admin(): an EXPLICIT grant (a row in public.platform_admins), never
--       inherited from being an owner or admin of any business, the founding one included. Nobody is granted by this
--       migration. Nothing in the schema needs cross-business authority today, so nothing uses it yet: the founding
--       business's own singletons (live_status, truck_position) stay governed by the founding business's admins, as now.
--       To grant (the owner, in the SQL editor, which runs as the database owner; a person needs their second step too):
--         insert into public.platform_admins (user_id, granted_by, note) values ('<user uuid>', '<who granted>', '<why>');
--       To revoke: delete from public.platform_admins where user_id = '<user uuid>';
-- Three authorities, kept apart: BUSINESS admin = is_admin() / is_owner() (a role on your profile, bounded to your own
-- business by every table's boundary); PLATFORM admin = is_platform_admin() (an explicit grant, for resources that are
-- genuinely cross-business — none yet); ENTERPRISE authority (one person over several named businesses) does not exist
-- and nothing here grants it. is_admin() and is_owner() are NOT changed.
--
-- Also (the owner's decisions, 2026-12-16): TRUNCATE, TRIGGER and REFERENCES are revoked from PUBLIC, anon and
-- authenticated on every table and view in public, and from what is made later (TRUNCATE is not subject to row-level
-- security: one statement would empty every business's rows; the app never truncates, and the API roles never make
-- triggers or foreign keys). field_ops_drift() counts only the caller's business and is no longer callable signed out.
--
-- Functions: each of the 48 is kept as it is under a new name (<name>_pre0480, callable by nobody but its wrapper) and
-- a wrapper with the same name, arguments, defaults, result, volatility and grants checks the business first:
--   the row named (business_row_ok), the member named (business_member_ok / business_code_ok), or the founding business
--   (in_founding_business). A row or member of another business is refused (42501 "That belongs to another business.");
-- a row that does not exist goes on to the function, which answers as it always has. For the founding business every
-- check is true, so every function answers exactly as before.
--
-- Storage: one restrictive policy on storage.objects. avatars (a person's own folder) and library-intake (already
-- foldered by tenant) are unchanged; vip keeps a person's own folder for everyone and the rest for the founding business;
-- note-files follows its note (meeting_notes' own tenant isolation, read as the caller); every other bucket — and any bucket made later — is the founding business's.
--
-- 0305's guard stays exactly as it is. A second business still needs it opened on purpose.
--
-- Pre-checks (stop, nothing changed): exactly one tenant, the founding one; 0305's guard trigger present; every table,
-- parent, column and function named here present in the shape this was written against; every row of the four
-- tenant_id tables already the founding tenant's (or null, adopted as 0283 did).
-- Idempotent: a second paste finds the wrappers made, re-creates the same policies and triggers, and changes nothing.
--
-- LOCKS — apply in a quiet window (no service open, no cron minute that writes these tables). One transaction: every lock
-- is held until COMMIT. ACCESS EXCLUSIVE on the 11 child tables (add column, trigger, policy), the 4 tenant_id tables and
-- the 13 founding-business tables (policy), storage.objects (policy), and the 53 functions restated or renamed (and catalog rows of every relation in public, for the privilege revokes); while it
-- runs, reads and writes of those tables wait. Work under the locks: a catalog-only column add, one validation scan, one
-- index build and one no-op backfill per child table — proportional to their row counts, which only production knows:
-- run supabase/checks/0480_rowcounts.sql (read-only) first. Under ~100k rows in all, expect a few seconds. lock_timeout
-- = 5s means a busy table stops the paste (nothing applied) instead of queueing the app behind it; paste again.
--
-- Rollback (supabase/cleanup/0480_rollback.sql): for each wrapped function drop the wrapper and rename <name>_pre0480
--   back, re-granting as before; drop the "business boundary" policies, the "tenant isolation" policies and stamp
--   triggers added here, storage's "business boundary: files"; drop the tenant_id columns added to the eleven child
--   tables; drop stamp_tenant_from_parent(), business_row_ok(), business_member_ok(), business_code_ok(),
--   in_founding_business(), is_platform_admin(); drop table platform_admins (its grants go with it); take 0480 off the
--   ledger. Not safe once a second business or new business-specific data exists — see the rollback file's header.
-- changelog: none — nothing changes for the one business on the platform; a second business is still refused by 0305

begin;
set local statement_timeout = '60s';   -- per statement; a DO block is one statement (see LOCKS above)

-- ── 0. pre-checks: stop on anything this was not written against ────────────────────────────────────────────────────────
do $$
declare
  founding constant uuid := '00000000-0000-0000-0000-000000000001';
  t text; c text; n bigint;
begin
  if (select count(*) from public.tenants) <> 1 or not exists (select 1 from public.tenants where id = founding) then
    raise exception '0480: expected exactly one business (the founding tenant) — found %. Stop: assess what the other business could already reach first.',
      (select count(*) from public.tenants);
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.tenants'::regclass and tgfoid = 'public.guard_second_tenant()'::regprocedure) then
    raise exception '0480: 0305''s guard_second_tenant trigger is not on public.tenants — stop.';
  end if;
  foreach t in array array['public.is_admin()', 'public.is_owner()', 'public.is_staff()', 'public.current_tenant()',
                           'public.effective_tenant()', 'public.stamp_tenant()', 'public.two_step_ok()'] loop
    if to_regprocedure(t) is null then raise exception '0480: % is not here — stop.', t; end if;
  end loop;
  -- every table this touches
  for t in select x from unnest(array['agreement_hours','customer_messages','square_disputes','square_refunds','note_addenda','note_files',
      'offer_approvals','offer_events','operator_agreement_events','content_versions','merch_fulfillments','shop_order_items',
      'product_86','initiative_goals','user_activity','admin_emails','guest_daily','kpi_snapshots','os_workstreams',
      'workstream_audits','workstream_audit_superseded','site_copy','spend_categories','subscription_plans','markets',
      'truck_position','schema_migrations','inspection_research_jobs']) x loop
    if to_regclass('public.' || t) is null then raise exception '0480: public.% is not here — stop.', t; end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception '0480: public.% has row-level security off — this was written for tables that have it on. Stop.', t;
    end if;
  end loop;
  -- the four that carry tenant_id: every row is the founding business's (nulls are adopted below, as 0283 did)
  foreach t in array array['agreement_hours','customer_messages','square_disputes','square_refunds'] loop
    execute format('select count(*) from public.%I where tenant_id is distinct from %L and tenant_id is not null', t, founding) into n;
    if n > 0 then raise exception '0480: public.% has % row(s) of another business — stop.', t, n; end if;
  end loop;
  -- every parent named below carries tenant_id and a uuid id
  for t in select x from unnest(array['meeting_notes','offer_letters','operator_agreements','content_items','shop_orders','products',
      'initiatives','profiles','events','stops','opportunities','reserve_claims','brew_batches','inventory_items','expenses',
      'jug_ledger','loop_txns','vendors','inventory_lots']) x loop
    for c in select x from unnest(array['id','tenant_id']) x loop
      if not exists (select 1 from pg_attribute where attrelid = to_regclass('public.' || t) and attname = c and not attisdropped
                       and atttypid = 'uuid'::regtype) then
        raise exception '0480: public.%.% is not a uuid column — stop.', t, c;
      end if;
    end loop;
  end loop;
  -- no business boundary helper of another shape already here
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('business_row_ok','business_member_ok',
             'business_code_ok','in_founding_business','is_platform_admin','is_platform_owner','stamp_tenant_from_parent'))
     and not exists (select 1 from public.schema_migrations where version = '0480_business_boundary') then
    raise exception '0480: a business-boundary helper already exists but 0480 is not on the ledger — stop and look.';
  end if;
end $$;

-- ── 1. who belongs to which business: the helpers ────────────────────────────────────────────────────────────────────────
-- The caller is in the founding business: anon (effective_tenant() is the founding tenant for no session, as 0134 decided),
-- a cron or server call with no session, or a signed-in person whose profile is the founding business's. Invoker: it
-- reads nothing effective_tenant() does not already answer.
create or replace function public.in_founding_business() returns boolean
language sql stable set search_path = public as $$
  select public.effective_tenant() = '00000000-0000-0000-0000-000000000001'::uuid
$$;
comment on function public.in_founding_business() is
  '0480: the caller is in the founding business (the platform''s operator). The boundary for the founding business''s own keyed and singleton tables, and the platform''s ledgers.';

-- Platform (cross-business) authority: an explicit grant, one row per person, made by the database owner in the SQL
-- editor. A grant table rather than a profiles column: profiles is written by the app, its own triggers and the signup
-- path, and a new column there would be one more thing every one of them has to leave alone; this table has no API
-- write path at all (no insert/update/delete privilege, no write policy), so nobody can grant themselves, and a person
-- can read only whether they themselves hold it. Erasing the account takes the grant with it.
create table if not exists public.platform_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  granted_by text not null,
  granted_at timestamptz not null default now(),
  note       text not null
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from public, anon, authenticated;
grant select on public.platform_admins to authenticated;
drop policy if exists "a person sees their own grant" on public.platform_admins;
create policy "a person sees their own grant" on public.platform_admins for select to authenticated
  using (user_id = (select auth.uid()));
comment on table public.platform_admins is '0480: who holds PLATFORM (cross-business) authority — an explicit grant, never inherited from a business role. Granted and revoked only by the database owner (no API write path). See 0480''s header for the one-line grant.';

create or replace function public.is_platform_admin() returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from public.platform_admins a where a.user_id = (select auth.uid())) and public.two_step_ok()
$$;
revoke all on function public.is_platform_admin() from public, anon, authenticated;
grant execute on function public.is_platform_admin() to authenticated, service_role;
comment on function public.is_platform_admin() is '0480: PLATFORM (cross-business) authority: an explicit row in platform_admins, with the second step. Never inherited from is_admin()/is_owner() of any business, the founding one included.';
comment on function public.is_admin() is 'Owner or admin (or the legacy flag) of the caller''s OWN business, with their second step (0433). Business-scoped by the restrictive boundary on every table (0134, 0283, 0480); for cross-business authority use is_platform_admin() (an explicit grant).';
comment on function public.is_owner() is 'Owner of the caller''s OWN business, with their second step (0433). For cross-business authority use is_platform_admin() (an explicit grant).';

-- For the function wrappers only (they run as the function owner, so these read past row-level security): is the row /
-- member named in the caller's business? A row that is not there is not refused here — the function answers for it.
create or replace function public.business_row_ok(p_table regclass, p_id uuid) returns boolean
language plpgsql stable set search_path = public as $$
declare t uuid; found_it boolean;
begin
  if p_id is null then return true; end if;
  execute format('select true, tenant_id from %s where id = $1', p_table) into found_it, t using p_id;
  return found_it is null or t is not distinct from public.effective_tenant();
end $$;
create or replace function public.business_member_ok(p_member uuid) returns boolean
language sql stable set search_path = public as $$
  select p_member is null or not exists (select 1 from public.profiles p
    where p.id = p_member and p.tenant_id is distinct from public.effective_tenant())
$$;
-- A member's code as the crew's screens send it (their referral code, or their id as text — 0392, 0410).
create or replace function public.business_code_ok(p_code text) returns boolean
language sql stable set search_path = public as $$
  select p_code is null or not exists (select 1 from public.profiles p
    where (p.referral_code = p_code or p.id::text = p_code) and p.tenant_id is distinct from public.effective_tenant())
$$;
revoke all on function public.business_row_ok(regclass, uuid) from public, anon, authenticated;
revoke all on function public.business_member_ok(uuid) from public, anon, authenticated;
revoke all on function public.business_code_ok(text) from public, anon, authenticated;
grant execute on function public.business_row_ok(regclass, uuid), public.business_member_ok(uuid),
  public.business_code_ok(text) to service_role;

-- A child row's business is its parent's: stamped on insert and whenever the parent key changes. TG_ARGV: the parent
-- table, the child's key column. Reads the parent past row-level security (SECURITY DEFINER) so a parent the caller
-- cannot see still decides — and the boundary then refuses the row if that business is not the caller's.
create or replace function public.stamp_tenant_from_parent() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text := to_jsonb(new) ->> tg_argv[1]; t uuid;
begin
  if k is not null then
    execute format('select tenant_id from public.%I where id = $1', tg_argv[0]) into t using k::uuid;
  end if;
  new.tenant_id := coalesce(t, public.current_tenant(), new.tenant_id, '00000000-0000-0000-0000-000000000001'::uuid);
  return new;
end $$;
revoke all on function public.stamp_tenant_from_parent() from public, anon, authenticated;

-- ── 2. (a) the four tables that already carry tenant_id: 0134's policy and stamp, verbatim ───────────────────────────────
do $$
declare t text; n int;
begin
  foreach t in array array['agreement_hours','customer_messages','square_disputes','square_refunds'] loop
    execute format('update public.%I set tenant_id = %L where tenant_id is null', t, '00000000-0000-0000-0000-000000000001');
    get diagnostics n = row_count;
    if n > 0 then raise notice '0480: adopted % orphan row(s) on public.% into the founding tenant', n, t; end if;
    if not exists (select 1 from pg_trigger where tgrelid = ('public.' || t)::regclass and tgname = 'stamp_tenant_tg') then
      execute format('create trigger stamp_tenant_tg before insert on public.%I for each row execute function public.stamp_tenant()', t);
    end if;
    execute format('drop policy if exists "tenant isolation" on public.%I', t);
    execute format('create policy "tenant isolation" on public.%I as restrictive for all using (tenant_id = (select public.effective_tenant())) with check (tenant_id = (select public.effective_tenant()))', t);
  end loop;
end $$;
-- agreement_hours is an agreement's: its business follows the agreement, not whoever logs the hours.
drop trigger if exists stamp_tenant_tg on public.agreement_hours;
drop trigger if exists stamp_tenant_from_parent_tg on public.agreement_hours;
create trigger stamp_tenant_from_parent_tg before insert or update of agreement_id on public.agreement_hours
  for each row execute function public.stamp_tenant_from_parent('operator_agreements', 'agreement_id');

-- ── 3. (a) a parent's rows: tenant_id from the parent, then 0134's policy ────────────────────────────────────────────────
do $$
declare r record; n int;
begin
  for r in select * from (values
      ('note_addenda', 'note_id', 'meeting_notes'),
      ('note_files', 'note_id', 'meeting_notes'),
      ('offer_approvals', 'offer_id', 'offer_letters'),
      ('offer_events', 'offer_id', 'offer_letters'),
      ('operator_agreement_events', 'agreement_id', 'operator_agreements'),
      ('content_versions', 'content_id', 'content_items'),
      ('merch_fulfillments', 'order_id', 'shop_orders'),
      ('shop_order_items', 'order_id', 'shop_orders'),
      ('product_86', 'product_id', 'products'),
      ('initiative_goals', 'initiative_id', 'initiatives'),
      ('user_activity', 'user_id', 'profiles')) as v(child, fk, parent)
  loop
    -- A constant default is a catalog change (no rewrite). The foreign key is added NOT VALID and then validated: one
    -- scan of the table. This does NOT make the lock lighter here — ADD COLUMN takes ACCESS EXCLUSIVE and, inside this one
    -- transaction, holds it to COMMIT, through the validation, the index build and the backfill. Splitting the two only
    -- lightens the lock if VALIDATE runs as its own later transaction (it then takes SHARE UPDATE EXCLUSIVE).
    execute format('alter table public.%I add column if not exists tenant_id uuid not null default %L',
      r.child, '00000000-0000-0000-0000-000000000001');
    if not exists (select 1 from pg_constraint where conrelid = ('public.' || r.child)::regclass and conname = r.child || '_tenant_id_fkey') then
      execute format('alter table public.%I add constraint %I foreign key (tenant_id) references public.tenants(id) not valid',
        r.child, r.child || '_tenant_id_fkey');
    end if;
    execute format('alter table public.%I validate constraint %I', r.child, r.child || '_tenant_id_fkey');
    -- Only rows whose parent is in another business are written (none, while there is one business): an unchanged row
    -- fires no audit or money-column trigger.
    execute format('update public.%I c set tenant_id = p.tenant_id from public.%I p where p.id = c.%I and c.tenant_id is distinct from p.tenant_id',
      r.child, r.parent, r.fk);
    get diagnostics n = row_count;
    if n > 0 then raise notice '0480: % row(s) of public.% filed under their parent''s business', n, r.child; end if;
    execute format('create index if not exists %I on public.%I (tenant_id)', r.child || '_tenant_idx', r.child);
    execute format('drop trigger if exists stamp_tenant_from_parent_tg on public.%I', r.child);
    execute format('create trigger stamp_tenant_from_parent_tg before insert or update of %I on public.%I for each row execute function public.stamp_tenant_from_parent(%L, %L)',
      r.fk, r.child, r.parent, r.fk);
    execute format('drop policy if exists "tenant isolation" on public.%I', r.child);
    execute format('create policy "tenant isolation" on public.%I as restrictive for all using (tenant_id = (select public.effective_tenant())) with check (tenant_id = (select public.effective_tenant()))', r.child);
  end loop;
end $$;

-- ── 4. (b) the founding business's keyed and singleton tables, and the platform's ledgers ────────────────────────────────
do $$
declare t text;
begin
  for t in select x from unnest(array['admin_emails','guest_daily','kpi_snapshots','os_workstreams','workstream_audits',
      'workstream_audit_superseded','site_copy','spend_categories','subscription_plans','markets','truck_position',
      'schema_migrations','inspection_research_jobs']) x loop
    execute format('drop policy if exists "business boundary" on public.%I', t);
    execute format('create policy "business boundary" on public.%I as restrictive for all using ((select public.in_founding_business())) with check ((select public.in_founding_business()))', t);
  end loop;
end $$;

-- ── 5. storage: a file is its business's ────────────────────────────────────────────────────────────────────────────────
drop policy if exists "business boundary: files" on storage.objects;
create policy "business boundary: files" on storage.objects as restrictive for all to authenticated   -- the API's signed in; no file rule is for anon (R23)
  using (case bucket_id
           when 'avatars' then true                                                        -- a person's own folder
           when 'library-intake' then true                                                 -- foldered by tenant (0461)
           when 'vip' then (storage.foldername(name))[1] = (select auth.uid())::text or (select public.in_founding_business())
           when 'note-files' then case when (select auth.uid()) is null then false             -- its note's, read as the caller:
                                       else exists (select 1 from public.meeting_notes n              -- meeting_notes' own tenant isolation
                                                     where n.id::text = (storage.foldername(objects.name))[1]) end
           else (select public.in_founding_business())                                    -- brand, content, intake, receipts, shop, training, and any bucket made later
         end)
  with check (case bucket_id
           when 'avatars' then true
           when 'library-intake' then true
           when 'vip' then (storage.foldername(name))[1] = (select auth.uid())::text or (select public.in_founding_business())
           when 'note-files' then case when (select auth.uid()) is null then false             -- its note's, read as the caller:
                                       else exists (select 1 from public.meeting_notes n              -- meeting_notes' own tenant isolation
                                                     where n.id::text = (storage.foldername(objects.name))[1]) end
           else (select public.in_founding_business())
         end);

-- ── 6. the functions that act on a row named to them: the business first ─────────────────────────────────────────────────
do $$
declare
  w record; p oid; f record; v_new text; v_args text; v_call text; v_body text; v_vol text; v_outs text; g text;
  v_grants text[];
begin
  for w in select * from (values
      ('admin_set_customer_tier',  'uuid, text',                          'public.business_member_ok($1)'),
      ('admin_set_customer_vip',   'uuid, boolean',                       'public.business_member_ok($1)'),
      ('admin_set_display_name',   'uuid, text',                          'public.business_member_ok($1)'),
      ('admin_set_driver',         'uuid, boolean',                       'public.business_member_ok($1)'),
      ('admin_set_member',         'uuid, integer, integer, boolean',     'public.business_member_ok($1)'),
      ('admin_set_role',           'uuid, text',                          'public.business_member_ok($1)'),
      ('promote_to_crew',          'uuid, text, text, boolean',           'public.business_member_ok($1) and ($3 is null or public.in_founding_business())'),
      ('set_market_lead',          'uuid, text',                          'public.business_member_ok($1) and public.in_founding_business()'),
      ('set_member_market',        'uuid, text',                          'public.business_member_ok($1) and ($2 is null or public.in_founding_business())'),
      ('award_manual_point',       'text',                                'public.business_code_ok($1)'),
      ('give_free_cup',            'text, text',                          'public.business_code_ok($1)'),
      ('member_by_code',           'text',                                'public.business_code_ok($1)'),
      ('member_card',              'text',                                'public.business_code_ok($1)'),
      ('use_credit',               'text, integer, text',                 'public.business_code_ok($1)'),
      ('admin_set_event_live',     'uuid, boolean',                       'public.business_row_ok(''public.events'', $1)'),
      ('admin_set_live',           'uuid, boolean',                       'public.business_row_ok(''public.stops'', $1) and (not public.is_admin() or public.in_founding_business())'),
      ('cancel_stop',              'uuid, text',                          'public.business_row_ok(''public.stops'', $1)'),
      ('resync_stop_from_vendor',  'uuid',                                'public.business_row_ok(''public.stops'', $1)'),
      ('void_stop_orders',         'uuid',                                'public.business_row_ok(''public.stops'', $1)'),
      ('advance_proposal',         'uuid, text, text',                    'public.business_row_ok(''public.opportunities'', $1)'),
      ('collect_reserve_claim',    'uuid',                                'public.business_row_ok(''public.reserve_claims'', $1)'),
      ('countersign_agreement',    'uuid, text',                          'public.business_row_ok(''public.operator_agreements'', $1)'),
      ('discard_agreement',        'uuid, text',                          'public.business_row_ok(''public.operator_agreements'', $1)'),
      ('sign_agreement',           'uuid, text',                          'public.business_row_ok(''public.operator_agreements'', $1)'),
      ('supersede_agreement',      'uuid, text',                          'public.business_row_ok(''public.operator_agreements'', $1)'),
      ('decide_on_offer',          'uuid, text, text',                    'public.business_row_ok(''public.offer_letters'', $1)'),
      ('submit_offer_for_review',  'uuid',                                'public.business_row_ok(''public.offer_letters'', $1)'),
      ('discard_batch',            'uuid, text',                          'public.business_row_ok(''public.brew_batches'', $1)'),
      ('ensure_batch_steps',       'uuid',                                'public.business_row_ok(''public.brew_batches'', $1)'),
      ('set_batch_step',           'uuid, integer, boolean',              'public.business_row_ok(''public.brew_batches'', $1)'),
      ('log_batch_consumption',    'uuid, boolean',                       'public.business_row_ok(''public.brew_batches'', $1)'),
      ('log_batch_use',            'uuid, text, numeric, uuid, text',     'public.business_row_ok(''public.brew_batches'', $1) and public.business_row_ok(''public.inventory_lots'', $4)'),
      ('map_ingredient',           'text, uuid, numeric, text, text, text', 'public.business_row_ok(''public.inventory_items'', $2)'),
      ('void_expense',             'uuid, text',                          'public.business_row_ok(''public.expenses'', $1)'),
      ('void_jug_entry',           'uuid, text',                          'public.business_row_ok(''public.jug_ledger'', $1)'),
      ('void_loop_txn',            'uuid, text',                          'public.business_row_ok(''public.loop_txns'', $1)'),
      ('merge_vendors',            'uuid, uuid[]',                        'public.business_row_ok(''public.vendors'', $1)'),
      ('admin_set_offline',        '',                                    'not public.is_admin() or public.in_founding_business()'),
      ('admin_set_truck_pos',      'double precision, double precision',  'not public.is_admin() or public.in_founding_business()'),
      ('set_market_live',          'text, boolean',                       'public.in_founding_business()'),
      ('set_market_offer_disclaimer', 'text, text',                       'public.in_founding_business()'),
      ('set_market_office_terms',  'text, integer, integer, text',        'public.in_founding_business()'),
      ('set_market_opens_on',      'text, date',                          'public.in_founding_business()'),
      ('reset_inventory_count',    'text, text',                          'public.in_founding_business()'),
      ('save_workstream_audit',    'uuid, timestamp with time zone, jsonb, jsonb, text', 'public.in_founding_business()'),
      ('tidy_stale_content',       'integer',                             'public.in_founding_business()'),
      ('stale_content_count',      '',                                    'public.in_founding_business()'),
      ('report_sales',             'integer',                             'public.in_founding_business()')
    ) as v(fname, idargs, chk)
  loop
    if to_regprocedure(format('public.%I(%s)', w.fname || '_pre0480', w.idargs)) is not null then continue; end if;   -- wrapped already
    p := to_regprocedure(format('public.%I(%s)', w.fname, w.idargs));
    if p is null then raise exception '0480: public.%(%) is not here — stop.', w.fname, w.idargs; end if;
    select pr.prosecdef, pr.proretset, pr.provolatile, pr.pronargs, pr.prorettype, pr.proargmodes, pr.proargnames,
           pg_get_function_arguments(pr.oid) as args, pg_get_function_result(pr.oid) as res
      into f from pg_proc pr where pr.oid = p;
    if not f.prosecdef then raise exception '0480: public.%(%) is no longer SECURITY DEFINER — stop and look.', w.fname, w.idargs; end if;
    v_grants := array(select r from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r, p, 'execute'));
    v_vol := case f.provolatile when 'i' then 'immutable' when 's' then 'stable' else 'volatile' end;
    v_call := format('public.%I(%s)', w.fname || '_pre0480',
                     coalesce((select string_agg('$' || i, ', ' order by i) from generate_series(1, f.pronargs) i), ''));
    -- OUT parameters (a record result that is not a set): the wrapper fills its own OUT variables.
    v_outs := (select string_agg(quote_ident(f.proargnames[i]), ', ' order by i)
                 from generate_subscripts(f.proargmodes, 1) i where f.proargmodes[i] in ('o', 'b'));
    v_body := case
      when f.proretset then format('return query select * from %s;', v_call)
      when f.prorettype = 'void'::regtype then format('perform %s;', v_call)
      when v_outs is not null then format('select * from %s into %s; return;', v_call, v_outs)
      else format('return %s;', v_call)
    end;
    v_body := format(E'begin\n  if not coalesce(%s, false) then\n    raise exception ''That belongs to another business.'' using errcode = ''42501'';\n  end if;\n  %s\nend', w.chk, v_body);
    execute format('alter function public.%I(%s) rename to %I', w.fname, w.idargs, w.fname || '_pre0480');
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', w.fname || '_pre0480', w.idargs);
    execute format('create function public.%I(%s) returns %s language plpgsql %s security definer set search_path = public as %L',
      w.fname, f.args, f.res, v_vol, v_body);
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', w.fname, w.idargs);
    foreach g in array v_grants loop
      execute format('grant execute on function public.%I(%s) to %I', w.fname, w.idargs, g);
    end loop;
    execute format('comment on function public.%I(%s) is %L', w.fname, w.idargs,
      '0480: checks the business first (' || w.chk || '), then runs ' || w.fname || '_pre0480 unchanged.');
  end loop;
end $$;

-- ── 6b. four functions that read or write by market or address: the business in their own predicates ───────────────────
-- (the 2026-12-16 review) receive_lot read another business's shelf count, vendor and purchase, and let a second
-- business's rows suppress the first's opening balance; leave_waitlist let any business's crew clear an address from
-- every business's list; resolve_ingredient and market_brew_capacity answered from every business's shelves and vessels.
-- Each is restated exactly as it stood (receive_lot 0347, leave_waitlist 0310, resolve_ingredient and market_brew_capacity
-- 0295) with the business added to every
-- lookup — for the founding business every row already is its own, so every answer is the same.
CREATE OR REPLACE FUNCTION public.receive_lot(p_market text, p_item text, p_qty numeric, p_unit text DEFAULT NULL::text, p_unit_cost_cents integer DEFAULT NULL::integer, p_lot_code text DEFAULT NULL::text, p_expense_id uuid DEFAULT NULL::uuid, p_received_on date DEFAULT business_day(), p_note text DEFAULT NULL::text, p_vendor_id uuid DEFAULT NULL::uuid, p_price_basis text DEFAULT NULL::text)
 RETURNS inventory_lots
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
declare
  l     public.inventory_lots;
  tid   uuid := public.effective_tenant();
  hand  numeric;
  v     uuid;
  basis text;
begin
  if not public.is_staff() then raise exception 'staff only'; end if;
  -- 0480: markets are the founding business's, and a purchase or supplier named must be the caller's business's.
  if not public.in_founding_business()
     or not public.business_row_ok('public.expenses', p_expense_id) or not public.business_row_ok('public.vendors', p_vendor_id) then
    raise exception 'That belongs to another business.' using errcode = '42501';
  end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'A delivery has to be more than zero.'; end if;
  if not exists (select 1 from public.inventory_items where name = p_item and market = p_market and tenant_id = tid) then
    raise exception 'No shelf called % in %. Create the item first, so the count has somewhere to land.', p_item, p_market;
  end if;

  -- One shelf at a time: 0318's lock, so a recount and a delivery cannot interleave.
  perform pg_advisory_xact_lock(hashtextextended(p_item || '|' || p_market, 0));

  -- Who it came from and on what terms: what the caller says, else the purchase's supplier.
  v := coalesce(p_vendor_id, (select e.vendor_id from public.expenses e where e.id = p_expense_id and e.tenant_id = tid));
  basis := coalesce(p_price_basis, (select ven.price_basis from public.vendors ven where ven.id = v and ven.tenant_id = tid));

  -- A shelf only ever counted by hand opens its ledger at that count, so the delivery lands on top of
  -- what the shelf shows instead of replacing it.
  if not exists (select 1 from public.inventory_ledger where item = p_item and market = p_market and tenant_id = tid) then
    select qty into hand from public.inventory_items where name = p_item and market = p_market and tenant_id = tid limit 1;
    if coalesce(hand, 0) <> 0 then
      insert into public.inventory_ledger (item, market, tenant_id, qty, kind, note, created_by)
      values (p_item, p_market, tid, hand, 'adjust',
              'Opening balance: the hand count (' || hand::text || ') before the first delivery was received onto this shelf.',
              auth.uid());
    end if;
  end if;

  insert into public.inventory_lots
    (market, item_name, lot_code, received_on, qty_received, unit, unit_cost_cents, expense_id,
     vendor_id, price_basis, notes, created_by)
  values (p_market, p_item, p_lot_code, coalesce(p_received_on, public.business_day()), p_qty, p_unit, p_unit_cost_cents,
          p_expense_id, v, basis, p_note, auth.uid())
  returning * into l;

  insert into public.inventory_ledger (item, market, tenant_id, qty, kind, note, lot_id, created_by)
  values (p_item, p_market, tid, p_qty, 'restock',
          coalesce(p_note, 'Lot received' || coalesce(' — ' || p_lot_code, '')), l.id, auth.uid());

  return l;
end $fn$;

CREATE OR REPLACE FUNCTION public.leave_waitlist(p_email text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
declare target text; n int;
begin
  if p_email is null or btrim(p_email) = '' then
    -- no argument: the caller means themselves
    select lower(btrim(email)) into target from auth.users where id = auth.uid();
    if target is null then raise exception 'Sign in, or pass the address to remove.'; end if;
  else
    target := lower(btrim(p_email));
    -- Removing SOMEBODY ELSE's row is a crew action. Otherwise anyone could clear any address.
    if not public.is_staff() then
      declare mine text;
      begin
        select lower(btrim(email)) into mine from auth.users where id = auth.uid();
        if mine is null or mine <> target then
          raise exception 'You can only remove your own address from the waitlist.';
        end if;
      end;
    end if;
  end if;

  -- The guard from 0141 blocks hard deletes on this table; this is the sanctioned path through it.
  perform set_config('gt3.allow_hard_delete', 'on', true);
  delete from public.delivery_waitlist where lower(btrim(email)) = target and tenant_id = public.effective_tenant();   -- 0480: this business's list
  get diagnostics n = row_count;
  perform set_config('gt3.allow_hard_delete', 'off', true);
  return n;
end $fn$;

CREATE OR REPLACE FUNCTION public.resolve_ingredient(p_ingredient text, p_market text)
 RETURNS TABLE(item_id uuid, item_name text, factor numeric, shelf_unit text, basis text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
  select m.inventory_item_id, i.name, m.shelf_qty_per_recipe_unit, m.shelf_unit, m.basis
    from public.recipe_ingredient_map m
    join public.inventory_items i on i.id = m.inventory_item_id
   where lower(btrim(m.ingredient)) = lower(btrim(p_ingredient))
     and (m.market = p_market or m.market is null)
     and i.market = p_market
     and coalesce(i.kind, '') <> 'equipment'
     and i.tenant_id = public.effective_tenant() and m.tenant_id = public.effective_tenant()   -- 0480
   order by (m.market is null)
   limit 1;
$fn$;

CREATE OR REPLACE FUNCTION public.market_brew_capacity(p_market text)
 RETURNS TABLE(vessels integer, largest_gal numeric, total_gal numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
  select count(*)::int, max(capacity_gal), sum(capacity_gal)
    from public.brew_vessels
   where market = p_market and archived_at is null and tenant_id = public.effective_tenant();   -- 0480
$fn$;

-- ── 6c. field_ops_drift: the caller's business's counts, for the signed in ──────────────────────────────────────────────
-- It counted drift across every business and answered a caller with no session (0401 left it open signed out). Nothing in
-- the app calls it (lib/database.types.ts only); the soak checks it serves are run signed in or in the SQL editor. Each
-- count now names effective_tenant() — for the founding business, the same four numbers — and anon loses EXECUTE.
CREATE OR REPLACE FUNCTION public.field_ops_drift()
 RETURNS TABLE(chk text, n bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
  select 'field_ops missing'::text as chk, count(*) as n from (
    select id from events where tenant_id = public.effective_tenant() union all select id from stops where tenant_id = public.effective_tenant()
    except select id from field_ops where tenant_id = public.effective_tenant()) x
  union all
  select 'spine drift', count(*) from event_tasks
    where tenant_id = public.effective_tenant() and coalesce(event_id, stop_id) is not null and field_op_id is distinct from coalesce(event_id, stop_id)
  union all
  select 'orders drift', count(*) from orders
    where tenant_id = public.effective_tenant() and coalesce(event_id, stop_id) is not null and field_op_id is distinct from coalesce(event_id, stop_id)
  union all
  select 'stale spine (unlinked rows)', count(*) from event_tasks
    where tenant_id = public.effective_tenant() and field_op_id is not null and event_id is null and stop_id is null
$fn$;
revoke all on function public.field_ops_drift() from public, anon, authenticated;
grant execute on function public.field_ops_drift() to authenticated, service_role;

-- ── 6d. TRUNCATE, TRIGGER and REFERENCES: never the API roles' ──────────────────────────────────────────────────────────
-- TRUNCATE skips row-level security entirely, so it is the one verb no business boundary can stop. Supabase grants all
-- three to anon and authenticated on every table it makes; PostgREST never issues them, and nothing in app/, lib/,
-- components/ or supabase/functions does (the assessment's grep). As 0477 did for recipe_versions, for every relation in
-- public — and for every table made from here on by the role that runs migrations. service_role keeps them.
revoke truncate, trigger, references on all tables in schema public from public, anon, authenticated;
alter default privileges in schema public revoke truncate, trigger, references on tables from public, anon, authenticated;

-- ── 7. 0283's one-query check learns the parent stamp and admin_audit's own isolation policy ────────────────────────────
-- A child table stamped from its parent is stamped; admin_audit's "audit tenant isolation" (0134) is isolation. Same
-- columns, same verdicts, same privileges (none for the API roles, as 0312 left it).
create or replace view public.v_tenant_isolation_gaps as
select c.relname::text as table_name,
       c.relrowsecurity  as rls_on,
       exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname in ('stamp_tenant_tg', 'stamp_tenant_from_parent_tg')) as stamped,
       exists (select 1 from pg_policy  p where p.polrelid = c.oid and p.polname in ('tenant isolation', 'audit tenant isolation') and not p.polpermissive) as isolated,
       case
         when not c.relrowsecurity then 'rls off — decide before tenant #2'
         when not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname in ('tenant isolation', 'audit tenant isolation') and not p.polpermissive)
           then 'UNPROTECTED — carries tenant_id, RLS on, no isolation policy'
         when not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname in ('stamp_tenant_tg', 'stamp_tenant_from_parent_tg'))
           then 'no stamping trigger — inserts may land without a tenant'
         else 'ok'
       end as verdict
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'tenants'
   and exists (select 1 from pg_attribute a
                where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped);
revoke all on public.v_tenant_isolation_gaps from public, anon, authenticated;

-- ── 8. verify: the boundary is where this says it is ─────────────────────────────────────────────────────────────────────
do $$
declare n int; t text;
begin
  select count(*), string_agg(table_name, ', ') into n, t from public.v_tenant_isolation_gaps where verdict <> 'ok'
     and table_name in ('agreement_hours','customer_messages','square_disputes','square_refunds','note_addenda','note_files',
       'offer_approvals','offer_events','operator_agreement_events','content_versions','merch_fulfillments','shop_order_items',
       'product_86','initiative_goals','user_activity');
  if n > 0 then raise exception '0480: v_tenant_isolation_gaps still reports % — stop.', t; end if;
  select count(*) into n from pg_proc where pronamespace = 'public'::regnamespace and proname like '%\_pre0480' escape '\'
    and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute'));
  if n > 0 then raise exception '0480: % kept original(s) still callable by the API roles — stop.', n; end if;
  select count(*) into n from pg_proc where pronamespace = 'public'::regnamespace and proname like '%\_pre0480' escape '\';
  if n <> 48 then raise exception '0480: expected 48 wrapped functions, found % — stop.', n; end if;
  select count(*) into n from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','f')
    and (has_table_privilege('anon', c.oid, 'truncate') or has_table_privilege('authenticated', c.oid, 'truncate')
      or has_table_privilege('anon', c.oid, 'trigger') or has_table_privilege('authenticated', c.oid, 'trigger')
      or has_table_privilege('anon', c.oid, 'references') or has_table_privilege('authenticated', c.oid, 'references'));
  if n > 0 then raise exception '0480: % relation(s) still let an API role TRUNCATE, TRIGGER or REFERENCE — stop.', n; end if;
  if exists (select 1 from public.platform_admins) and not exists (select 1 from public.schema_migrations where version = '0480_business_boundary') then
    raise exception '0480: platform_admins is not empty on a first paste — 0480 grants nobody. Stop.';
  end if;
end $$;

select public.record_migration('0480_business_boundary');

commit;
