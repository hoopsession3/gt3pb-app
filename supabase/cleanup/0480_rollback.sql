-- 0480 ROLLBACK — puts every function, policy, trigger and column 0480 added back as 0478 left them. Paste as one transaction.
-- The child tables' tenant_id columns are dropped: rows keep everything they had before 0480.
--
-- ⚠ NOT SAFE once a second business exists, or once any row has been filed under a business other than the founding one
-- (or any platform grant has been made): this drops the very boundary that keeps those rows apart, drops the child tables'
-- tenant_id (the only record of which business a child row belongs to), and drops platform_admins with its grants. Run it
-- only while supabase/checks/0480_prepaste.sql's first two rows (one business; every profile the founding business's)
-- still say t — otherwise fix forward.
-- Deliberately NOT undone: the TRUNCATE / TRIGGER / REFERENCES revokes (and the default-privilege revoke). Re-granting
-- TRUNCATE to the API roles would reopen a hole row-level security cannot close; nothing in the app depends on it.
set lock_timeout = '5s';
begin;
do $$
declare w record; v_grants text[]; g text;
begin
  for w in select * from (values
      ('admin_set_customer_tier',  'uuid, text'),
      ('admin_set_customer_vip',   'uuid, boolean'),
      ('admin_set_display_name',   'uuid, text'),
      ('admin_set_driver',         'uuid, boolean'),
      ('admin_set_member',         'uuid, integer, integer, boolean'),
      ('admin_set_role',           'uuid, text'),
      ('promote_to_crew',          'uuid, text, text, boolean'),
      ('set_market_lead',          'uuid, text'),
      ('set_member_market',        'uuid, text'),
      ('award_manual_point',       'text'),
      ('give_free_cup',            'text, text'),
      ('member_by_code',           'text'),
      ('member_card',              'text'),
      ('use_credit',               'text, integer, text'),
      ('admin_set_event_live',     'uuid, boolean'),
      ('admin_set_live',           'uuid, boolean'),
      ('cancel_stop',              'uuid, text'),
      ('resync_stop_from_vendor',  'uuid'),
      ('void_stop_orders',         'uuid'),
      ('advance_proposal',         'uuid, text, text'),
      ('collect_reserve_claim',    'uuid'),
      ('countersign_agreement',    'uuid, text'),
      ('discard_agreement',        'uuid, text'),
      ('sign_agreement',           'uuid, text'),
      ('supersede_agreement',      'uuid, text'),
      ('decide_on_offer',          'uuid, text, text'),
      ('submit_offer_for_review',  'uuid'),
      ('discard_batch',            'uuid, text'),
      ('ensure_batch_steps',       'uuid'),
      ('set_batch_step',           'uuid, integer, boolean'),
      ('log_batch_consumption',    'uuid, boolean'),
      ('log_batch_use',            'uuid, text, numeric, uuid, text'),
      ('map_ingredient',           'text, uuid, numeric, text, text, text'),
      ('void_expense',             'uuid, text'),
      ('void_jug_entry',           'uuid, text'),
      ('void_loop_txn',            'uuid, text'),
      ('merge_vendors',            'uuid, uuid[]'),
      ('admin_set_offline',        ''),
      ('admin_set_truck_pos',      'double precision, double precision'),
      ('set_market_live',          'text, boolean'),
      ('set_market_offer_disclaimer', 'text, text'),
      ('set_market_office_terms',  'text, integer, integer, text'),
      ('set_market_opens_on',      'text, date'),
      ('reset_inventory_count',    'text, text'),
      ('save_workstream_audit',    'uuid, timestamp with time zone, jsonb, jsonb, text'),
      ('tidy_stale_content',       'integer'),
      ('stale_content_count',      ''),
      ('report_sales',             'integer')
    ) as v(fname, idargs)
  loop
    if to_regprocedure(format('public.%I(%s)', w.fname || '_pre0480', w.idargs)) is null then continue; end if;
    v_grants := array(select r from unnest(array['anon','authenticated','service_role']) r
                       where has_function_privilege(r, to_regprocedure(format('public.%I(%s)', w.fname, w.idargs)), 'execute'));
    execute format('drop function public.%I(%s)', w.fname, w.idargs);
    execute format('alter function public.%I(%s) rename to %I', w.fname || '_pre0480', w.idargs, w.fname);
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', w.fname, w.idargs);
    foreach g in array v_grants loop execute format('grant execute on function public.%I(%s) to %I', w.fname, w.idargs, g); end loop;
  end loop;
