-- 0485 · A DEAL IS WORKED IN ONE PLACE (HELD — see supabase/held.json)
--
-- Why (2026-12-17, a live commercial proposal): the pipeline could say an account was "warm" or "sampled", but not that a
-- proposal was on the table, under negotiation or signed; what was learned in a meeting lived in a note's body; the
-- options GT3 could run (a long-term café, recurring pop-ups, pop-ups first and then a café) were plans with no menu, no
-- staffing, no hours and no terms; and nothing tied what the customer was offered to the catalog, the recipes and the
-- costing that price it. This extends what exists — nothing new stands beside it:
--
--   1. THE PIPELINE'S STAGES (opportunities.stage). The Playbook's enum (0265) gains the deal's own steps:
--        lead → engagement → discovery → solution → proposal_sent → negotiation → agreement → launch → live → expand (+ lost)
--      Existing rows move by meaning: warm → engagement, sampled → discovery, pilot → launch. The three old words are
--      mapped the same way on every write (a trigger), so an app or function still saying "warm" during a deploy lands
--      where this one would. advance_proposal (0345) is restated with the new words, forward only: sent → proposal_sent,
--      negotiating → negotiation, won → agreement (live stays the operating book a launch leads to), lost → lost.
--   2. WHAT A DEAL KNOWS (deal_facts). Contacts, requirements, open questions, decisions, dependencies, next actions,
--      documents (links) and proposed offerings — each with its PROVENANCE: customer-confirmed, GT3 assumption, proposed
--      term or unresolved dependency — and the topic it touches (permitting, food handling, commissary, equipment,
--      staffing, POS, commercial…). Meetings stay the house's meeting_notes (opportunity_id, 0175); tasks stay the house's
--      task engine (event_tasks, owned by the meeting they came from) — a fact may name the meeting it came from. A task
--      added by hand hangs from the opportunity itself: event_tasks gains a fifth parent, opportunity_id (one-owner kept).
--   3. THE OFFERING LIBRARY (offerings, offering_items). An offering is composed BY REFERENCE from what exists: a drink
--      (products), a bowl (food_items), a subscription (subscription_plans), a service (deals). It holds which ones and how
--      many — no price, no cost, no recipe: those are read from their own tables and from costing every time.
--   4. OPERATING MODELS (deal_models, deal_model_offerings). Each model is one vision_plans row (the Plans' "The plan /
--      Traffic / The room / Money", its room in The store, its pictures) plus what running it takes: a menu from the
--      library, staffing, hours, equipment, prep, expenses, commercial terms, the planner's assumptions (each labelled),
--      and its last projection. A model can be marked "our proposed alternative". It has an internal name (label) and a
--      PUBLIC TITLE — the only name a customer's link shows for it (and for its plan); approval needs one. Its facility concept is its plan's room
--      (layout_id) and pictures; design_ref names a Design Studio design (PR #152, by interface — no key until 0481 lands).
--   5. THE PROPOSAL ON THE LINK (vision_share_payload / vision_share_live, wrapped as 0478 wrapped 0467/0472). A plan on a
--      link whose model is APPROVED (an owner's act) carries `proposal`: the model's customer words — name, summary,
--      hours, menu (offering names and words; prices only when the model shows them), and the terms, staffing,
--      equipment, prep, expenses and planner figures the owner marked disclosable, row by row. Internal costs, margins,
--      labour and assumptions never travel otherwise. The publication contract is unchanged: it reaches a link only when
--      reviewed and published; the live gate only takes away (un-approved, deleted, an offering taken off, a row no longer
--      disclosable: gone at once). A link without an approved model sends exactly what it sent before (same fingerprint).
--      Publishing a link that carries a proposal is an OWNER's act (a trigger on vision_shares), as approving the model is.
--
-- Security: every new table is the business's (tenant_id defaulted, stamp_tenant, the restrictive "tenant isolation"
-- policy) and owners' and admins' only (is_admin); signed-out people never read them; the reporting role never does. No
-- new SECURITY DEFINER function: the guards run as the caller (under the caller's RLS, so another business's rows are not
-- there to point at). advance_proposal stays the definer it was (0180/0345), restated with the same signature and grants.
--
-- Rollback: drop table public.deal_model_offerings, public.deal_models, public.offering_items, public.offerings,
--   public.deal_facts; drop trigger vision_share_proposal_owner_tg and zz_event_task_deal_business and their functions;
--   delete event_tasks rows with opportunity_id, restore 0164's event_tasks_one_owner, drop column event_tasks.opportunity_id; alter function public.vision_share_payload_0478(public.vision_shares) rename to vision_share_payload
--   (after dropping this one), the same for vision_share_live; re-run 0478's vision_share_texts; drop functions
--   deal_model_public, deal_proposal_gate, deal_rows_kept, deal_rows_ok, deal_same_business, deal_model_guard,
--   opportunity_stage_words; re-run 0345's advance_proposal; map the stages back (engagement→warm, discovery→sampled,
--   launch→pilot, solution→warm, proposal_sent/negotiation→sampled, agreement→pilot) and restore 0265's check; take 0485
--   off the ledger. Links published while 0485 stood keep `proposal` in their stored revision; the rolled-back live
--   function passes it through, so republish or turn off such links first.
-- lock-timeout: below — one check constraint and one trigger on opportunities; everything else is new
-- changelog: none until it is applied — the owner's deal workspace

set lock_timeout = '5s';

-- ── 1. The stages ──────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.opportunities drop constraint if exists opportunities_stage_check;
update public.opportunities set stage = case stage when 'warm' then 'engagement' when 'sampled' then 'discovery' when 'pilot' then 'launch' else stage end
 where stage in ('warm', 'sampled', 'pilot');
alter table public.opportunities add constraint opportunities_stage_check
  check (stage in ('lead', 'engagement', 'discovery', 'solution', 'proposal_sent', 'negotiation', 'agreement', 'launch', 'live', 'expand', 'lost'));

-- The retired words, mapped on every write (an older app, the booking inbox's promote, a function not yet restated).
create or replace function public.opportunity_stage_words() returns trigger language plpgsql set search_path = public as $$
begin
  new.stage := case new.stage when 'warm' then 'engagement' when 'sampled' then 'discovery' when 'pilot' then 'launch' else new.stage end;
  return new;
end $$;
revoke all on function public.opportunity_stage_words() from public, anon, authenticated;
drop trigger if exists opportunities_stage_words on public.opportunities;
create trigger opportunities_stage_words before insert or update of stage on public.opportunities
  for each row execute function public.opportunity_stage_words();

-- advance_proposal, restated from 0345 with the stage in 0485's words — forward only. Nothing else changes.
create or replace function public.advance_proposal(p_opportunity uuid, p_to text, p_note text default null)
  returns public.proposals language plpgsql security definer set search_path = public as $$
declare pr public.proposals; prev text;
begin
  if not public.is_staff() then raise exception 'not authorized'; end if;
  if p_to not in ('draft','in_review','sent','negotiating','won','lost') then raise exception 'bad status'; end if;
  if p_to in ('won','lost') and not public.is_admin() then raise exception 'only the owner records the decision'; end if;

  select * into pr from public.proposals where opportunity_id = p_opportunity;
  if not found then
    insert into public.proposals(opportunity_id, status, created_by, updated_by)
      values (p_opportunity, 'draft', auth.uid(), auth.uid()) returning * into pr;
  end if;
  prev := pr.status;

  update public.proposals set
    status = p_to,
    decision_note = coalesce(p_note, decision_note),
    decided_by = case when p_to in ('won','lost') then auth.uid() else decided_by end,
    decided_at = case when p_to in ('won','lost') then now() else decided_at end,
    updated_by = auth.uid(), updated_at = now()
    where id = pr.id returning * into pr;

  if p_to is distinct from prev then
    insert into public.proposal_events(proposal_id, from_status, to_status, note, actor_id)
      values (pr.id, prev, p_to, p_note, auth.uid());
  end if;

  -- The account's stage follows the proposal FORWARD (0485): sent → proposal submitted, negotiating → negotiation, won →
  -- agreement (signed; launch and live come after), lost → lost with the decision's words as the reason.
  update public.opportunities set
    stage = case
      when p_to = 'sent' and stage in ('lead','engagement','discovery','solution') then 'proposal_sent'
      when p_to = 'negotiating' and stage in ('lead','engagement','discovery','solution','proposal_sent') then 'negotiation'
      when p_to = 'won' and stage in ('lead','engagement','discovery','solution','proposal_sent','negotiation') then 'agreement'
      when p_to = 'lost' then 'lost'
      else stage end,
    lost_at = case when p_to = 'lost' then now() else lost_at end,
    lost_reason = case when p_to = 'lost' then coalesce(nullif(btrim(coalesce(p_note, '')), ''), lost_reason) else lost_reason end,
    updated_at = now()
    where id = p_opportunity;

  return pr;
end $$;
revoke all on function public.advance_proposal(uuid, text, text) from public, anon, authenticated;
grant execute on function public.advance_proposal(uuid, text, text) to authenticated;   -- as before: the crew's proposal desk calls it

-- ── Shared guards (as the caller: another business's rows are not visible, so they can't be pointed at) ───────────────
-- A list of a model's rows: an array of objects, each with an id, at most `n` of them.
create or replace function public.deal_rows_ok(j jsonb, n int) returns boolean language sql immutable set search_path = public as $$
  select jsonb_typeof(j) = 'array' and jsonb_array_length(j) <= n and length(j::text) <= 40000
     and not exists (select 1 from jsonb_array_elements(j) e where jsonb_typeof(e) <> 'object' or coalesce(btrim(e ->> 'id'), '') = '')
$$;
revoke all on function public.deal_rows_ok(jsonb, int) from public, anon, authenticated;
grant execute on function public.deal_rows_ok(jsonb, int) to authenticated;   -- a check constraint's: evaluated as the writer

create or replace function public.deal_same_business() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.tenant_id is distinct from old.tenant_id then
    raise exception 'A deal''s records never change business.' using errcode = 'PT403';
  end if;
  if tg_table_name = 'deal_facts' then
    if not exists (select 1 from public.opportunities o where o.id = new.opportunity_id and o.tenant_id = new.tenant_id) then
      raise exception 'No such opportunity.' using errcode = 'PT404'; end if;
    if new.meeting_note_id is not null and not exists (select 1 from public.meeting_notes n where n.id = new.meeting_note_id and n.tenant_id = new.tenant_id) then
      raise exception 'No such meeting.' using errcode = 'PT404'; end if;
    if new.offering_id is not null and not exists (select 1 from public.offerings o where o.id = new.offering_id and o.tenant_id = new.tenant_id) then
      raise exception 'No such offering.' using errcode = 'PT404'; end if;
  elsif tg_table_name = 'offering_items' then
    if not exists (select 1 from public.offerings o where o.id = new.offering_id and o.tenant_id = new.tenant_id) then
      raise exception 'No such offering.' using errcode = 'PT404'; end if;
    if (new.product_id is not null and not exists (select 1 from public.products p where p.id = new.product_id and p.tenant_id = new.tenant_id))
       or (new.food_item_id is not null and not exists (select 1 from public.food_items f where f.id = new.food_item_id and f.tenant_id = new.tenant_id))
       or (new.deal_id is not null and not exists (select 1 from public.deals d where d.id = new.deal_id and d.tenant_id = new.tenant_id))
       or (new.subscription_key is not null and not exists (select 1 from public.subscription_plans s where s.key = new.subscription_key)) then
      raise exception 'That isn''t in this business''s catalog.' using errcode = 'PT404'; end if;
  elsif tg_table_name = 'deal_models' then
    if not exists (select 1 from public.opportunities o where o.id = new.opportunity_id and o.tenant_id = new.tenant_id) then
      raise exception 'No such opportunity.' using errcode = 'PT404'; end if;
    if not exists (select 1 from public.vision_plans p where p.id = new.plan_id and p.tenant_id = new.tenant_id) then
      raise exception 'No such plan.' using errcode = 'PT404'; end if;
  elsif tg_table_name = 'deal_model_offerings' then
    if not exists (select 1 from public.deal_models m where m.id = new.model_id and m.tenant_id = new.tenant_id) then
      raise exception 'No such model.' using errcode = 'PT404'; end if;
    if not exists (select 1 from public.offerings o where o.id = new.offering_id and o.tenant_id = new.tenant_id) then
      raise exception 'No such offering.' using errcode = 'PT404'; end if;
  end if;
  return new;
end $$;
revoke all on function public.deal_same_business() from public, anon, authenticated;

-- ── 2. What a deal knows ───────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.deal_facts (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  opportunity_id  uuid not null references public.opportunities(id) on delete cascade,
  kind            text not null check (kind in ('contact', 'requirement', 'question', 'decision', 'dependency', 'next_action', 'document', 'offering')),
  title           text not null check (length(btrim(title)) between 1 and 240),
  body            text check (body is null or length(body) <= 4000),
  provenance      text not null default 'assumption' check (provenance in ('confirmed', 'assumption', 'proposed', 'unresolved')),
  topic           text check (topic is null or topic in ('permitting', 'food_handling', 'commissary', 'equipment', 'staffing', 'pos', 'commercial', 'facility', 'menu', 'other')),
  status          text not null default 'open' check (status in ('open', 'done', 'dropped')),
  due_on          date,
  url             text check (url is null or (url ~* '^https?://[^[:space:]]+$' and length(url) <= 600)),
  role            text check (role is null or length(role) <= 120),
  email           text check (email is null or length(email) <= 200),
  phone           text check (phone is null or length(phone) <= 40),
  meeting_note_id uuid references public.meeting_notes(id) on delete set null,
  offering_id     uuid,   -- references public.offerings, below
  sort            int not null default 0,
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (kind <> 'document' or url is not null),
  check (kind <> 'offering' or offering_id is not null)
);
create index if not exists deal_facts_opp on public.deal_facts (opportunity_id, kind, sort);
create index if not exists deal_facts_note on public.deal_facts (meeting_note_id) where meeting_note_id is not null;

-- ── 3. The offering library ────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.offerings (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  name        text not null check (length(btrim(name)) between 1 and 80),
  family      text not null check (family in ('performance_beverage', 'cold_brew_nitro', 'bone_broth', 'bowl', 'grab_and_go', 'subscription', 'event_catering', 'member', 'pre_order')),
  blurb       text check (blurb is null or length(blurb) <= 400),
  status      text not null default 'draft' check (status in ('draft', 'ready', 'retired')),
  sort        int not null default 0,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists offerings_family on public.offerings (tenant_id, family, sort);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'deal_facts_offering_id_fkey') then
    alter table public.deal_facts add constraint deal_facts_offering_id_fkey foreign key (offering_id) references public.offerings(id) on delete cascade;
  end if;
end $$;
create index if not exists deal_facts_offering on public.deal_facts (offering_id) where offering_id is not null;

-- An offering's parts, by reference only: exactly one source, matching its kind. No price, no cost, no recipe here.
create table if not exists public.offering_items (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  offering_id       uuid not null references public.offerings(id) on delete cascade,
  ref_kind          text not null check (ref_kind in ('product', 'food', 'subscription', 'service')),
  product_id        uuid references public.products(id) on delete cascade,
  food_item_id      uuid references public.food_items(id) on delete cascade,
  subscription_key  text references public.subscription_plans(key) on delete cascade,
  deal_id           uuid references public.deals(id) on delete cascade,
  qty               numeric not null default 1 check (qty > 0 and qty <= 100),
  sort              int not null default 0,
  created_at        timestamptz not null default now(),
  check (num_nonnulls(product_id, food_item_id, subscription_key, deal_id) = 1),
  check ((ref_kind = 'product') = (product_id is not null) and (ref_kind = 'food') = (food_item_id is not null)
     and (ref_kind = 'subscription') = (subscription_key is not null) and (ref_kind = 'service') = (deal_id is not null))
);
create index if not exists offering_items_offering on public.offering_items (offering_id, sort);
create index if not exists offering_items_product on public.offering_items (product_id) where product_id is not null;
create index if not exists offering_items_food on public.offering_items (food_item_id) where food_item_id is not null;
create index if not exists offering_items_sub on public.offering_items (subscription_key) where subscription_key is not null;
create index if not exists offering_items_deal on public.offering_items (deal_id) where deal_id is not null;

-- ── 4. Operating models ────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.deal_models (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  opportunity_id  uuid not null references public.opportunities(id) on delete cascade,
  plan_id         uuid not null unique references public.vision_plans(id) on delete cascade,
  label           text not null check (length(btrim(label)) between 1 and 80),
  kind            text not null default 'other' check (kind in ('cafe', 'popup_recurring', 'phased', 'partner_menu', 'catering', 'other')),
  alternative     boolean not null default false,          -- "our proposed alternative"
  public_title    text check (public_title is null or length(btrim(public_title)) between 1 and 80),   -- the only name a link shows
  status          text not null default 'draft' check (status in ('draft', 'approved', 'declined')),
  approved_at     timestamptz,
  approved_by     uuid,                                    -- who approved (stamped by the guard, never claimed)
  summary         text check (summary is null or length(summary) <= 1200),
  hours           jsonb not null default '[]' check (public.deal_rows_ok(hours, 14)),
  staffing        jsonb not null default '[]' check (public.deal_rows_ok(staffing, 30)),
  equipment       jsonb not null default '[]' check (public.deal_rows_ok(equipment, 60)),
  prep            jsonb not null default '[]' check (public.deal_rows_ok(prep, 40)),
  expenses        jsonb not null default '[]' check (public.deal_rows_ok(expenses, 60)),
  terms           jsonb not null default '[]' check (public.deal_rows_ok(terms, 30)),
  assumptions     jsonb not null default '{}' check (jsonb_typeof(assumptions) = 'object' and length(assumptions::text) <= 4000),
  projection      jsonb not null default '{}' check (jsonb_typeof(projection) = 'object' and length(projection::text) <= 4000),
  disclose        text[] not null default '{}' check (disclose <@ array['revenue_week', 'revenue_share_week', 'startup_cents', 'breakeven_weeks', 'breakeven_units_day',
                    'units_week', 'ingredients_week', 'labor_week', 'recurring_week', 'contribution_week', 'margin_pct']),
  show_prices     boolean not null default false,
  design_ref      uuid,   -- a Design Studio design (design_documents.id, 0481 — PR #152); keyed once that lands
  sort            int not null default 0,
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists deal_models_opp on public.deal_models (opportunity_id, sort);

create table if not exists public.deal_model_offerings (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) default '00000000-0000-0000-0000-000000000001',
  model_id     uuid not null references public.deal_models(id) on delete cascade,
  offering_id  uuid not null references public.offerings(id) on delete cascade,
  mix_pct      numeric check (mix_pct is null or (mix_pct >= 0 and mix_pct <= 100)),
  sort         int not null default 0,
  created_at   timestamptz not null default now(),
  unique (model_id, offering_id)
);
create index if not exists deal_model_offerings_offering on public.deal_model_offerings (offering_id);

-- Approving a model is the owner's act (it is what a customer's link may show); who and when are stamped, never claimed.
create or replace function public.deal_model_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    if not coalesce(public.is_owner(), false) then
      raise exception 'Only an owner approves a model for a customer.' using errcode = 'PT403';
    end if;
    if coalesce(btrim(new.public_title), '') = '' then
      raise exception 'Give the model the name the customer will see before approving it.' using errcode = 'PT422';
    end if;
    new.approved_at := now(); new.approved_by := auth.uid();
  elsif new.status <> 'approved' then
    new.approved_at := null; new.approved_by := null;
  else
    new.approved_at := old.approved_at; new.approved_by := old.approved_by;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.deal_model_guard() from public, anon, authenticated;

-- Each table: its business stamped on insert, row-level security on, owners' and admins' only, and the restrictive
-- "tenant isolation" policy (0158's rule: at creation, never left for later). Signed-out people get no grant at all; the
-- reporting role (0047, past RLS) none either — a deal's terms and costs are not reporting data.
drop trigger if exists stamp_tenant_tg on public.deal_facts;
create trigger stamp_tenant_tg before insert on public.deal_facts for each row execute function public.stamp_tenant();
alter table public.deal_facts enable row level security;
drop policy if exists "deal admin all" on public.deal_facts;
create policy "deal admin all" on public.deal_facts for all using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "tenant isolation" on public.deal_facts;
create policy "tenant isolation" on public.deal_facts as restrictive for all
  using (tenant_id = (select public.effective_tenant())) with check (tenant_id = (select public.effective_tenant()));
revoke all on public.deal_facts from public, anon;
grant select, insert, update, delete on public.deal_facts to authenticated;
revoke truncate, trigger, references on public.deal_facts from authenticated;

drop trigger if exists stamp_tenant_tg on public.offerings;
create trigger stamp_tenant_tg before insert on public.offerings for each row execute function public.stamp_tenant();
alter table public.offerings enable row level security;
drop policy if exists "deal admin all" on public.offerings;
create policy "deal admin all" on public.offerings for all using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "tenant isolation" on public.offerings;
create policy "tenant isolation" on public.offerings as restrictive for all
  using (tenant_id = (select public.effective_tenant())) with check (tenant_id = (select public.effective_tenant()));
revoke all on public.offerings from public, anon;
grant select, insert, update, delete on public.offerings to authenticated;
revoke truncate, trigger, references on public.offerings from authenticated;

drop trigger if exists stamp_tenant_tg on public.offering_items;
create trigger stamp_tenant_tg before insert on public.offering_items for each row execute function public.stamp_tenant();
alter table public.offering_items enable row level security;
drop policy if exists "deal admin all" on public.offering_items;
create policy "deal admin all" on public.offering_items for all using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "tenant isolation" on public.offering_items;
create policy "tenant isolation" on public.offering_items as restrictive for all
  using (tenant_id = (select public.effective_tenant())) with check (tenant_id = (select public.effective_tenant()));
revoke all on public.offering_items from public, anon;
grant select, insert, update, delete on public.offering_items to authenticated;
revoke truncate, trigger, references on public.offering_items from authenticated;

drop trigger if exists stamp_tenant_tg on public.deal_models;
create trigger stamp_tenant_tg before insert on public.deal_models for each row execute function public.stamp_tenant();
alter table public.deal_models enable row level security;
drop policy if exists "deal admin all" on public.deal_models;
create policy "deal admin all" on public.deal_models for all using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "tenant isolation" on public.deal_models;
create policy "tenant isolation" on public.deal_models as restrictive for all
  using (tenant_id = (select public.effective_tenant())) with check (tenant_id = (select public.effective_tenant()));
revoke all on public.deal_models from public, anon;
grant select, insert, update, delete on public.deal_models to authenticated;
revoke truncate, trigger, references on public.deal_models from authenticated;

drop trigger if exists stamp_tenant_tg on public.deal_model_offerings;
create trigger stamp_tenant_tg before insert on public.deal_model_offerings for each row execute function public.stamp_tenant();
alter table public.deal_model_offerings enable row level security;
drop policy if exists "deal admin all" on public.deal_model_offerings;
create policy "deal admin all" on public.deal_model_offerings for all using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "tenant isolation" on public.deal_model_offerings;
create policy "tenant isolation" on public.deal_model_offerings as restrictive for all
  using (tenant_id = (select public.effective_tenant())) with check (tenant_id = (select public.effective_tenant()));
revoke all on public.deal_model_offerings from public, anon;
grant select, insert, update, delete on public.deal_model_offerings to authenticated;
revoke truncate, trigger, references on public.deal_model_offerings from authenticated;

do $$ begin if exists (select 1 from pg_roles where rolname = 'bi_readonly') then
  revoke all on public.deal_facts, public.offerings, public.offering_items, public.deal_models, public.deal_model_offerings from bi_readonly;
end if; end $$;
-- the same-business guard runs after stamp_tenant (trigger names fire in order: stamp_… < zz_…)
drop trigger if exists zz_deal_same_business on public.deal_facts;
create trigger zz_deal_same_business before insert or update on public.deal_facts for each row execute function public.deal_same_business();
drop trigger if exists zz_deal_same_business on public.offering_items;
create trigger zz_deal_same_business before insert or update on public.offering_items for each row execute function public.deal_same_business();
drop trigger if exists zz_deal_same_business on public.deal_models;
create trigger zz_deal_same_business before insert or update on public.deal_models for each row execute function public.deal_same_business();
drop trigger if exists zz_deal_same_business on public.deal_model_offerings;
create trigger zz_deal_same_business before insert or update on public.deal_model_offerings for each row execute function public.deal_same_business();
drop trigger if exists deal_model_guard_tg on public.deal_models;
create trigger deal_model_guard_tg before insert or update on public.deal_models for each row execute function public.deal_model_guard();

-- ── 5. The proposal on the link ────────────────────────────────────────────────────────────────────────────────────────
-- What a link may say of one approved model (lib/dealProposal publicProposal says the same, and leaksIn checks it).
create or replace function public.deal_model_public(m public.deal_models) returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'model_id', m.id, 'label', coalesce(nullif(btrim(m.public_title), ''), 'Option'), 'kind', m.kind, 'alternative', m.alternative, 'summary', m.summary,
    'hours', coalesce((select jsonb_agg(jsonb_build_object('id', h ->> 'id', 'days', h ->> 'days', 'opens', h ->> 'opens', 'closes', h ->> 'closes') order by n)
        from jsonb_array_elements(m.hours) with ordinality x(h, n)), '[]'::jsonb),
    'menu', coalesce((select jsonb_agg(jsonb_build_object('offering_id', o.id, 'name', o.name, 'family', o.family, 'blurb', o.blurb,
        'items', coalesce((select jsonb_agg(case when m.show_prices then jsonb_build_object('name', it.name, 'price_cents', it.price) else jsonb_build_object('name', it.name) end order by it.sort, it.created_at)
            from (select i.sort, i.created_at, coalesce(p.name, f.name, sp.label, d.title) as name,
                         case i.ref_kind when 'product' then round(p.price_cents * i.qty)::int
                                         when 'food' then round(f.target_price_cents * i.qty)::int
                                         when 'subscription' then round(sp.price_cents * i.qty)::int
                                         else case when d.model in ('monthly', 'flat') then round(d.monthly_cents * i.qty)::int end end as price
                    from public.offering_items i
                    left join public.products p on p.id = i.product_id and p.tenant_id = m.tenant_id
                    left join public.food_items f on f.id = i.food_item_id and f.tenant_id = m.tenant_id
                    left join public.subscription_plans sp on sp.key = i.subscription_key
                    left join public.deals d on d.id = i.deal_id and d.tenant_id = m.tenant_id
                   where i.offering_id = o.id) it where it.name is not null), '[]'::jsonb)) order by mo.sort, o.name)
        from public.deal_model_offerings mo join public.offerings o on o.id = mo.offering_id and o.tenant_id = m.tenant_id and o.status <> 'retired'
       where mo.model_id = m.id), '[]'::jsonb),
    'terms', coalesce((select jsonb_agg(jsonb_build_object('id', e ->> 'id', 'label', e ->> 'label', 'words', e ->> 'words') order by n)
        from jsonb_array_elements(m.terms) with ordinality x(e, n) where e -> 'disclose' = 'true'::jsonb), '[]'::jsonb),
    'staffing', coalesce((select jsonb_agg(jsonb_build_object('id', e ->> 'id', 'role', e ->> 'role', 'count', e -> 'count', 'hours_per_week', e -> 'hours_per_week', 'rate_cents', e -> 'rate_cents') order by n)
        from jsonb_array_elements(m.staffing) with ordinality x(e, n) where e -> 'disclose' = 'true'::jsonb), '[]'::jsonb),
    'equipment', coalesce((select jsonb_agg(jsonb_build_object('id', e ->> 'id', 'label', e ->> 'label', 'qty', e -> 'qty', 'how', e ->> 'how', 'cents', e -> 'cents') order by n)
        from jsonb_array_elements(m.equipment) with ordinality x(e, n) where e -> 'disclose' = 'true'::jsonb), '[]'::jsonb),
    'prep', coalesce((select jsonb_agg(jsonb_build_object('id', e ->> 'id', 'label', e ->> 'label', 'where', e ->> 'where') order by n)
        from jsonb_array_elements(m.prep) with ordinality x(e, n) where e -> 'disclose' = 'true'::jsonb), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('id', e ->> 'id', 'label', e ->> 'label', 'per', e ->> 'per', 'cents', e -> 'cents') order by n)
        from jsonb_array_elements(m.expenses) with ordinality x(e, n) where e -> 'disclose' = 'true'::jsonb), '[]'::jsonb),
    'projection', coalesce((select jsonb_object_agg(k, m.projection -> k) from unnest(m.disclose) k where m.projection ? k), '{}'::jsonb))
