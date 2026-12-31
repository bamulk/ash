-- Ashley Stone Homes — schema. Run in the Supabase SQL editor (or via MCP apply_migration).

create extension if not exists "pgcrypto";

-- ============ profiles (team members) ============
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null,
  phone text,
  role text not null default 'member' check (role in ('admin','member')),
  created_at timestamptz not null default now()
);

-- Auto-create a profile row on signup.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name',''));
  return new;
end; $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ============ contacts ============
create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  first_name text not null default '',
  last_name text not null default '',
  display_name text not null,
  emails text[] not null default '{}',
  phones text[] not null default '{}',
  street text,
  city text,
  state text,
  zip text,
  role text check (role in ('buyer','seller','both')),
  source text,
  birthday date,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists contacts_display_name_idx on public.contacts (lower(display_name));
create index if not exists contacts_city_idx on public.contacts (lower(city));
create index if not exists contacts_role_idx on public.contacts (role);

-- ============ tags + contact_tags ============
create table if not exists public.tags (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  color text not null default 'slate',
  created_at timestamptz not null default now()
);

create table if not exists public.contact_tags (
  contact_id uuid not null references public.contacts(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  primary key (contact_id, tag_id)
);

create index if not exists contact_tags_tag_idx on public.contact_tags (tag_id);

-- ============ transactions (closed deals) ============
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references public.contacts(id) on delete set null,
  client_name text not null,
  address text,
  closed_date date,
  source_of_business text,
  deal_type text check (deal_type in ('buyer','seller')),
  sold_price numeric(14,2),
  commission_pct numeric(6,3),
  gci numeric(14,2),
  broker_share numeric(14,2),
  admin_fee numeric(14,2),
  agent_share numeric(14,2),
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists transactions_contact_idx on public.transactions (contact_id);
create index if not exists transactions_closed_date_idx on public.transactions (closed_date);

-- ============ segments (saved contact filters) ============
create table if not exists public.segments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  criteria jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- ============ campaigns ============
create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'postcard' check (kind in ('postcard','card','mailer','other')),
  segment_id uuid references public.segments(id) on delete set null,
  scheduled_date date,
  status text not null default 'planned' check (status in ('planned','in_progress','done')),
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists campaigns_status_idx on public.campaigns (status);

-- ============ campaign_contacts (touch log) ============
create table if not exists public.campaign_contacts (
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  touched_at timestamptz,
  status text not null default 'included' check (status in ('included','sent','skipped')),
  primary key (campaign_id, contact_id)
);

create index if not exists campaign_contacts_contact_idx on public.campaign_contacts (contact_id);

-- ============ reminders ============
create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  due_date date not null,
  kind text not null default 'task' check (kind in ('follow_up','anniversary','birthday','task')),
  contact_id uuid references public.contacts(id) on delete cascade,
  transaction_id uuid references public.transactions(id) on delete set null,
  recurrence text not null default 'none' check (recurrence in ('none','annual')),
  is_done boolean not null default false,
  completed_at timestamptz,
  completed_by uuid references public.profiles(id) on delete set null,
  assigned_to uuid references public.profiles(id) on delete set null,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists reminders_due_idx on public.reminders (due_date) where is_done = false;
create index if not exists reminders_contact_idx on public.reminders (contact_id);

-- ============ home_valuations (RentCast AVM snapshots) ============
create table if not exists public.home_valuations (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  address text not null,
  estimate numeric(14,2),
  range_low numeric(14,2),
  range_high numeric(14,2),
  source text not null default 'rentcast',
  raw jsonb,
  queried_at timestamptz not null default now(),
  queried_by uuid references public.profiles(id) on delete set null
);

create index if not exists home_valuations_contact_idx
  on public.home_valuations (contact_id, queried_at desc);

-- ============ updated_at trigger for contacts ============
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end; $$;

drop trigger if exists contacts_touch_updated_at on public.contacts;
create trigger contacts_touch_updated_at
  before update on public.contacts
  for each row execute procedure public.touch_updated_at();

-- ============ RLS ============
alter table public.profiles enable row level security;
alter table public.contacts enable row level security;
alter table public.tags enable row level security;
alter table public.contact_tags enable row level security;
alter table public.transactions enable row level security;
alter table public.segments enable row level security;
alter table public.campaigns enable row level security;
alter table public.campaign_contacts enable row level security;
alter table public.reminders enable row level security;
alter table public.home_valuations enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- profiles
drop policy if exists "profiles_select_all_authed" on public.profiles;
create policy "profiles_select_all_authed" on public.profiles
  for select using (auth.role() = 'authenticated');
drop policy if exists "profiles_update_self_or_admin" on public.profiles;
create policy "profiles_update_self_or_admin" on public.profiles
  for update using (id = auth.uid() or public.is_admin());
drop policy if exists "profiles_admin_insert" on public.profiles;
create policy "profiles_admin_insert" on public.profiles
  for insert with check (public.is_admin());
drop policy if exists "profiles_admin_delete" on public.profiles;
create policy "profiles_admin_delete" on public.profiles
  for delete using (public.is_admin());

-- Nobody changes a profile (their role included) with their own sign-in.
-- The Team page does it on the server with the service role, after checking for an admin.
revoke update on table public.profiles from public, anon, authenticated;
grant update on table public.profiles to service_role;

-- All business tables: any authenticated user can CRUD (small trusted team).
do $$
declare t text;
begin
  foreach t in array array[
    'contacts','tags','contact_tags','transactions',
    'segments','campaigns','campaign_contacts','reminders','home_valuations',
    'home_value_requests','scheduled_emails'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_authed_all', t);
    execute format(
      'create policy %I on public.%I for all using (auth.role() = ''authenticated'') with check (auth.role() = ''authenticated'')',
      t || '_authed_all', t
    );
  end loop;
end $$;

-- ============ Lead capture + automated touches ============
-- (Applied as a migration against the live DB; mirrored here so a
-- future `schema.sql`-fresh setup keeps parity.)
create table if not exists public.home_value_requests (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references public.contacts(id) on delete set null,
  address text not null,
  city text,
  state text,
  zip text,
  message text,
  source text not null default 'public_form',
  avm_estimate numeric(14,2),
  avm_low numeric(14,2),
  avm_high numeric(14,2),
  avm_raw jsonb,
  avm_fetched_at timestamptz,
  avm_error text,
  acknowledged_at timestamptz,
  requested_at timestamptz not null default now()
);
create index if not exists home_value_requests_contact_idx on public.home_value_requests (contact_id);
create index if not exists home_value_requests_requested_at_idx on public.home_value_requests (requested_at desc);
alter table public.home_value_requests enable row level security;

create table if not exists public.scheduled_emails (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  kind text not null,
  send_at timestamptz not null,
  sent_at timestamptz,
  cancelled_at timestamptz,
  resend_message_id text,
  error text,
  metadata jsonb not null default '{}',
  dedupe_key text,
  created_at timestamptz not null default now()
);
create unique index if not exists scheduled_emails_dedupe_idx
  on public.scheduled_emails (dedupe_key) where dedupe_key is not null;
create index if not exists scheduled_emails_due_idx
  on public.scheduled_emails (send_at) where sent_at is null and cancelled_at is null;
alter table public.scheduled_emails enable row level security;

alter table public.contacts
  add column if not exists auto_touches_opt_out boolean not null default false;

insert into public.tags (name, color) values ('lead', 'amber')
on conflict (name) do nothing;

-- ============ Pipeline: active listings + buyer engagements ============
create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references public.contacts(id) on delete set null,
  address text not null,
  city text,
  state text,
  zip text,
  mls_number text,
  status text not null default 'coming_soon'
    check (status in ('coming_soon','active','under_contract','pending','sold','withdrawn','expired')),
  list_date date,
  list_price numeric(14,2),
  current_price numeric(14,2),
  original_price numeric(14,2),
  contract_date date,
  est_close_date date,
  sold_date date,
  sold_price numeric(14,2),
  bedrooms numeric(4,1),
  bathrooms numeric(4,1),
  sqft integer,
  lot_size text,
  notes text,
  next_action text,
  next_action_date date,
  transaction_id uuid references public.transactions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists listings_status_idx on public.listings (status);
create index if not exists listings_contact_idx on public.listings (contact_id);
create index if not exists listings_next_action_idx on public.listings (next_action_date);
alter table public.listings enable row level security;
drop trigger if exists listings_touch_updated_at on public.listings;
create trigger listings_touch_updated_at
  before update on public.listings
  for each row execute procedure public.touch_updated_at();

create table if not exists public.buyer_engagements (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  status text not null default 'prospecting'
    check (status in ('prospecting','touring','writing_offers','under_contract','pending','closed','paused')),
  budget_min numeric(14,2),
  budget_max numeric(14,2),
  preapproval_lender text,
  preapproval_amount numeric(14,2),
  preapproval_expires date,
  target_neighborhoods text,
  must_haves text,
  property_type text,
  min_beds numeric(4,1),
  min_baths numeric(4,1),
  notes text,
  next_action text,
  next_action_date date,
  under_contract_address text,
  under_contract_price numeric(14,2),
  est_close_date date,
  transaction_id uuid references public.transactions(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists buyer_engagements_status_idx on public.buyer_engagements (status);
create index if not exists buyer_engagements_contact_idx on public.buyer_engagements (contact_id);
create index if not exists buyer_engagements_next_action_idx on public.buyer_engagements (next_action_date);
alter table public.buyer_engagements enable row level security;
drop trigger if exists buyer_engagements_touch_updated_at on public.buyer_engagements;
create trigger buyer_engagements_touch_updated_at
  before update on public.buyer_engagements
  for each row execute procedure public.touch_updated_at();

create table if not exists public.buyer_showings (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.buyer_engagements(id) on delete cascade,
  address text not null,
  shown_on date not null default (now()::date),
  rating integer check (rating between 1 and 5),
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists buyer_showings_engagement_idx on public.buyer_showings (engagement_id);
alter table public.buyer_showings enable row level security;

do $$
declare t text;
begin
  foreach t in array array['listings','buyer_engagements','buyer_showings'] loop
    execute format('drop policy if exists %I on public.%I', t || '_authed_all', t);
    execute format(
      'create policy %I on public.%I for all using (auth.role() = ''authenticated'') with check (auth.role() = ''authenticated'')',
      t || '_authed_all', t
    );
  end loop;
end $$;