end $$;
do $$
declare t text;
begin
  foreach t in array array['admin_emails','guest_daily','kpi_snapshots','os_workstreams','workstream_audits','workstream_audit_superseded',
      'site_copy','spend_categories','subscription_plans','markets','truck_position','schema_migrations','inspection_research_jobs'] loop
    execute format('drop policy if exists "business boundary" on public.%I', t);
  end loop;
  foreach t in array array['agreement_hours','customer_messages','square_disputes','square_refunds'] loop
    execute format('drop policy if exists "tenant isolation" on public.%I', t);
    execute format('drop trigger if exists stamp_tenant_tg on public.%I', t);
  end loop;
  drop trigger if exists stamp_tenant_from_parent_tg on public.agreement_hours;
  foreach t in array array['note_addenda','note_files','offer_approvals','offer_events','operator_agreement_events','content_versions',
      'merch_fulfillments','shop_order_items','product_86','initiative_goals','user_activity'] loop
    execute format('drop policy if exists "tenant isolation" on public.%I', t);
    execute format('drop trigger if exists stamp_tenant_from_parent_tg on public.%I', t);
    execute format('alter table public.%I drop column if exists tenant_id', t);
  end loop;
end $$;
-- the four functions 0480 restated, exactly as 0478 left them (create or replace keeps their grants)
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
  if coalesce(p_qty, 0) <= 0 then raise exception 'A delivery has to be more than zero.'; end if;
  if not exists (select 1 from public.inventory_items where name = p_item and market = p_market) then
    raise exception 'No shelf called % in %. Create the item first, so the count has somewhere to land.', p_item, p_market;
  end if;

  -- One shelf at a time: 0318's lock, so a recount and a delivery cannot interleave.
  perform pg_advisory_xact_lock(hashtextextended(p_item || '|' || p_market, 0));

  -- Who it came from and on what terms: what the caller says, else the purchase's supplier.
  v := coalesce(p_vendor_id, (select e.vendor_id from public.expenses e where e.id = p_expense_id));
  basis := coalesce(p_price_basis, (select ven.price_basis from public.vendors ven where ven.id = v));

  -- A shelf only ever counted by hand opens its ledger at that count, so the delivery lands on top of
  -- what the shelf shows instead of replacing it.
  if not exists (select 1 from public.inventory_ledger where item = p_item and market = p_market) then
    select qty into hand from public.inventory_items where name = p_item and market = p_market limit 1;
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
  delete from public.delivery_waitlist where lower(btrim(email)) = target;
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
   where market = p_market and archived_at is null;
$fn$;
-- field_ops_drift as 0401 left it, callable signed out again
CREATE OR REPLACE FUNCTION public.field_ops_drift()
 RETURNS TABLE(chk text, n bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $fn$
  select 'field_ops missing'::text as chk, count(*) as n from (
    select id from events union all select id from stops
    except select id from field_ops) x
  union all
  select 'spine drift', count(*) from event_tasks
    where coalesce(event_id, stop_id) is not null and field_op_id is distinct from coalesce(event_id, stop_id)
  union all
  select 'orders drift', count(*) from orders
    where coalesce(event_id, stop_id) is not null and field_op_id is distinct from coalesce(event_id, stop_id)
  union all
  select 'stale spine (unlinked rows)', count(*) from event_tasks
    where field_op_id is not null and event_id is null and stop_id is null
$fn$;
grant execute on function public.field_ops_drift() to anon;
drop table if exists public.platform_admins;
drop policy if exists "business boundary: files" on storage.objects;
-- 0283's view, exactly as 0283 made it
create or replace view public.v_tenant_isolation_gaps as
select c.relname::text as table_name,
       c.relrowsecurity  as rls_on,
       exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'stamp_tenant_tg') as stamped,
       exists (select 1 from pg_policy  p where p.polrelid = c.oid and p.polname = 'tenant isolation') as isolated,
       case
         when not c.relrowsecurity then 'rls off — decide before tenant #2'
         when not exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'tenant isolation')
           then 'UNPROTECTED — carries tenant_id, RLS on, no isolation policy'
         when not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'stamp_tenant_tg')
           then 'no stamping trigger — inserts may land without a tenant'
         else 'ok'
       end as verdict
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'tenants'
   and exists (select 1 from pg_attribute a
                where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped);
revoke all on public.v_tenant_isolation_gaps from public, anon, authenticated;
drop function if exists public.stamp_tenant_from_parent();
drop function if exists public.business_row_ok(regclass, uuid);
drop function if exists public.business_member_ok(uuid);
drop function if exists public.business_code_ok(text);
drop function if exists public.is_platform_admin();
drop function if exists public.in_founding_business();
delete from public.schema_migrations where version = '0480_business_boundary';
commit;