$$;
revoke all on function public.deal_model_public(public.deal_models) from public, anon, authenticated;

-- A published list's rows that are still disclosable now (by id) — the live gate only takes away.
create or replace function public.deal_rows_kept(pub jsonb, cur jsonb) returns jsonb language sql immutable set search_path = public as $$
  select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from jsonb_array_elements(case when jsonb_typeof(pub) = 'array' then pub else '[]'::jsonb end) with ordinality x(e, n)
   where exists (select 1 from jsonb_array_elements(case when jsonb_typeof(cur) = 'array' then cur else '[]'::jsonb end) c
                  where c ->> 'id' = e ->> 'id' and c -> 'disclose' = 'true'::jsonb)
$$;
revoke all on function public.deal_rows_kept(jsonb, jsonb) from public, anon, authenticated;

-- A published proposal behind its model as it stands now: offerings still on it, rows still disclosable, figures still
-- disclosed, prices only while shown. Nothing is added that the published revision didn't hold.
create or replace function public.deal_proposal_gate(pub jsonb, m public.deal_models) returns jsonb language sql stable set search_path = public as $$
  select pub || jsonb_build_object(
    'menu', coalesce((select jsonb_agg(case when m.show_prices then o
                                        else o || jsonb_build_object('items', coalesce((select jsonb_agg(i - 'price_cents' order by k) from jsonb_array_elements(coalesce(o -> 'items', '[]'::jsonb)) with ordinality y(i, k)), '[]'::jsonb)) end order by n)
        from jsonb_array_elements(coalesce(pub -> 'menu', '[]'::jsonb)) with ordinality x(o, n)
       where exists (select 1 from public.deal_model_offerings mo join public.offerings oo on oo.id = mo.offering_id and oo.status <> 'retired'
                      where mo.model_id = m.id and oo.id::text = o ->> 'offering_id')), '[]'::jsonb),
    'terms', public.deal_rows_kept(pub -> 'terms', m.terms),
    'staffing', public.deal_rows_kept(pub -> 'staffing', m.staffing),
    'equipment', public.deal_rows_kept(pub -> 'equipment', m.equipment),
    'prep', public.deal_rows_kept(pub -> 'prep', m.prep),
    'expenses', public.deal_rows_kept(pub -> 'expenses', m.expenses),
    'projection', coalesce((select jsonb_object_agg(k, v) from jsonb_each(case when jsonb_typeof(pub -> 'projection') = 'object' then pub -> 'projection' else '{}'::jsonb end) e(k, v)
                             where k = any(m.disclose)), '{}'::jsonb))
