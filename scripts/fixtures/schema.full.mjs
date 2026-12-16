// THE WHOLE SCHEMA, IN MEMORY (2026-10-06, the account-erasure round).
//
//   import { fullSchema } from "./fixtures/schema.full.mjs";
//   const db = await fullSchema();      // every migration in supabase/migrations, applied in order
//
// The other database tests stand up the few tables they need by hand, and agree with whatever their
// author believed about the rest. Some questions cannot be asked that way — "what still points at
// this account?" is a question about every foreign key in the schema — so this applies all of them
// (350 as written, 2026-10-06) to PGlite, with Supabase's own schemas stood in for: auth (users,
// identities, uid() from a session setting), storage (buckets, objects, the path helpers), cron, net,
// vault, supabase_functions, the realtime publication and Realtime Authorization's messages table (topic() from a
// session setting). pg_trgm is PGlite's own; pg_cron is not
// available and nothing here needs it to run.
//
// A migration that will not load fails the load with its file name: that is a migration that would
// also need care in production, or a stand-in this file should grow.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "supabase", "migrations");

export const SUPABASE_STANDINS = `
  create role anon; create role authenticated; create role service_role;
  -- Supabase's own default privileges (role postgres, schema public, 2026-10-14): every table, view, sequence and
  -- function made here is granted to anon, authenticated and service_role BY NAME — not through PUBLIC. So a revoke
  -- from public alone leaves all three able to call a function, and a table's guard is its RLS, never a missing grant.
  -- Without these the schema here was stricter than production's, and a door left open there was shut here.
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  create schema auth; create schema storage; create schema extensions; create schema cron;
  create schema net; create schema vault; create schema supabase_functions;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, phone text,
    raw_user_meta_data jsonb default '{}'::jsonb, raw_app_meta_data jsonb default '{}'::jsonb,
    created_at timestamptz default now(), last_sign_in_at timestamptz, email_confirmed_at timestamptz,
    confirmation_sent_at timestamptz,      -- set when GoTrue sends a confirmation (an account made unproven — R18, 0423)
    encrypted_password text default '');   -- '' for an account with no password (a code or a provider), as GoTrue keeps it
  -- provider and provider_id as Supabase keeps them (Apple's sub is an Apple identity's provider_id): 0403 asks by them.
  create table auth.identities (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade,
    provider text, provider_id text, identity_data jsonb default '{}'::jsonb);
  -- An account's sign-ins as GoTrue keeps them: a session, and the refresh tokens that renew it (gone with it — and a
  -- token from before sessions were kept carries only its user, as text). 0423 ends them where it takes a password.
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
    created_at timestamptz default now());
  create table auth.refresh_tokens (id bigserial primary key, token text, user_id varchar(255), revoked boolean default false,
    session_id uuid references auth.sessions(id) on delete cascade, created_at timestamptz default now());
  -- An account's second steps as GoTrue keeps them (0433 asks for a verified one): an authenticator app's, set up
  -- ('unverified') and then proven with its first code ('verified'). GoTrue's own columns are enums; text reads the same.
  create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
    friendly_name text, factor_type text not null default 'totp', status text not null default 'unverified',
    created_at timestamptz default now(), updated_at timestamptz default now());
  -- pgcrypto in extensions, as Supabase keeps it (0423's set_password_by_hand: a bcrypt hash GoTrue reads).
  create extension if not exists pgcrypto schema extensions;
  create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
  create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create or replace function auth.email() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.email', true), '') $$;
  create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint,
    allowed_mime_types text[], owner uuid, created_at timestamptz default now(), updated_at timestamptz default now());
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text,
    owner uuid, owner_id text, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now(), path_tokens text[]);
  create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  create or replace function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)] $$;
  create or replace function storage.extension(name text) returns text language sql immutable as $$ select split_part(name, '.', 2) $$;
  create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text, active boolean default true);
  -- pg_cron's run log, the columns 0419's cron_watch reads (and prunes): one row per run of a job.
  create table cron.job_run_details (runid bigserial primary key, jobid bigint, job_pid int, database text, username text, command text, status text, return_message text, start_time timestamptz, end_time timestamptz);
  create or replace function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (job_name, schedule, command) returning jobid $$;
  create or replace function cron.unschedule(job_name text) returns boolean language sql as $$ delete from cron.job where jobname = job_name returning true $$;
  create or replace function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb, timeout_milliseconds int default 5000) returns bigint language sql as $$ select 1::bigint $$;
  -- pg_net's answers to the requests the database makes (kept six hours there): 0423's cron_watch reads them.
  create table net._http_response (id bigint, status_code int, content_type text, headers jsonb, content text, timed_out boolean, error_msg text, created timestamptz default now());
  create or replace function net.http_get(url text, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb, timeout_milliseconds int default 5000) returns bigint language sql as $$ select 1::bigint $$;
  create table vault.secrets (id uuid primary key default gen_random_uuid(), name text, secret text);
  create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
  create or replace function supabase_functions.http_request() returns trigger language plpgsql as $$ begin return new; end $$;
  create publication supabase_realtime;
  -- Realtime Authorization's table (0428): joining a private channel is a select on realtime.messages, and sending in it
  -- an insert, each as the caller with the channel's name in realtime.topic() — Realtime runs both and rolls them back.
  create schema realtime;
  create table realtime.messages (topic text not null, extension text not null, payload jsonb, event text, private boolean default false,
    updated_at timestamp not null default now(), inserted_at timestamp not null default now(), id uuid not null default gen_random_uuid(),
    primary key (id, inserted_at));
  alter table realtime.messages enable row level security;
  create or replace function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '')::text $$;
  grant usage on schema realtime to anon, authenticated;
  grant select, insert on realtime.messages to anon, authenticated;
`;

export function migrationFiles() {
  return readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
}

/** A PGlite with every migration applied — or, with `before: "0353"`, every one before that number
 * (the schema as production had it, for a test that shows what a migration changed). `skip` leaves out
 * files by name prefix (e.g. ["0474"] — a migration supabase/held.json holds, so the replay is production's
 * shape rather than the directory's). Throws with the file that would not load. */
export async function fullSchema({ before, skip = [] } = {}) {
  const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
  await db.exec(SUPABASE_STANDINS);
  for (const f of migrationFiles().filter((f) => (!before || f < before) && !skip.some((p) => f.startsWith(p)))) {
    const sql = readFileSync(join(DIR, f), "utf8").replace(/create extension if not exists pg_cron[^;]*;/gi, "");
    try { await db.exec(sql); }
    catch (e) { throw new Error(`fullSchema: ${f} would not load — ${String(e.message || e).split("\n")[0]}`); }
  }
  return db;
}
