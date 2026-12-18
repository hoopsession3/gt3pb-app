-- 0482 pre-paste check — READ-ONLY. Run in the SQL editor before pasting 0482; every row must say t.
select '0482 not applied yet' as what, not exists (select 1 from public.schema_migrations where version like '0482%') as as_expected
union all select 'no event switched on (the release window: both rules agree only while none is)', (select count(*) = 0 from public.events where is_live)
union all select 'active_event_id is 0024''s', (select md5(btrim(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g'))) = 'e4421c15abbe50d2e78a47828270b92c' from pg_proc where pronamespace = 'public'::regnamespace and proname = 'active_event_id')
union all select 'stamp_order_event is 0219''s', (select md5(btrim(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g'))) = 'e7baa1fc144a47c5d8807df22e0c1dab' from pg_proc where pronamespace = 'public'::regnamespace and proname = 'stamp_order_event')
union all select 'pass_watchdog is 0376''s', (select md5(btrim(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g'))) = '74294e0559fc622707185cb2cda8a871' from pg_proc where pronamespace = 'public'::regnamespace and proname = 'pass_watchdog')
union all select 'event_sales.square_payment_id is unique', exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = 'public.event_sales'::regclass and i.indisunique and a.attname = 'square_payment_id' and i.indnatts = 1)
union all select 'no trigger named event_sales_square_rule yet', not exists (select 1 from pg_trigger where tgrelid = 'public.event_sales'::regclass and tgname = 'event_sales_square_rule')
union all select 'none of 0482''s functions exist yet', (select count(*) = 0 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('event_clock','event_live_at','event_for_sale','record_square_sale','event_sales_square_rule'))
union all select 'one business (0305''s guard in place)', (select count(*) = 1 from public.tenants)
union all select 'business_day() is 0348''s Eastern day', (select public.business_day() = (now() at time zone 'America/New_York')::date);
