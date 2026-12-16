-- 0480 PRE-PASTE CHECK (read-only: counts, names, booleans and md5 fingerprints only — no row's contents). Run in the SQL
-- editor BEFORE pasting 0480_business_boundary.sql. Every row should say t; any f → stop and read the assessment.
-- Fingerprints are of each function's body (the 48 0480 wraps and the 4 it restates) as the migrations make it at ledger 0478 (with or without the held 0474 —
-- 0474 changes none of them): md5 of prosrc with whitespace made one space.
with founding as (select '00000000-0000-0000-0000-000000000001'::uuid as id),
fp(fname, idargs, md5) as (values
    ('admin_set_customer_tier', 'uuid, text', '54ca481b7f801ff1e4ab7eefd52deca0'),
    ('admin_set_customer_vip', 'uuid, boolean', '63cf5128fa49d75223cc6058a4d03a91'),
    ('admin_set_display_name', 'uuid, text', 'a6348043daac935501c62975a6e4446a'),
    ('admin_set_driver', 'uuid, boolean', '2a43e874f773215bbd421b5bd4d925cf'),
    ('admin_set_member', 'uuid, integer, integer, boolean', '3a75094b57f35b73826ad7b0bada85a4'),
    ('admin_set_role', 'uuid, text', '960e847a491f99a47cb972ac43ad5b11'),
    ('promote_to_crew', 'uuid, text, text, boolean', 'c7cc751e3d62798a077f100d2d266034'),
    ('set_market_lead', 'uuid, text', 'a34393d6e319c5bf60eb3df1bd3c83f2'),
    ('set_member_market', 'uuid, text', '38c99228db2432125ac85cc99aa3575e'),
    ('award_manual_point', 'text', '0ec7c27df5755862060704eb354a48bf'),
    ('give_free_cup', 'text, text', '61280ac76f5f328ce58138be8d376a9d'),
    ('member_by_code', 'text', '31d1444139cf2a188f66d95eecf92c56'),
    ('member_card', 'text', '07c1fd66bb20899e940f0d0786b43a4e'),
    ('use_credit', 'text, integer, text', '21442f79214a2e16e861c0c020f3f41d'),
    ('admin_set_event_live', 'uuid, boolean', '7443391c59807957b4acc6e38aa0cf09'),
    ('admin_set_live', 'uuid, boolean', '793d1197066ba655dd39982117c1a594'),
    ('cancel_stop', 'uuid, text', '9419e502cac799349ccaa3279dd2953e'),
    ('resync_stop_from_vendor', 'uuid', 'c269e1bf3418c41f44808d7e7f92f418'),
    ('void_stop_orders', 'uuid', 'b6c62e9accb5ce734a97e755c9dbb2e4'),
    ('advance_proposal', 'uuid, text, text', '8204acc8c329e2ffc93e3c208c9cc855'),
    ('collect_reserve_claim', 'uuid', 'f093dcd1b5840125640113e153431639'),
    ('countersign_agreement', 'uuid, text', '0ebd90749db903e3ce0e31e83c2a7cc6'),
    ('discard_agreement', 'uuid, text', 'a53e30eee22bd6e138a54a7d5c022870'),
    ('sign_agreement', 'uuid, text', '750c6ec29b7e678b8336b0e02ec5eb87'),
    ('supersede_agreement', 'uuid, text', '5664fe251bfcc81748b3ff124846117e'),
    ('decide_on_offer', 'uuid, text, text', '8acdf5846fe68f5f5d1ee546df2790e3'),
    ('submit_offer_for_review', 'uuid', '75d9246258abac82d6439ad898bfd1f7'),
    ('discard_batch', 'uuid, text', 'f062bc3431c3b3d2c96e6552abfea6f9'),
    ('ensure_batch_steps', 'uuid', '5ade0c0fa40e1e250a0bbc8c09f31e82'),
    ('set_batch_step', 'uuid, integer, boolean', '85800b593e69376072944711e5d56332'),
    ('log_batch_consumption', 'uuid, boolean', 'e7b6f893fbf2a5b57efcb43667923db7'),
    ('log_batch_use', 'uuid, text, numeric, uuid, text', '6edb26ead2cca01067d18c4bc9df7693'),
    ('map_ingredient', 'text, uuid, numeric, text, text, text', '83f5923e68086e8c480fd3cedf89690c'),
    ('void_expense', 'uuid, text', 'bf22b318040eb100c03deabc7546578d'),
    ('void_jug_entry', 'uuid, text', '12f976ace9b59c49ae1e881fc47231e4'),
    ('void_loop_txn', 'uuid, text', '5c66f39b0708530433f949e80af76c2c'),
    ('merge_vendors', 'uuid, uuid[]', 'b51a16cb63c770688f1a5a4498bc8db6'),
    ('admin_set_offline', '', 'adacedc8330cc43717f9d8896466e897'),
    ('admin_set_truck_pos', 'double precision, double precision', '0bc113efce850ae5d3629bd0ca1f3e3f'),
    ('set_market_live', 'text, boolean', 'ab6a534ac7f779fb56fe0e3df86afab8'),
    ('set_market_offer_disclaimer', 'text, text', '890fd6fe673097af8aef83ef0955d243'),
    ('set_market_office_terms', 'text, integer, integer, text', '1d2102cd6c168feff1ad4ed65a28f0ff'),
    ('set_market_opens_on', 'text, date', '5923d33932aa84f22468326fedecb142'),
    ('reset_inventory_count', 'text, text', '88c70d43fb5f079c4a7e400336c2eb21'),
    ('save_workstream_audit', 'uuid, timestamp with time zone, jsonb, jsonb, text', 'c132f93eaa3e275b1d6984131a17954a'),
    ('tidy_stale_content', 'integer', 'e3737077c314c0b4045b1f59d32a430c'),
    ('stale_content_count', '', 'f129ce90f79799a12107af2341f46921'),
    ('report_sales', 'integer', 'e457ad7594c3d2c560c15643de5aed8c'),
    ('receive_lot', 'text, text, numeric, text, integer, text, uuid, date, text, uuid, text', 'a5b5b10580b05ace163886fcdaf77762'),
    ('leave_waitlist', 'text', '29961d19c5fbbc587317c1076de7806d'),
    ('resolve_ingredient', 'text, text', '80ad53fd45e38fcee5925b62ce975e9e'),
    ('market_brew_capacity', 'text', '540ee202e131fe00070c5569504c45ae'),
    ('field_ops_drift', '', '6de4d9afad062ed30bcbc41febfdc683')
)
select 'exactly one business, the founding tenant' as what,
       (select count(*) from public.tenants) = 1 and exists (select 1 from public.tenants t, founding f where t.id = f.id) as as_expected
