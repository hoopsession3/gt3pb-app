-- 0480 ROW COUNTS (read-only: counts only). Run in the SQL editor before pasting 0480 to size its lock window: 0480 adds a
-- column, validates a foreign key, builds an index and runs a (no-op) backfill on each child table, all under locks held to
-- COMMIT. Exact counts, one row per table; under ~100k rows in all the paste should take a few seconds.
select 'note_addenda' as tbl, count(*) as n from public.note_addenda
union all select 'note_files', count(*) from public.note_files
union all select 'offer_approvals', count(*) from public.offer_approvals
union all select 'offer_events', count(*) from public.offer_events
union all select 'operator_agreement_events', count(*) from public.operator_agreement_events
union all select 'content_versions', count(*) from public.content_versions
union all select 'merch_fulfillments', count(*) from public.merch_fulfillments
union all select 'shop_order_items', count(*) from public.shop_order_items
union all select 'product_86', count(*) from public.product_86
union all select 'initiative_goals', count(*) from public.initiative_goals
union all select 'user_activity', count(*) from public.user_activity
union all select 'agreement_hours', count(*) from public.agreement_hours
union all select 'customer_messages', count(*) from public.customer_messages
union all select 'square_disputes', count(*) from public.square_disputes
union all select 'square_refunds', count(*) from public.square_refunds
union all select 'storage.objects', count(*) from storage.objects
order by 1;