$$;
revoke all on function public.deal_proposal_gate(jsonb, public.deal_models) from public, anon, authenticated;

-- the review's text scan: ids and fixed words in a proposal carry no one's words (lib/sharePreview NOT_TEXT, the same)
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
       'category', 'key', 'demandFrom', 'bearing', 'likelihood', 'impact', 'topic', 'version', 'sort', 'show_asks', 'model_id', 'offering_id', 'family',
       'per', 'how', 'deal', 'src']))
$$;

-- what a link sends: 0478's answer, each plan whose model is approved with its proposal
do $$ begin
  if to_regprocedure('public.vision_share_payload_0478(public.vision_shares)') is null then
    alter function public.vision_share_payload(public.vision_shares) rename to vision_share_payload_0478; end if;
end $$;
revoke all on function public.vision_share_payload_0478(public.vision_shares) from public, anon, authenticated;
create or replace function public.vision_share_payload(s public.vision_shares)
returns jsonb language sql stable set search_path = public as $$
  with p as (select public.vision_share_payload_0478(s) j)
  -- BACKWARD COMPATIBLE: with no approved model on the link's plans, the answer is 0478's exactly (same fingerprint).
  select case when not exists (select 1 from public.deal_models m where m.tenant_id = s.tenant_id and m.status = 'approved' and m.plan_id = any(s.plan_ids)) then p.j
    else p.j || jsonb_build_object('plans', coalesce((
    -- the plan's own (internal) name never travels with a proposal: the model's public title stands in for it
    select jsonb_agg(case when dm.pub is null then e else e || jsonb_build_object('name', dm.pub ->> 'label', 'proposal', dm.pub) end order by n)
      from jsonb_array_elements(coalesce(p.j -> 'plans', '[]'::jsonb)) with ordinality as x(e, n)
      left join lateral (select public.deal_model_public(m) pub, m.public_title title from public.deal_models m
                          where m.tenant_id = s.tenant_id and m.status = 'approved' and m.plan_id = (e ->> 'id')::uuid limit 1) dm on true), '[]'::jsonb)) end
  from p