union all
select 'every profile is the founding business''s (no account was ever filed under another business)',
       not exists (select 1 from public.profiles p, founding f where p.tenant_id is distinct from f.id)
union all
select '0305''s guard is on public.tenants and enabled',
       exists (select 1 from pg_trigger where tgrelid = 'public.tenants'::regclass and tgfoid = 'public.guard_second_tenant()'::regprocedure and tgenabled = 'O')
union all
select 'ledger: 0478 in, 0480 not', exists (select 1 from public.schema_migrations where version like '0478%')
       and not exists (select 1 from public.schema_migrations where version like '0480%')
union all
select 'no business-boundary helper or _pre0480 function exists yet',
       not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and (proname like '%\_pre0480' escape '\'
                   or proname in ('business_row_ok','business_member_ok','business_code_ok','in_founding_business','is_platform_admin','is_platform_owner','stamp_tenant_from_parent')))
union all
select 'no platform_admins table yet (0480 makes it, empty)', to_regclass('public.platform_admins') is null
union all
select 'the four tenant_id tables hold only the founding business''s rows (or none)',
       not exists (select 1 from public.agreement_hours a, founding f where a.tenant_id <> f.id)
   and not exists (select 1 from public.customer_messages a, founding f where a.tenant_id <> f.id)
   and not exists (select 1 from public.square_disputes a, founding f where a.tenant_id <> f.id)
   and not exists (select 1 from public.square_refunds a, founding f where a.tenant_id <> f.id)
union all
select 'no child table has a tenant_id column yet', not exists (select 1 from pg_attribute where attname = 'tenant_id' and not attisdropped
       and attrelid in ('public.note_addenda'::regclass, 'public.note_files'::regclass, 'public.offer_approvals'::regclass, 'public.offer_events'::regclass,
         'public.operator_agreement_events'::regclass, 'public.content_versions'::regclass, 'public.merch_fulfillments'::regclass,
         'public.shop_order_items'::regclass, 'public.product_86'::regclass, 'public.initiative_goals'::regclass, 'public.user_activity'::regclass))
union all
select 'function ' || fp.fname || '(' || fp.idargs || ') is the body this was reviewed against',
       exists (select 1 from pg_proc p where p.oid = to_regprocedure('public.' || fp.fname || '(' || fp.idargs || ')') and p.prosecdef
               and md5(btrim(regexp_replace(p.prosrc, '\s+', ' ', 'g'))) = fp.md5)
  from fp;
