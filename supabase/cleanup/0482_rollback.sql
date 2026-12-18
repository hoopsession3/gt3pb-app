-- 0482 rollback — puts back exactly what 0482 replaced (0024's active_event_id, 0219's stamp_order_event, 0376's
-- pass_watchdog), drops what it added (event_clock, event_live_at, event_takes_sale, event_for_sale, record_square_sale,
-- the Square-sale trigger and the switch's off trigger with their functions, events.live_ended_at)
-- and takes 0482 off the ledger. Rows filed while 0482 was in place keep their event_id.
-- Safe to run at any time; the app (lib/eventLive, the webhook's fallback) keeps working without 0482 — record_square_sale
-- missing sends the webhook to its own twin of the rule.
begin;

-- RELEASE ORDER, BACKWARDS (the review, 2026-12-17): the app and the database must never file by different rules. Before
-- this runs either every event is switched off (then the bare switch and the window agree: nothing is live) or the app
-- has already been put back to the version before 0482's app (then set gt3.rollback_app_reverted = 'on' in this session
-- first). Otherwise this stops, and nothing is changed.
do $$
begin
  if exists (select 1 from public.events where is_live)
     and coalesce(current_setting('gt3.rollback_app_reverted', true), '') <> 'on' then
    raise exception '0482 rollback: an event is switched on — End event first (or revert the app, then set gt3.rollback_app_reverted = ''on''). Nothing changed.';
  end if;
end $$;

create or replace function public.active_event_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.events where is_live = true limit 1;
$$;
revoke all on function public.active_event_id() from public, anon, authenticated;
grant execute on function public.active_event_id() to service_role;

create or replace function public.stamp_order_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.event_id is null then new.event_id := public.active_event_id(); end if;
  if new.event_id is null and new.stop_id is null then
    select current_stop_id into new.stop_id from public.live_status where id = 1 and is_live;
  end if;
  return new;
end; $$;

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
  select e.title into v_event from public.events e
   where e.is_live and e.tenant_id = v_tenant order by e.day desc nulls last limit 1;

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

drop trigger if exists events_live_ended_at on public.events;
drop function if exists public.events_live_ended_at();
drop function if exists public.event_takes_sale(boolean, timestamptz, date, int, text, timestamptz);
alter table public.events drop column if exists live_ended_at;
drop trigger if exists event_sales_square_rule on public.event_sales;
drop function if exists public.event_sales_square_rule();
drop function if exists public.record_square_sale(text, int, timestamptz);
drop function if exists public.event_for_sale(uuid, timestamptz);
drop function if exists public.event_live_at(boolean, date, int, text, timestamptz);
drop function if exists public.event_clock(text);
delete from public.schema_migrations where version like '0482%';

commit;
-- verify:
--   select to_regprocedure('public.event_for_sale(uuid,timestamptz)');                     -- null
--   select prosrc like '%is_live = true limit 1%' from pg_proc where proname = 'active_event_id'; -- t