$$;
revoke all on function public.vision_share_payload(public.vision_shares) from public, anon, authenticated;

-- what a published link sends now: 0478's, and a proposal only while its model is still approved on that plan
do $$ begin
  if to_regprocedure('public.vision_share_live_0478(public.vision_shares)') is null then
    alter function public.vision_share_live(public.vision_shares) rename to vision_share_live_0478; end if;
end $$;
revoke all on function public.vision_share_live_0478(public.vision_shares) from public, anon, authenticated;
create or replace function public.vision_share_live(s public.vision_shares)
returns jsonb language sql stable set search_path = public as $$
  with p as (select public.vision_share_live_0478(s) j)
  select case when not exists (select 1 from jsonb_array_elements(coalesce(p.j -> 'plans', '[]'::jsonb)) e where e ? 'proposal') then p.j
    else p.j || jsonb_build_object('plans', coalesce((
    select jsonb_agg(case when not (e ? 'proposal') then e
                          when cur.m is null then e - 'proposal'
                          else e || jsonb_build_object('proposal', public.deal_proposal_gate(e -> 'proposal', cur.m)) end order by n)
      from jsonb_array_elements(coalesce(p.j -> 'plans', '[]'::jsonb)) with ordinality as x(e, n)
      left join lateral (select m from public.deal_models m
                          where m.tenant_id = s.tenant_id and m.status = 'approved' and m.plan_id = (e ->> 'id')::uuid
                            and m.id::text = e -> 'proposal' ->> 'model_id') cur on true), '[]'::jsonb)) end
  from p
