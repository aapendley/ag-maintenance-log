-- Agriculture Maintenance Log — Supabase schema
-- Run in Supabase Dashboard > SQL Editor. Pilot model: one operation per deployment;
-- ranch/operation name is stored on equipment/logs so multiple ranches can share one pilot.
create extension if not exists pgcrypto;

create table if not exists workers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  pin_hash text not null,               -- store a hash (e.g. bcrypt/sha256+salt), never the raw PIN
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists equipment (
  id uuid primary key default gen_random_uuid(),
  name text not null,                   -- specific unit, e.g. "Tractor 3", "Bomba 2" (never just "tractor")
  type text not null default '',        -- tractor, harvester, pump, irrigation/pivot, truck, atv/utv, implement, sprayer, loader, generator, well, trailer
  ranch text not null default '',
  serial_number text not null default '', -- serial / unit ID, when known
  current_engine_hours numeric,
  next_maintenance_date date,
  next_maintenance_engine_hours numeric,
  created_at timestamptz not null default now(),
  unique (name, ranch)
);
-- Migration for databases created before serial support (safe to re-run):
alter table equipment add column if not exists serial_number text not null default '';
create index if not exists equipment_serial_idx on equipment (serial_number)
  where serial_number <> '';

create table if not exists logs (
  id uuid primary key default gen_random_uuid(),
  equipment_id uuid references equipment(id) on delete set null,
  equipment_name text not null default '',
  equipment_type text not null default '',
  ranch text not null default '',
  logged_by text not null,              -- worker name (from name+PIN login)
  original_text text not null,          -- worker's Spanish note, verbatim
  problem_es text not null default '', problem_en text not null default '',
  summary_es text not null default '', summary_en text not null default '',
  location text not null default '',
  urgency text not null default 'normal' check (urgency in ('low','normal','high','unsafe')),
  action_es text not null default '', action_en text not null default '',
  parts text not null default '',
  can_run boolean,
  status text not null default 'open' check (status in ('open','needs_parts','done')),
  follow_up_required boolean not null default false,
  follow_up_date date, follow_up_note text not null default '',
  is_standard_maintenance boolean not null default false,
  next_maintenance_date date, next_maintenance_engine_hours numeric,
  engine_hours numeric, labor_hours numeric,
  created_at timestamptz not null default now()
);
create index if not exists logs_equipment_idx on logs (equipment_name, created_at desc);
create index if not exists logs_status_idx on logs (status, urgency, created_at desc);
create index if not exists logs_followup_idx on logs (follow_up_required, follow_up_date);

-- Lock the tables down: no anon/public access. The app's server routes use the
-- service-role key (SUPABASE_SERVICE_ROLE_KEY, server-only) after PIN checks.
alter table workers enable row level security;
alter table equipment enable row level security;
alter table logs enable row level security;
-- Intentionally no policies => anon/authenticated roles get nothing; service role bypasses RLS.

create table if not exists app_settings (
  key text primary key,                 -- e.g. manager_pin_hash (scrypt hash, never raw PIN)
  value text not null,
  updated_at timestamptz not null default now()
);
create table if not exists login_attempts (
  key text primary key,                 -- "manager" or "worker:<lowercase name>"
  failures int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table app_settings enable row level security;
alter table login_attempts enable row level security;
-- No policies on purpose: only the server (service role) can read/write these.

-- The server role needs table privileges too (RLS alone is not a grant).
-- Public/anon still get nothing: no policies, no grants to them.
grant all on table workers, equipment, logs, app_settings, login_attempts to service_role;
