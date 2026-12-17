set lock_timeout = '5s';
-- 0482 — LIVE IS THE SWITCH AND THE CALENDAR, IN THE DATABASE TOO: ONE RULE FOR WHAT A SALE, AN ORDER AND AN ALERT ARE
--        FILED UNDER (2026-12-16; docs/incidents/2026-11-20-stale-live-event.md). HELD (supabase/held.json) until the
--        owner signs /docs 0482-production-authorization; nothing here rewrites a row that exists.
--
-- WHY. events.is_live is a switch a person throws (admin_set_event_live, 0024) and has to remember to throw back. In
-- production "C.O.R.E. Strong Pilates" (2026-11-20, one day) stayed switched on until 2026-12-16 18:50 UTC. What read the
-- bare switch as "live now": active_event_id() and through it stamp_order_event() (0024/0219, the BEFORE INSERT trigger
-- that files every new order); pass_watchdog() (0376 — its critical "Nobody is on the Pass" stayed open 26 days); and,
-- in the app, the Square webhook (event_sales.event_id) and the Pass's "here". Nothing was filed under the event in
-- those 26 days (attribution-findings.md) — no orders were placed. The rule had no bound; this gives it one.
--
-- THE RULE (lib/eventLive.ts says the same, word for word; scripts/db.eventwindow.test.mjs runs both over one table of
-- cases and fails if they disagree). An event is live at instant t when it is switched on, it has a day, and t is in
-- [its day at its start time, Eastern ; midnight Eastern after its last day (day + plan_days − 1)). An undated event is
-- never live. A start time that doesn't read as a clock (event_clock) starts the day at 00:00. Several qualify → the
-- latest start, then the greatest id. A sale or order is filed only under an event of its own business.
-- A SALE MADE WHILE LIVE, HEARD OF AFTER END EVENT (the review, 2026-12-17): a Square webhook can arrive after the owner
-- has switched the event off. When the switch goes off is recorded (events.live_ended_at, set by a trigger on is_live,
-- whatever path throws it); a sale made inside the window and BEFORE that moment is still the event's — as it would have
-- been had the webhook come in time (the switch on, the rule's window: when it was thrown on is not asked, then or now) —
-- for 72 hours
-- after it was switched off: a bound meant to outlast a late or retried webhook (to be confirmed against Square's published
-- retry schedule before signing — 0482-production-authorization §1) while never filing a sale under an event switched
-- off days ago. Past 72 hours a first-time word about a sale files under nothing, as any sale outside the rule does; a
-- later word about a sale already filed changes only its amount. Switching an event back on clears the mark.
-- Reading a start time: H or H:MM, optional am/pm; any run of whitespace — tabs, newlines, no-break spaces (U+00A0,
-- U+202F, U+3000 …: exactly JavaScript's \s) — reads as one space, and digits are ASCII 0-9, in both twins.
--
-- WHAT CHANGES (one nullable column, functions and three triggers; no table is rewritten, no row is touched):
--   events.live_ended_at              when the switch was last thrown off (null while on, and for rows from before)
--   events_live_ended_at (trigger)    stamps it on is_live true→false, clears it on false→true
--   event_clock(text)                 the start-time reader ("10", "10:30", "6pm", "6:30 PM", "18:30"; else null)
--   event_live_at(…, at)              the rule, for one event at one instant
--   event_takes_sale(…, at)           in its window at `at`, and switched on now — or off since `at`, within 72 hours
--   event_for_sale(tenant, at)        the event a sale made at `at` for `tenant` is filed under (definer; service role)
--   active_event_id()                 = event_for_sale(the caller's business, now()) — its callers unchanged
--   stamp_order_event()               files an order by its own business and time; an event_id written by the app must
--                                     be an event of the order's business (42501 otherwise) whose window takes the
--                                     order's time (otherwise filed under no event — never moved to another)
--   event_sales_square_rule (trigger) every Square row is held to the rule — at the payment's own time when the writer
--                                     says it (record_square_sale); a row naming no event is filed by the rule now; a row
--                                     naming an event the rule doesn't allow now is filed under none (never moved to
--                                     another): no writer, old app or new, can file a Square sale outside a window
--   record_square_sale(id, cents, at) the webhook's one write: files the sale at Square's created_at (a delayed webhook
--                                     files where the sale was made), dedupes by payment id, later words change only the
--                                     amount (R10b)
--   pass_watchdog()                   asks event_for_sale, not the switch
-- The switch itself, admin_set_event_live, events_one_live (0024) and the 0381 grants are unchanged.
--
-- WITH OR WITHOUT 0480 (the business boundary, held). 0480 wraps admin_set_event_live and adds boundaries; it touches none
-- of the functions here, and this touches none of its. The tenant here is the caller's (current_tenant(), what 0040's
-- stamp_tenant uses) else the row's own tenant_id else the founding business — the same answer in either order
-- (db.eventwindow.test.mjs applies 0480 before and after this and asserts the same filing).
--
-- existing rows: pass_watchdog — it runs every minute (0376's cron) and closes its own open line when nothing qualifies;
-- no other row is rewritten. Filing applies to rows written after this.
-- changelog: none here — what a person sees changing ("Left on", "Waiting", End event) ships with the app; the account
-- of why is docs/incidents/2026-11-20-stale-live-event.md.
-- Rollback: supabase/cleanup/0482_rollback.sql (restores 0024/0219/0376's definitions, drops the new functions and the
-- trigger, takes 0482 off the ledger).

begin;

-- ── 0. pre-checks: stop (nothing changed) unless the three functions this replaces are the ones it was written against —
--    0024's active_event_id, 0219's stamp_order_event, 0376's pass_watchdog, fingerprinted as production holds them on
--    2026-12-16 (md5 of the source with its -- comments dropped and its whitespace folded: the SQL editor keeps no comments) — or already 0482's (a second paste changes nothing).
do $$
declare
  want constant jsonb := '{"active_event_id": "e4421c15abbe50d2e78a47828270b92c", "stamp_order_event": "e7baa1fc144a47c5d8807df22e0c1dab", "pass_watchdog": "74294e0559fc622707185cb2cda8a871"}';
  f text; m text; src text;
begin
  for f in select jsonb_object_keys(want) loop
    select md5(btrim(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g'))), prosrc into m, src
      from pg_proc where pronamespace = 'public'::regnamespace and proname = f;
    if m is null then raise exception '0482: public.%() is not here — stop.', f; end if;
    if m <> want ->> f and src not like '%event_for_sale%' and src not like '%public.event_for_sale(coalesce(public.current_tenant()%' then
      raise exception '0482: public.%() is not the definition this was written against (md5 %, want %) — stop: read what changed first.', f, m, want ->> f;
    end if;
  end loop;
  if not exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                  where i.indrelid = 'public.event_sales'::regclass and i.indisunique and a.attname = 'square_payment_id' and i.indnatts = 1) then
    raise exception '0482: event_sales.square_payment_id is not unique — record_square_sale''s dedupe needs it. Stop.';
  end if;
end $$;

-- When the switch was last thrown off — a sale made before it, inside the window, is still the event's for 72 hours
-- after (event_takes_sale).
alter table public.events add column if not exists live_ended_at timestamptz;
comment on column public.events.live_ended_at is
  '0482: when is_live last went true→false (trigger events_live_ended_at); null while switched on. A late Square webhook for a sale made before it, inside the window, is filed under the event for 72 hours after.';
create or replace function public.events_live_ended_at() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(old.is_live, false) and not coalesce(new.is_live, false) then new.live_ended_at := now();
  elsif coalesce(new.is_live, false) and not coalesce(old.is_live, false) then new.live_ended_at := null;
  end if;
  return new;
end $$;
drop trigger if exists events_live_ended_at on public.events;
create trigger events_live_ended_at before update of is_live on public.events
  for each row execute function public.events_live_ended_at();

create or replace function public.event_clock(p text) returns time
language plpgsql immutable set search_path = public as $$
declare m text[]; h int; mi int; ap text;
begin
  -- Any run of whitespace JavaScript's \s knows (tab, newline, no-break and wide spaces) is one space; ASCII digits only.
  m := regexp_match(btrim(regexp_replace(coalesce(p, ''), '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g')),
                    '^([0-9]{1,2})(?::([0-9]{2}))? ?([AaPp][Mm])?$');
  if m is null then return null; end if;
  h := m[1]::int; mi := coalesce(m[2], '0')::int; ap := lower(m[3]);
  if ap is not null and (h < 1 or h > 12) then return null; end if;
  if ap = 'pm' and h < 12 then h := h + 12; end if;
  if ap = 'am' and h = 12 then h := 0; end if;
  if h > 23 or mi > 59 then return null; end if;
  return make_time(h, mi, 0);
end $$;

create or replace function public.event_live_at(p_is_live boolean, p_day date, p_plan_days int, p_start_time text, p_at timestamptz)
returns boolean language sql stable set search_path = public as $$
  select coalesce(p_is_live, false) and p_day is not null
     and p_at >= ((p_day + coalesce(public.event_clock(p_start_time), time '00:00')) at time zone 'America/New_York')
     and p_at <  (((p_day + greatest(coalesce(p_plan_days, 1), 1))::timestamp) at time zone 'America/New_York')
$$;
comment on function public.event_live_at(boolean, date, int, text, timestamptz) is
  '0482: is an event live at an instant? Switched on, dated, and the instant in [day at start time, midnight after its last day), Eastern. lib/eventLive.ts eventLiveState says the same.';

create or replace function public.event_takes_sale(p_is_live boolean, p_live_ended_at timestamptz, p_day date, p_plan_days int,
                                                   p_start_time text, p_at timestamptz) returns boolean
language sql stable set search_path = public as $$
  select (coalesce(p_is_live, false)
          or (p_live_ended_at is not null and p_at < p_live_ended_at and now() - p_live_ended_at <= interval '72 hours'))
     and public.event_live_at(true, p_day, p_plan_days, p_start_time, p_at)
$$;
comment on function public.event_takes_sale(boolean, timestamptz, date, int, text, timestamptz) is
  '0482: may a sale made at p_at be filed under this event? Inside its window, and switched on now — or switched off after p_at (live_ended_at) no more than 72 hours ago (a late webhook). lib/eventLive.ts eventTakesSale says the same.';

create or replace function public.event_for_sale(p_tenant uuid, p_at timestamptz) returns uuid
language sql stable security definer set search_path = public as $$
  select e.id from public.events e
   where e.tenant_id = coalesce(p_tenant, '00000000-0000-0000-0000-000000000001'::uuid)   -- an event with no business: never
     and (e.is_live or e.live_ended_at is not null)
     and public.event_takes_sale(e.is_live, e.live_ended_at, e.day, e.plan_days, e.start_time, coalesce(p_at, now()))
   order by (e.day + coalesce(public.event_clock(e.start_time), time '00:00')) desc, e.id desc
   limit 1
$$;
comment on function public.event_for_sale(uuid, timestamptz) is
  '0482: the event a sale or order made at p_at for business p_tenant is filed under — event_takes_sale, of that business; the latest start, then the greatest id. lib/eventLive.ts eventForSale says the same.';

create or replace function public.active_event_id() returns uuid
language sql stable security definer set search_path = public as $$
  select public.event_for_sale(coalesce(public.current_tenant(), '00000000-0000-0000-0000-000000000001'::uuid), now())
$$;

create or replace function public.stamp_order_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_tenant uuid := coalesce(public.current_tenant(), new.tenant_id, '00000000-0000-0000-0000-000000000001'::uuid);
begin
  if new.event_id is null then
    new.event_id := public.event_for_sale(v_tenant, coalesce(new.created_at, now()));
  elsif exists (select 1 from public.events e where e.id = new.event_id and e.tenant_id is distinct from v_tenant) then
    raise exception 'That event belongs to another business.' using errcode = '42501';
  elsif not exists (select 1 from public.events e where e.id = new.event_id
                      and public.event_takes_sale(e.is_live, e.live_ended_at, e.day, e.plan_days, e.start_time, coalesce(new.created_at, now()))) then
    -- named, of this business, but its window doesn't take the order's time: filed under no event (never moved to another).
    new.event_id := null;
  end if;
  if new.event_id is null and new.stop_id is null then
    select current_stop_id into new.stop_id from public.live_status where id = 1 and is_live;
  end if;
  return new;
end; $$;

create or replace function public.event_sales_square_rule() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_at     timestamptz := nullif(current_setting('gt3.sale_at', true), '')::timestamptz;
  v_tenant uuid := coalesce(public.current_tenant(), new.tenant_id, '00000000-0000-0000-0000-000000000001'::uuid);
begin
  if v_at is not null then
    -- record_square_sale: filed at the payment's own time, by the rule.
    new.event_id := public.event_for_sale(v_tenant, least(v_at, now()));
  elsif new.event_id is null then
    -- a writer that names no event: the rule, now.
    new.event_id := public.event_for_sale(v_tenant, now());
  elsif not exists (select 1 from public.events e where e.id = new.event_id and e.tenant_id = v_tenant
                      and public.event_takes_sale(e.is_live, e.live_ended_at, e.day, e.plan_days, e.start_time, now())) then
    -- a writer that names an event the rule doesn't allow now (an old app's bare switch, another business's event):
    -- filed under nothing — never moved to a different event than the one it named.
    new.event_id := null;
  end if;
  return new;
end $$;
drop trigger if exists event_sales_square_rule on public.event_sales;
create trigger event_sales_square_rule before insert on public.event_sales
  for each row when (new.source = 'square') execute function public.event_sales_square_rule();

create or replace function public.record_square_sale(p_payment_id text, p_amount_cents int, p_paid_at timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_event uuid;
begin
  if p_payment_id is null or btrim(p_payment_id) = '' then raise exception 'A Square payment id is needed.' using errcode = '22023'; end if;
  perform set_config('gt3.sale_at', least(coalesce(p_paid_at, now()), now())::text, true);
  insert into public.event_sales (square_payment_id, source, amount_cents)
  values (p_payment_id, 'square', coalesce(p_amount_cents, 0))
  on conflict (square_payment_id) do update set amount_cents = excluded.amount_cents
  returning event_id into v_event;
  perform set_config('gt3.sale_at', '', true);
  return v_event;
end $$;

-- Helpers and the webhook's write: the service role's (and other definer functions'), nobody else's — as 0381 left
-- active_event_id. event_clock and event_live_at are plain readers of their arguments, open as any built-in.
revoke all on function public.event_for_sale(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.record_square_sale(text, int, timestamptz) from public, anon, authenticated;
revoke all on function public.active_event_id() from public, anon, authenticated;
revoke all on function public.event_sales_square_rule() from public, anon, authenticated;
revoke all on function public.events_live_ended_at() from public, anon, authenticated;
grant execute on function public.event_for_sale(uuid, timestamptz), public.record_square_sale(text, int, timestamptz),
  public.active_event_id() to service_role;

create or replace function public.pass_watchdog() returns int
language plpgsql security definer set search_path = public as $$
declare
  v_tenant    uuid := public.effective_tenant();
  et          constant text := 'America/New_York';
  v_truck     boolean;
  v_event     text;
  v_what      text;
  v_list      text;
  v_last_who  text;
  v_last_app  text;
  v_last_at   timestamptz;
  v_title     text;
  v_body      text;
  v_open      uuid;
  v_was_title text;
  v_was_body  text;
  v_was_seen  timestamptz;
begin
  select coalesce(bool_or(l.is_live), false) into v_truck from public.live_status l where l.tenant_id = v_tenant;
  -- 0482: the event a sale made now would be filed under — the switch AND its window, this business (event_for_sale).
  select e.title into v_event from public.events e where e.id = public.event_for_sale(v_tenant, now());

  -- Watched — a device on the Pass, its feed live, heard from in the last five minutes — or no service at all: the line
  -- closes (0340's way: the mechanism's ack, ack_by null).
  if not (v_truck or v_event is not null) or exists (
       select 1 from public.device_heartbeats h
        where h.tenant_id = v_tenant and h.surface = 'pass' and h.feed = 'live'
          and h.last_seen > now() - interval '5 minutes') then
    update public.alerts set ack_at = now()
     where kind = 'pass_unwatched' and subject_id is null and ack_at is null;
    return 0;
  end if;

  v_what := case
    when v_truck and v_event is not null then 'The truck is live and ' || v_event || ' is on'
    when v_truck then 'The truck is live'
    else v_event || ' is live'
  end;

  -- On the Pass and not hearing: the devices heard from on it in the last five minutes, newest first, three at most.
  select string_agg(d.words, ', ' order by d.last_seen desc) into v_list
    from (select coalesce(nullif(btrim(p.display_name), ''), 'a crew member')
                 || case h.app when 'ios' then ' in the app' else ' in a browser' end
                 || ' (' || case h.feed when 'reconnecting' then 'reconnecting'
                                        when 'down'         then 'feed down'
                                        when 'signed-out'   then 'signed out'
                                        else 'feed not reported' end || ')' as words,
                 h.last_seen
            from public.device_heartbeats h
            left join public.profiles p on p.id = h.user_id
           where h.tenant_id = v_tenant and h.surface = 'pass' and h.last_seen > now() - interval '5 minutes'
           order by h.last_seen desc
           limit 3) d;

  if v_list is not null then
    v_title := 'The Pass isn''t hearing orders';
    v_body := v_what || ', and the Pass is open on ' || v_list || ' — a new order may not reach it. '
      || 'Close the Pass and open it again on that device, or check its signal.';
  else
    v_title := 'Nobody is on the Pass';
    select coalesce(nullif(btrim(p.display_name), ''), 'a crew member'),
           case h.app when 'ios' then 'in the app' else 'in a browser' end, h.last_seen
      into v_last_who, v_last_app, v_last_at
      from public.device_heartbeats h
      left join public.profiles p on p.id = h.user_id
     where h.tenant_id = v_tenant and h.surface = 'pass'
     order by h.last_seen desc
     limit 1;
    v_body := v_what || ', and no phone or iPad has had the Pass open for five minutes — nobody is watching for new orders. '
      || case when v_last_at is null then ''
              else 'The last to have it open was ' || v_last_who || ' (' || v_last_app || '), at '
                   || case when (v_last_at at time zone et)::date = (now() at time zone et)::date
                           then to_char(v_last_at at time zone et, 'FMHH12:MI AM')
                           else to_char(v_last_at at time zone et, 'Dy, Mon FMDD, FMHH12:MI AM') end
                   || ' ET. ' end
      || 'Open the Pass on the phone or iPad at the window, or go offline if service is over.';
  end if;

  -- Quiet between: an open line already saying exactly this, written in the last five minutes, is left alone. Keyed on
  -- the kind (0336) — the words are only compared to see whether they changed.
  select a.id, a.title, a.body, a.last_seen_at into v_open, v_was_title, v_was_body, v_was_seen
    from public.alerts a
   where a.kind = 'pass_unwatched' and a.subject_id is null and a.ack_at is null
   order by a.created_at desc
   limit 1;
  if v_open is not null and v_was_title = v_title and v_was_body is not distinct from v_body
     and v_was_seen > now() - interval '5 minutes' then
    return 1;
  end if;

  perform public.alert_open_once(
    'pass_unwatched', null, 'critical', 'order', v_title, v_body, '/crew?s=now',
    interval '15 minutes');
  return 1;
end $$;

revoke all on function public.pass_watchdog() from public, anon, authenticated;

select public.record_migration('0482_live_is_the_switch_and_the_calendar');

commit;

-- verify:
--   select public.event_clock('6:30 PM'), public.event_clock('10'), public.event_clock('Noon');            -- 18:30, 10:00, null
--   select public.event_live_at(true, public.business_day() - 1, 1, null, now());                           -- f (yesterday)
--   select public.event_live_at(true, null, 1, null, now());                                                 -- f (undated)
--   select prosrc like '%event_for_sale%' from pg_proc where proname in ('active_event_id','stamp_order_event','pass_watchdog'); -- t,t,t
--   select tgname from pg_trigger where tgrelid = 'public.event_sales'::regclass and tgname = 'event_sales_square_rule'; -- 1 row
--   select has_function_privilege('authenticated', 'public.record_square_sale(text,int,timestamptz)', 'execute');        -- f