$$;
revoke all on function public.vision_share_live(public.vision_shares) from public, anon, authenticated;

-- ── 6. A task added by hand hangs from the opportunity (the house's task engine, a fifth parent) ─────────────────────
alter table public.event_tasks add column if not exists opportunity_id uuid references public.opportunities(id) on delete cascade;
create index if not exists event_tasks_opportunity on public.event_tasks (opportunity_id) where opportunity_id is not null;
alter table public.event_tasks drop constraint if exists event_tasks_one_owner;
alter table public.event_tasks add constraint event_tasks_one_owner
  check (((event_id is not null)::int + (stop_id is not null)::int + (meeting_note_id is not null)::int + (goal_id is not null)::int
          + (opportunity_id is not null)::int) = 1);
create or replace function public.event_task_deal_business() returns trigger language plpgsql set search_path = public as $$
begin
  if new.opportunity_id is not null and not exists (select 1 from public.opportunities o where o.id = new.opportunity_id and o.tenant_id = new.tenant_id) then
    raise exception 'No such opportunity.' using errcode = 'PT404';
  end if;
  return new;
end $$;
revoke all on function public.event_task_deal_business() from public, anon, authenticated;
drop trigger if exists zz_event_task_deal_business on public.event_tasks;
create trigger zz_event_task_deal_business before insert or update of opportunity_id, tenant_id on public.event_tasks
  for each row execute function public.event_task_deal_business();

-- ── 7. Publishing a proposal is an owner's act ────────────────────────────────────────────────────────────────────────
-- vision_share_publish stays an owner's or an admin's (0472); a revision that carries an approved model's proposal — newly,
-- or a different one — is stored only for an owner. auth.uid() is the caller's inside the publish function too.
create or replace function public.vision_share_proposal_owner() returns trigger language plpgsql set search_path = public as $$
declare had jsonb; has jsonb;
begin
  has := (select coalesce(jsonb_agg(e -> 'proposal' order by e ->> 'id'), '[]'::jsonb) from jsonb_array_elements(coalesce(new.published -> 'plans', '[]'::jsonb)) e where e ? 'proposal');
  had := case when tg_op = 'UPDATE' then (select coalesce(jsonb_agg(e -> 'proposal' order by e ->> 'id'), '[]'::jsonb) from jsonb_array_elements(coalesce(old.published -> 'plans', '[]'::jsonb)) e where e ? 'proposal') else '[]'::jsonb end;
  if has <> '[]'::jsonb and has is distinct from had and not coalesce(public.is_owner(), false) then
    raise exception 'Only an owner publishes a proposal to a customer.' using errcode = 'PT403';
  end if;
  return new;
end $$;
revoke all on function public.vision_share_proposal_owner() from public, anon, authenticated;
drop trigger if exists vision_share_proposal_owner_tg on public.vision_shares;
create trigger vision_share_proposal_owner_tg before insert or update of published on public.vision_shares
  for each row execute function public.vision_share_proposal_owner();

select public.record_migration('0485_a_deal_is_worked_in_one_place',
  'opportunities.stage widened (lead, engagement, discovery, solution, proposal_sent, negotiation, agreement, launch, live, expand, lost); warm/sampled/pilot mapped on every write; advance_proposal restated; deal_facts, offerings, offering_items, deal_models, deal_model_offerings (tenant-scoped, is_admin); vision_share_payload/live wrapped (_0478) to carry an approved model''s public proposal.');
reset lock_timeout;

-- verify:
--   select count(*) from public.opportunities where stage in ('warm','sampled','pilot');                         -- 0
--   select count(*) from pg_policies where policyname = 'tenant isolation' and tablename in ('deal_facts','offerings','offering_items','deal_models','deal_model_offerings');  -- 5
--   select count(*) from information_schema.columns where table_name = 'offering_items' and column_name ~ 'price|cost';  -- 0
--   select prosrc like '%proposal_sent%' from pg_proc where proname = 'advance_proposal';                         -- t
--   select to_regprocedure('public.vision_share_payload_0478(public.vision_shares)') is not null;                 -- t
