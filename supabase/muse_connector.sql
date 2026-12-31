-- Muse connector (docs/MUSE.md): the keys Muse uses, a count of its calls,
-- and every change it saved (with what was there before, for Undo on the
-- Muse page). Run once in the Supabase SQL editor, BEFORE pushing the code.
-- Safe to run again: tables and indexes "if not exists", functions replaced.
--
-- Only the service role reaches the keys and calls; the app reads them through
-- the server. Admins may read connector_changes with their own session (the
-- Home page's "Muse saved 3 changes this week" card). Every function runs as
-- its caller (SECURITY INVOKER) and only the service role may run them.
-- Muse can never delete anything: the only deletes here are Undo's, which an
-- admin presses in the app. Muse can add and change clients, add homes to the
-- pipeline and change them, but never mark a home sold or change a sold one.

begin;

set local lock_timeout = '5s';

-- ============ connector_keys ============
create table if not exists public.connector_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  last4 text not null check (last4 ~ '^[A-Za-z0-9_-]{4}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  ended_at timestamptz,
  ended_reason text check (ended_reason in ('replaced','disconnected')),
  constraint connector_keys_ended_both check ((ended_at is null) = (ended_reason is null))
);

-- One key in use per person.
create unique index if not exists connector_keys_one_live_idx
  on public.connector_keys (user_id) where ended_at is null;

alter table public.connector_keys enable row level security;

-- ============ connector_calls ============
create table if not exists public.connector_calls (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  key_id uuid not null references public.connector_keys(id) on delete cascade,
  user_id uuid,
  tool text not null check (tool ~ '^[a-z_]{2,40}$'),
  outcome text not null default 'started' check (outcome ~ '^[a-z_]{2,40}$'),
  finished_at timestamptz
);

create index if not exists connector_calls_key_at_idx
  on public.connector_calls (key_id, at desc);

alter table public.connector_calls enable row level security;

-- ============ connector_changes ============
-- record_id has NO foreign key on purpose. merge_contacts moves or cascades
-- every table that references contacts; a key here would make a merge move
-- (or delete) Muse's history with it. A merged or deleted client simply means
-- "nothing left to undo" (connector_undo answers 'gone').
create table if not exists public.connector_changes (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  user_id uuid references public.profiles(id) on delete set null,
  kind text not null check (kind in ('add_client','update_client','add_home','update_home')),
  record_id uuid not null,
  title text not null,
  before jsonb,
  after jsonb not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  undone_at timestamptz,
  undone_by uuid references public.profiles(id) on delete set null
);

-- A table made before update_home has the old list of kinds: replace it.
alter table public.connector_changes drop constraint if exists connector_changes_kind_check;
alter table public.connector_changes add constraint connector_changes_kind_check
  check (kind in ('add_client','update_client','add_home','update_home'));

create index if not exists connector_changes_at_idx
  on public.connector_changes (at desc);
create index if not exists connector_changes_user_hash_idx
  on public.connector_changes (user_id, request_hash, at desc);

alter table public.connector_changes enable row level security;

drop policy if exists connector_changes_admin_read on public.connector_changes;
create policy connector_changes_admin_read on public.connector_changes
  for select to authenticated using ((select public.is_admin()));

-- This project's default privileges hand new tables to anon and
-- authenticated, so take everything back first.
revoke all on table public.connector_keys from public, anon, authenticated;
revoke all on table public.connector_calls from public, anon, authenticated;
revoke all on table public.connector_changes from public, anon, authenticated;
grant select on table public.connector_changes to authenticated;
grant select, insert, update on table public.connector_keys to service_role;
grant select, insert, update on table public.connector_calls to service_role;
grant select, insert, update on table public.connector_changes to service_role;

-- ============ keys ============

-- A new key for an admin; the one they had stops ('replaced').
create or replace function public.connector_make_key(p_user uuid, p_hash text, p_last4 text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_role text;
  v_id uuid;
  v_expires timestamptz;
begin
  select p.role into v_role from public.profiles p where p.id = p_user for update;
  if v_role is distinct from 'admin' then
    raise exception 'connector_not_admin' using errcode = '42501';
  end if;
  update public.connector_keys k
     set ended_at = now(), ended_reason = 'replaced'
   where k.user_id = p_user and k.ended_at is null;
  insert into public.connector_keys (user_id, key_hash, last4, expires_at)
  values (p_user, p_hash, p_last4, now() + interval '90 days')
  returning id, expires_at into v_id, v_expires;
  return jsonb_build_object('id', v_id, 'expires_at', v_expires);
end;
$$;

-- Disconnect: that person's key stops.
create or replace function public.connector_end_key(p_user uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.connector_keys k
     set ended_at = now(), ended_reason = 'disconnected'
   where k.user_id = p_user and k.ended_at is null;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ended', v_n > 0);
end;
$$;

-- Every request: whose key is this, now. The owner must be an admin NOW.
create or replace function public.connector_use_key(p_hash text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_key public.connector_keys%rowtype;
begin
  select * into v_key from public.connector_keys k where k.key_hash = p_hash;
  if not found or v_key.ended_at is not null then
    return jsonb_build_object('ok', false, 'why', 'unknown');
  end if;
  if not exists (select 1 from public.profiles p where p.id = v_key.user_id and p.role = 'admin') then
    return jsonb_build_object('ok', false, 'why', 'unknown');
  end if;
  if v_key.expires_at <= now() then
    return jsonb_build_object('ok', false, 'why', 'expired');
  end if;
  if v_key.last_used_at is null or v_key.last_used_at < now() - interval '1 minute' then
    update public.connector_keys k set last_used_at = now() where k.id = v_key.id;
  end if;
  return jsonb_build_object('ok', true, 'key_id', v_key.id, 'user_id', v_key.user_id);
end;
$$;

-- ============ calls ============

-- Each tool call: at most 300 an hour per key.
create or replace function public.connector_begin_call(p_key uuid, p_tool text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid;
  v_id uuid;
begin
  select k.user_id into v_user from public.connector_keys k where k.id = p_key;
  if (select count(*) from public.connector_calls c
       where c.key_id = p_key and c.at > now() - interval '1 hour') >= 300 then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.connector_calls (key_id, user_id, tool)
  values (p_key, v_user, p_tool)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.connector_end_call(p_id uuid, p_outcome text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_n integer;
begin
  update public.connector_calls c
     set outcome = p_outcome, finished_at = now()
   where c.id = p_id and c.finished_at is null;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', v_n > 0);
end;
$$;

-- ============ comparing ============

-- Internal: are two values the same, as Undo and the repeat check see them?
-- A missing value equals JSON null; two strings are equal after CRLF -> LF
-- and trimming spaces, tabs and line breaks at both ends (the app's own form
-- saves CRLF and trims); anything else by exact equality.
create or replace function public.connector_same(p_a jsonb, p_b jsonb)
returns boolean
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  v_a jsonb := coalesce(p_a, 'null'::jsonb);
  v_b jsonb := coalesce(p_b, 'null'::jsonb);
begin
  if jsonb_typeof(v_a) = 'string' and jsonb_typeof(v_b) = 'string' then
    return btrim(replace(v_a #>> '{}', E'\r\n', E'\n'), E' \t\r\n')
         = btrim(replace(v_b #>> '{}', E'\r\n', E'\n'), E' \t\r\n');
  end if;
  return v_a = v_b;
end;
$$;

-- ============ changes ============

-- Internal: write the given keys of a client (only those), and answer the row
-- after. Used by connector_update_client and by Undo. The keys must already be
-- checked against the client whitelist.
create or replace function public.connector_patch_contact(p_client uuid, p_patch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_new public.contacts%rowtype;
begin
  update public.contacts c set
    first_name = case when p_patch ? 'first_name' then coalesce(p_patch->>'first_name', '') else c.first_name end,
    last_name = case when p_patch ? 'last_name' then coalesce(p_patch->>'last_name', '') else c.last_name end,
    display_name = case when p_patch ? 'display_name' then p_patch->>'display_name' else c.display_name end,
    emails = case when p_patch ? 'emails' then
        case when jsonb_typeof(p_patch->'emails') = 'array'
          then array(select e.v from jsonb_array_elements_text(p_patch->'emails') with ordinality as e(v, n) order by e.n)
          else '{}'::text[] end
      else c.emails end,
    phones = case when p_patch ? 'phones' then
        case when jsonb_typeof(p_patch->'phones') = 'array'
          then array(select e.v from jsonb_array_elements_text(p_patch->'phones') with ordinality as e(v, n) order by e.n)
          else '{}'::text[] end
      else c.phones end,
    street = case when p_patch ? 'street' then nullif(p_patch->>'street', '') else c.street end,
    city = case when p_patch ? 'city' then nullif(p_patch->>'city', '') else c.city end,
    state = case when p_patch ? 'state' then nullif(p_patch->>'state', '') else c.state end,
    zip = case when p_patch ? 'zip' then nullif(p_patch->>'zip', '') else c.zip end,
    role = case when p_patch ? 'role' then nullif(p_patch->>'role', '') else c.role end,
    birthday = case when p_patch ? 'birthday' then nullif(p_patch->>'birthday', '')::date else c.birthday end,
    notes = case when p_patch ? 'notes' then nullif(p_patch->>'notes', '') else c.notes end
  where c.id = p_client
  returning c.* into v_new;
  if not found then
    raise exception 'connector_contact_missing';
  end if;
  return to_jsonb(v_new);
end;
$$;

-- Internal: write the given keys of a home (only those), and answer the row
-- after. Used by connector_update_home and by Undo. The keys must already be
-- checked against the home whitelist. address and status are written as
-- given (both are not null).
create or replace function public.connector_patch_home(p_home uuid, p_patch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_new public.listings%rowtype;
begin
  update public.listings l set
    contact_id = case when p_patch ? 'contact_id' then nullif(p_patch->>'contact_id', '')::uuid else l.contact_id end,
    address = case when p_patch ? 'address' then p_patch->>'address' else l.address end,
    city = case when p_patch ? 'city' then nullif(p_patch->>'city', '') else l.city end,
    state = case when p_patch ? 'state' then nullif(p_patch->>'state', '') else l.state end,
    zip = case when p_patch ? 'zip' then nullif(p_patch->>'zip', '') else l.zip end,
    mls_number = case when p_patch ? 'mls_number' then nullif(p_patch->>'mls_number', '') else l.mls_number end,
    status = case when p_patch ? 'status' then p_patch->>'status' else l.status end,
    list_date = case when p_patch ? 'list_date' then nullif(p_patch->>'list_date', '')::date else l.list_date end,
    list_price = case when p_patch ? 'list_price' then nullif(p_patch->>'list_price', '')::numeric else l.list_price end,
    current_price = case when p_patch ? 'current_price' then nullif(p_patch->>'current_price', '')::numeric else l.current_price end,
    original_price = case when p_patch ? 'original_price' then nullif(p_patch->>'original_price', '')::numeric else l.original_price end,
    contract_date = case when p_patch ? 'contract_date' then nullif(p_patch->>'contract_date', '')::date else l.contract_date end,
    est_close_date = case when p_patch ? 'est_close_date' then nullif(p_patch->>'est_close_date', '')::date else l.est_close_date end,
    bedrooms = case when p_patch ? 'bedrooms' then nullif(p_patch->>'bedrooms', '')::numeric else l.bedrooms end,
    bathrooms = case when p_patch ? 'bathrooms' then nullif(p_patch->>'bathrooms', '')::numeric else l.bathrooms end,
    sqft = case when p_patch ? 'sqft' then nullif(p_patch->>'sqft', '')::integer else l.sqft end,
    lot_size = case when p_patch ? 'lot_size' then nullif(p_patch->>'lot_size', '') else l.lot_size end,
    notes = case when p_patch ? 'notes' then nullif(p_patch->>'notes', '') else l.notes end,
    next_action = case when p_patch ? 'next_action' then nullif(p_patch->>'next_action', '') else l.next_action end,
    next_action_date = case when p_patch ? 'next_action_date' then nullif(p_patch->>'next_action_date', '')::date else l.next_action_date end
  where l.id = p_home
  returning l.* into v_new;
  if not found then
    raise exception 'connector_home_missing';
  end if;
  return to_jsonb(v_new);
end;
$$;

-- add_client: a new client, source 'Muse'.
create or replace function public.connector_add_client(p_user uuid, p_hash text, p_fields jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_keys constant text[] := array['first_name','last_name','display_name','emails','phones',
    'street','city','state','zip','role','birthday','notes'];
  v_prev public.connector_changes%rowtype;
  v_bad text;
  v_row public.contacts%rowtype;
  v_after jsonb;
  v_change uuid;
begin
  -- 1. One writer at a time per person.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('muse:' || p_user::text, 0));

  -- 2. The same request again (a retry after a timeout).
  -- Only while the client it added is still there.
  select * into v_prev from public.connector_changes ch
   where ch.user_id = p_user and ch.request_hash = p_hash and ch.undone_at is null
     and ch.at >= now() - interval '10 minutes'
     and exists (select 1 from public.contacts c where c.id = ch.record_id)
   order by ch.at desc limit 1;
  if found then
    return jsonb_build_object('status', 'repeat', 'change_id', v_prev.id, 'record_id', v_prev.record_id);
  end if;

  -- 3. At most 60 changes an hour.
  if (select count(*) from public.connector_changes ch
       where ch.user_id = p_user and ch.at > now() - interval '1 hour') >= 60 then
    return jsonb_build_object('status', 'limit');
  end if;

  -- 4. Only the client keys.
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' or p_fields = '{}'::jsonb then
    raise exception 'connector_empty_fields';
  end if;
  select k into v_bad from jsonb_object_keys(p_fields) as k where not (k = any (c_keys)) limit 1;
  if v_bad is not null then
    raise exception 'connector_bad_field %', v_bad;
  end if;

  -- 5. The write, then the change row.
  insert into public.contacts (first_name, last_name, display_name, emails, phones, street, city,
    state, zip, role, birthday, notes, source)
  values (
    coalesce(p_fields->>'first_name', ''),
    coalesce(p_fields->>'last_name', ''),
    nullif(p_fields->>'display_name', ''),
    case when jsonb_typeof(p_fields->'emails') = 'array'
      then array(select e.v from jsonb_array_elements_text(p_fields->'emails') with ordinality as e(v, n) order by e.n)
      else '{}'::text[] end,
    case when jsonb_typeof(p_fields->'phones') = 'array'
      then array(select e.v from jsonb_array_elements_text(p_fields->'phones') with ordinality as e(v, n) order by e.n)
      else '{}'::text[] end,
    nullif(p_fields->>'street', ''),
    nullif(p_fields->>'city', ''),
    nullif(p_fields->>'state', ''),
    nullif(p_fields->>'zip', ''),
    nullif(p_fields->>'role', ''),
    nullif(p_fields->>'birthday', '')::date,
    nullif(p_fields->>'notes', ''),
    'Muse'
  )
  returning * into v_row;

  select jsonb_object_agg(k, to_jsonb(v_row)->k) into v_after from unnest(c_keys) as k;

  insert into public.connector_changes (user_id, kind, record_id, title, before, after, request_hash)
  values (p_user, 'add_client', v_row.id, v_row.display_name, null, v_after, p_hash)
  returning id into v_change;

  return jsonb_build_object('status', 'saved', 'change_id', v_change, 'record_id', v_row.id);
end;
$$;

-- add_home: a new home in the pipeline (listings). The existing trigger seeds
-- its listing_tasks checklist.
create or replace function public.connector_add_home(p_user uuid, p_hash text, p_fields jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_keys constant text[] := array['contact_id','address','city','state','zip','mls_number','status',
    'list_date','list_price','current_price','original_price','contract_date','est_close_date',
    'bedrooms','bathrooms','sqft','lot_size','notes','next_action','next_action_date'];
  v_prev public.connector_changes%rowtype;
  v_bad text;
  v_contact uuid;
  v_row public.listings%rowtype;
  v_after jsonb;
  v_change uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('muse:' || p_user::text, 0));

  -- Only while the home it added is still there.
  select * into v_prev from public.connector_changes ch
   where ch.user_id = p_user and ch.request_hash = p_hash and ch.undone_at is null
     and ch.at >= now() - interval '10 minutes'
     and exists (select 1 from public.listings l where l.id = ch.record_id)
   order by ch.at desc limit 1;
  if found then
    return jsonb_build_object('status', 'repeat', 'change_id', v_prev.id, 'record_id', v_prev.record_id);
  end if;

  if (select count(*) from public.connector_changes ch
       where ch.user_id = p_user and ch.at > now() - interval '1 hour') >= 60 then
    return jsonb_build_object('status', 'limit');
  end if;

  if p_fields is null or jsonb_typeof(p_fields) <> 'object' or p_fields = '{}'::jsonb then
    raise exception 'connector_empty_fields';
  end if;
  select k into v_bad from jsonb_object_keys(p_fields) as k where not (k = any (c_keys)) limit 1;
  if v_bad is not null then
    raise exception 'connector_bad_field %', v_bad;
  end if;

  -- The seller must still be there, and stays there until this commits.
  v_contact := nullif(p_fields->>'contact_id', '')::uuid;
  if v_contact is not null then
    perform 1 from public.contacts c where c.id = v_contact for key share;
    if not found then
      return jsonb_build_object('status', 'seller_gone');
    end if;
  end if;

  insert into public.listings (contact_id, address, city, state, zip, mls_number, status,
    list_date, list_price, current_price, original_price, contract_date, est_close_date,
    bedrooms, bathrooms, sqft, lot_size, notes, next_action, next_action_date)
  values (
    v_contact,
    p_fields->>'address',
    nullif(p_fields->>'city', ''),
    nullif(p_fields->>'state', ''),
    nullif(p_fields->>'zip', ''),
    nullif(p_fields->>'mls_number', ''),
    coalesce(nullif(p_fields->>'status', ''), 'coming_soon'),
    nullif(p_fields->>'list_date', '')::date,
    nullif(p_fields->>'list_price', '')::numeric,
    nullif(p_fields->>'current_price', '')::numeric,
    nullif(p_fields->>'original_price', '')::numeric,
    nullif(p_fields->>'contract_date', '')::date,
    nullif(p_fields->>'est_close_date', '')::date,
    nullif(p_fields->>'bedrooms', '')::numeric,
    nullif(p_fields->>'bathrooms', '')::numeric,
    nullif(p_fields->>'sqft', '')::integer,
    nullif(p_fields->>'lot_size', ''),
    nullif(p_fields->>'notes', ''),
    nullif(p_fields->>'next_action', ''),
    nullif(p_fields->>'next_action_date', '')::date
  )
  returning * into v_row;

  select jsonb_object_agg(k, to_jsonb(v_row)->k) into v_after from unnest(c_keys) as k;

  insert into public.connector_changes (user_id, kind, record_id, title, before, after, request_hash)
  values (p_user, 'add_home', v_row.id, v_row.address, null, v_after, p_hash)
  returning id into v_change;

  return jsonb_build_object('status', 'saved', 'change_id', v_change, 'record_id', v_row.id);
end;
$$;

-- update_client: only the keys in p_patch, and only if each still holds what
-- Muse read (p_before); else 'changed' and nothing is saved.
create or replace function public.connector_update_client(
  p_user uuid, p_hash text, p_client uuid, p_before jsonb, p_patch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_keys constant text[] := array['first_name','last_name','display_name','emails','phones',
    'street','city','state','zip','role','birthday','notes'];
  v_prev public.connector_changes%rowtype;
  v_bad text;
  v_row public.contacts%rowtype;
  v_old jsonb;
  v_new jsonb;
  v_k text;
  v_before jsonb;
  v_after jsonb;
  v_change uuid;
  v_cur jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('muse:' || p_user::text, 0));

  -- Only while the client still holds every value that change saved
  -- (newest first; one that no longer holds is skipped).
  for v_prev in
    select * from public.connector_changes ch
     where ch.user_id = p_user and ch.request_hash = p_hash and ch.undone_at is null
       and ch.at >= now() - interval '10 minutes'
     order by ch.at desc
  loop
    select to_jsonb(c) into v_cur from public.contacts c where c.id = v_prev.record_id;
    if v_cur is not null and not exists (
      select 1 from jsonb_object_keys(v_prev.after) as k
       where not public.connector_same(v_cur->k, v_prev.after->k)
    ) then
      return jsonb_build_object('status', 'repeat', 'change_id', v_prev.id, 'record_id', v_prev.record_id);
    end if;
  end loop;

  if (select count(*) from public.connector_changes ch
       where ch.user_id = p_user and ch.at > now() - interval '1 hour') >= 60 then
    return jsonb_build_object('status', 'limit');
  end if;

  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'connector_empty_patch';
  end if;
  select k into v_bad from jsonb_object_keys(p_patch) as k where not (k = any (c_keys)) limit 1;
  if v_bad is not null then
    raise exception 'connector_bad_field %', v_bad;
  end if;

  select * into v_row from public.contacts c where c.id = p_client for update;
  if not found then
    return jsonb_build_object('status', 'gone');
  end if;
  v_old := to_jsonb(v_row);

  -- A missing key in p_before counts as null.
  for v_k in select jsonb_object_keys(p_patch) loop
    if coalesce(v_old->v_k, 'null'::jsonb) is distinct from coalesce(p_before->v_k, 'null'::jsonb) then
      return jsonb_build_object('status', 'changed');
    end if;
  end loop;

  v_new := public.connector_patch_contact(p_client, p_patch);

  select jsonb_object_agg(k, v_old->k) into v_before from jsonb_object_keys(p_patch) as k;
  select jsonb_object_agg(k, v_new->k) into v_after from jsonb_object_keys(p_patch) as k;

  insert into public.connector_changes (user_id, kind, record_id, title, before, after, request_hash)
  values (p_user, 'update_client', p_client, v_new->>'display_name', v_before, v_after, p_hash)
  returning id into v_change;

  return jsonb_build_object('status', 'saved', 'change_id', v_change, 'record_id', p_client);
end;
$$;

-- update_home: only the keys in p_patch, and only if each still holds what
-- Muse read (p_before); else 'changed' and nothing is saved. A sold home is
-- never changed here ('gone'), and no status can make it sold.
create or replace function public.connector_update_home(
  p_user uuid, p_hash text, p_home uuid, p_before jsonb, p_patch jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_keys constant text[] := array['contact_id','address','city','state','zip','mls_number','status',
    'list_date','list_price','current_price','original_price','contract_date','est_close_date',
    'bedrooms','bathrooms','sqft','lot_size','notes','next_action','next_action_date'];
  v_prev public.connector_changes%rowtype;
  v_bad text;
  v_contact uuid;
  v_row public.listings%rowtype;
  v_old jsonb;
  v_new jsonb;
  v_k text;
  v_before jsonb;
  v_after jsonb;
  v_change uuid;
  v_cur jsonb;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('muse:' || p_user::text, 0));

  -- Only while the home is not sold and still holds every value that change
  -- saved (newest first; one that no longer holds is skipped).
  for v_prev in
    select * from public.connector_changes ch
     where ch.user_id = p_user and ch.request_hash = p_hash and ch.undone_at is null
       and ch.at >= now() - interval '10 minutes'
     order by ch.at desc
  loop
    select to_jsonb(l) into v_cur from public.listings l where l.id = v_prev.record_id and l.status <> 'sold';
    if v_cur is not null and not exists (
      select 1 from jsonb_object_keys(v_prev.after) as k
       where not public.connector_same(v_cur->k, v_prev.after->k)
    ) then
      return jsonb_build_object('status', 'repeat', 'change_id', v_prev.id, 'record_id', v_prev.record_id);
    end if;
  end loop;

  if (select count(*) from public.connector_changes ch
       where ch.user_id = p_user and ch.at > now() - interval '1 hour') >= 60 then
    return jsonb_build_object('status', 'limit');
  end if;

  if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
    raise exception 'connector_empty_patch';
  end if;
  select k into v_bad from jsonb_object_keys(p_patch) as k where not (k = any (c_keys)) limit 1;
  if v_bad is not null then
    raise exception 'connector_bad_field %', v_bad;
  end if;
  -- Never 'sold': a home is marked sold in the app.
  if p_patch ? 'status' and coalesce(p_patch->>'status', '') not in
       ('coming_soon','active','under_contract','pending','withdrawn','expired') then
    raise exception 'connector_bad_status';
  end if;

  -- A new seller must still be there, and stays there until this commits.
  -- The contact first, then the listing: the order a contact delete takes.
  v_contact := nullif(p_patch->>'contact_id', '')::uuid;
  if v_contact is not null then
    perform 1 from public.contacts c where c.id = v_contact for key share;
    if not found then
      return jsonb_build_object('status', 'seller_gone');
    end if;
  end if;

  select * into v_row from public.listings l where l.id = p_home for update;
  if not found or v_row.status = 'sold' then
    return jsonb_build_object('status', 'gone');
  end if;
  v_old := to_jsonb(v_row);

  -- A missing key in p_before counts as null.
  for v_k in select jsonb_object_keys(p_patch) loop
    if coalesce(v_old->v_k, 'null'::jsonb) is distinct from coalesce(p_before->v_k, 'null'::jsonb) then
      return jsonb_build_object('status', 'changed');
    end if;
  end loop;

  v_new := public.connector_patch_home(p_home, p_patch);

  select jsonb_object_agg(k, v_old->k) into v_before from jsonb_object_keys(p_patch) as k;
  select jsonb_object_agg(k, v_new->k) into v_after from jsonb_object_keys(p_patch) as k;

  insert into public.connector_changes (user_id, kind, record_id, title, before, after, request_hash)
  values (p_user, 'update_home', p_home, v_new->>'address', v_before, v_after, p_hash)
  returning id into v_change;

  return jsonb_build_object('status', 'saved', 'change_id', v_change, 'record_id', p_home);
end;
$$;

-- ============ undo (the Muse page) ============
create or replace function public.connector_undo(p_user uuid, p_change uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_client_keys constant text[] := array['first_name','last_name','display_name','emails','phones',
    'street','city','state','zip','role','birthday','notes'];
  c_home_keys constant text[] := array['contact_id','address','city','state','zip','mls_number','status',
    'list_date','list_price','current_price','original_price','contract_date','est_close_date',
    'bedrooms','bathrooms','sqft','lot_size','notes','next_action','next_action_date'];
  v_change public.connector_changes%rowtype;
  v_contact public.contacts%rowtype;
  v_listing public.listings%rowtype;
  v_now jsonb;
  v_k text;
  v_restore jsonb;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin') then
    raise exception 'connector_not_admin' using errcode = '42501';
  end if;

  select * into v_change from public.connector_changes ch where ch.id = p_change for update;
  if not found then
    return jsonb_build_object('status', 'gone');
  end if;
  if v_change.undone_at is not null then
    return jsonb_build_object('status', 'already');
  end if;

  if v_change.kind = 'update_client' then
    select * into v_contact from public.contacts c where c.id = v_change.record_id for update;
    if not found then
      return jsonb_build_object('status', 'gone');
    end if;
    v_now := to_jsonb(v_contact);
    for v_k in select jsonb_object_keys(v_change.after) loop
      if not public.connector_same(v_now->v_k, v_change.after->v_k) then
        return jsonb_build_object('status', 'changed');
      end if;
    end loop;
    perform public.connector_patch_contact(v_change.record_id, v_change.before);

  elsif v_change.kind = 'add_client' then
    select * into v_contact from public.contacts c where c.id = v_change.record_id for update;
    if not found then
      return jsonb_build_object('status', 'gone');
    end if;
    v_now := to_jsonb(v_contact);
    if exists (select 1 from unnest(c_client_keys) as k
                where not public.connector_same(v_now->k, v_change.after->k))
       or v_contact.unsubscribed_at is not null
       or v_contact.auto_touches_opt_out then
      return jsonb_build_object('status', 'changed');
    end if;
    if exists (select 1 from public.contact_tags t where t.contact_id = v_contact.id)
       or exists (select 1 from public.transactions t where t.contact_id = v_contact.id)
       or exists (select 1 from public.campaign_contacts t where t.contact_id = v_contact.id)
       or exists (select 1 from public.reminders t where t.contact_id = v_contact.id)
       or exists (select 1 from public.home_valuations t where t.contact_id = v_contact.id)
       or exists (select 1 from public.home_value_requests t where t.contact_id = v_contact.id)
       or exists (select 1 from public.scheduled_emails t where t.contact_id = v_contact.id)
       or exists (select 1 from public.listings t where t.contact_id = v_contact.id)
       or exists (select 1 from public.buyer_engagements t where t.contact_id = v_contact.id) then
      return jsonb_build_object('status', 'linked');
    end if;
    delete from public.contacts c where c.id = v_contact.id;

  elsif v_change.kind = 'add_home' then
    select * into v_listing from public.listings l where l.id = v_change.record_id for update;
    if not found then
      return jsonb_build_object('status', 'gone');
    end if;
    v_now := to_jsonb(v_listing);
    -- A seller deleted since (contact_id set null by the foreign key) is not
    -- a change.
    if exists (select 1 from unnest(c_home_keys) as k
                where k <> 'contact_id' and not public.connector_same(v_now->k, v_change.after->k))
       or not (
         public.connector_same(v_now->'contact_id', v_change.after->'contact_id')
         or (v_listing.contact_id is null
             and not exists (select 1 from public.contacts c
                              where c.id = (v_change.after->>'contact_id')::uuid))
       )
       or v_listing.sold_date is not null
       or v_listing.sold_price is not null
       or v_listing.transaction_id is not null then
      return jsonb_build_object('status', 'changed');
    end if;
    if exists (select 1 from public.listing_tasks t
                where t.listing_id = v_listing.id
                  and (t.is_done or t.created_at > v_listing.created_at)) then
      return jsonb_build_object('status', 'changed');
    end if;
    delete from public.listings l where l.id = v_listing.id;

  elsif v_change.kind = 'update_home' then
    v_restore := v_change.before;
    -- The old seller first (the order a contact delete takes); one deleted
    -- since is put back as no seller.
    if (v_restore->>'contact_id') is not null then
      perform 1 from public.contacts c where c.id = (v_restore->>'contact_id')::uuid for key share;
      if not found then
        v_restore := jsonb_set(v_restore, '{contact_id}', 'null'::jsonb);
      end if;
    end if;
    select * into v_listing from public.listings l where l.id = v_change.record_id for update;
    if not found then
      return jsonb_build_object('status', 'gone');
    end if;
    if v_listing.status = 'sold' then
      return jsonb_build_object('status', 'changed');
    end if;
    v_now := to_jsonb(v_listing);
    -- Every value it saved must still hold. A seller deleted since
    -- (contact_id set null by the foreign key) is not a change.
    for v_k in select jsonb_object_keys(v_change.after) loop
      if v_k = 'contact_id' then
        if not (
          public.connector_same(v_now->'contact_id', v_change.after->'contact_id')
          or (v_listing.contact_id is null
              and not exists (select 1 from public.contacts c
                               where c.id = (v_change.after->>'contact_id')::uuid))
        ) then
          return jsonb_build_object('status', 'changed');
        end if;
      elsif not public.connector_same(v_now->v_k, v_change.after->v_k) then
        return jsonb_build_object('status', 'changed');
      end if;
    end loop;
    perform public.connector_patch_home(v_change.record_id, v_restore);

  else
    raise exception 'connector_unknown_kind';
  end if;

  update public.connector_changes ch
     set undone_at = now(), undone_by = p_user
   where ch.id = v_change.id;
  return jsonb_build_object('status', 'undone');
end;
$$;

-- ============ who may run them: the service role only ============
revoke all on function public.connector_make_key(uuid, text, text) from public, anon, authenticated;
revoke all on function public.connector_end_key(uuid) from public, anon, authenticated;
revoke all on function public.connector_use_key(text) from public, anon, authenticated;
revoke all on function public.connector_begin_call(uuid, text) from public, anon, authenticated;
revoke all on function public.connector_end_call(uuid, text) from public, anon, authenticated;
revoke all on function public.connector_same(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.connector_patch_contact(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.connector_patch_home(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.connector_add_client(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.connector_add_home(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.connector_update_client(uuid, text, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.connector_update_home(uuid, text, uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.connector_undo(uuid, uuid) from public, anon, authenticated;

grant execute on function public.connector_make_key(uuid, text, text) to service_role;
grant execute on function public.connector_end_key(uuid) to service_role;
grant execute on function public.connector_use_key(text) to service_role;
grant execute on function public.connector_begin_call(uuid, text) to service_role;
grant execute on function public.connector_end_call(uuid, text) to service_role;
grant execute on function public.connector_same(jsonb, jsonb) to service_role;
grant execute on function public.connector_patch_contact(uuid, jsonb) to service_role;
grant execute on function public.connector_patch_home(uuid, jsonb) to service_role;
grant execute on function public.connector_add_client(uuid, text, jsonb) to service_role;
grant execute on function public.connector_add_home(uuid, text, jsonb) to service_role;
grant execute on function public.connector_update_client(uuid, text, uuid, jsonb, jsonb) to service_role;
grant execute on function public.connector_update_home(uuid, text, uuid, jsonb, jsonb) to service_role;
grant execute on function public.connector_undo(uuid, uuid) to service_role;

commit;
