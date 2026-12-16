-- Service-only handoff originals, extraction drafts and publication receipts.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('playbook-import-originals', 'playbook-import-originals', false, 3000000,
  array['text/plain', 'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']);

-- Restrictive policies prevent broader policies on other buckets from exposing these originals.
create policy "Playbook originals stay server-only" on storage.objects
  as restrictive for all to anon, authenticated
  using (bucket_id <> 'playbook-import-originals')
  with check (bucket_id <> 'playbook-import-originals');

create table public.playbook_imports (
  club_id uuid not null references public.clubs (id) on delete cascade,
  id uuid not null,
  actor_id uuid not null,
  person_id text not null check (char_length(person_id) between 1 and 100),
  name text not null check (char_length(name) between 1 and 120),
  mime text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  archive_ready boolean not null default false,
  status text not null default 'staged' check (status in ('staged', 'processing', 'review', 'published', 'withdrawn', 'failed')),
  candidates jsonb not null default '[]'::jsonb check (jsonb_typeof(candidates) = 'array' and jsonb_array_length(candidates) <= 30),
  receipt jsonb,
  published_count integer generated always as (jsonb_array_length(receipt -> 'answers')) stored,
  input_revision integer not null default 1,
  attempts integer not null default 0 check (attempts between 0 and 3),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (club_id, id)
);
create index playbook_imports_club_recent on public.playbook_imports (club_id, created_at desc);
alter table public.playbook_imports enable row level security;
revoke all on public.playbook_imports from public, anon, authenticated;
grant select, insert, update on public.playbook_imports to service_role;

create function public.reserve_playbook_import(p_club uuid, p_id uuid, p_person text, p_name text,
  p_mime text, p_sha text, p_actor uuid, p_from bigint)
returns text language plpgsql security definer set search_path = '' as $$
declare v_state jsonb;
begin
  -- Serialize each club's quota with other submissions and club changes.
  select c.state into v_state from public.clubs c where c.id = p_club and c.version = p_from for update;
  if not found then return 'busy'; end if;
  if not exists (select 1 from public.club_members m where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person)
    or not exists (select 1 from jsonb_array_elements(v_state -> 'people') p
      where p ->> 'id' = p_person and coalesce(p ->> 'leftOn', '') = '' and coalesce(p ->> 'incomingFor', '') = '')
  then return 'busy'; end if;
  if exists (select 1 from public.playbook_imports i where i.club_id = p_club and i.id = p_id) then return 'exists'; end if;
  if (select count(*) from public.playbook_imports i where i.club_id = p_club) >= 100
    or (select count(*) from public.playbook_imports i where i.club_id = p_club and i.created_at > now() - interval '1 day') >= 8
  then return 'quota'; end if;
  insert into public.playbook_imports (club_id, id, actor_id, person_id, name, mime, sha256)
    values (p_club, p_id, p_actor, p_person, p_name, p_mime, p_sha);
  return 'ok';
end;
$$;

create function public.commit_playbook_import(p_club uuid, p_id uuid, p_revision integer,
  p_status text, p_receipt jsonb, p_from bigint, p_state jsonb, p_name text, p_actor uuid, p_person text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_state jsonb;
begin
  if p_status is null or p_status not in ('published', 'withdrawn') then return false; end if;
  select c.state into v_state from public.clubs c where c.id = p_club and c.version = p_from for update;
  if not found then return false; end if;
  if not exists (select 1 from public.club_members m where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person)
    or not exists (select 1 from jsonb_array_elements(v_state -> 'people') p
      join jsonb_array_elements(v_state -> 'roles') r on r ->> 'id' = p ->> 'roleId'
      where p ->> 'id' = p_person and coalesce(p ->> 'leftOn', '') = '' and coalesce(p ->> 'incomingFor', '') = ''
        and r ->> 'holderId' = p_person and r ->> 'fn' = 'president')
  then return false; end if;
  perform 1 from public.playbook_imports i
  where i.club_id = p_club and i.id = p_id and i.input_revision = p_revision and i.archive_ready
    and i.status = case p_status when 'published' then 'review' else 'published' end
  for update;
  if not found then return false; end if;
  if public.save_club(p_club, p_from, p_state, p_name, p_actor, p_person,
    array[case p_status when 'published' then 'playbook_import_publish' else 'playbook_import_undo' end]) is null
  then return false; end if;
  update public.playbook_imports
    set status = p_status, receipt = coalesce(p_receipt, receipt), input_revision = p_revision + 1, updated_at = now()
    where club_id = p_club and id = p_id;
  return true;
end;
$$;

revoke all on function public.reserve_playbook_import(uuid, uuid, text, text, text, text, uuid, bigint) from public, anon, authenticated;
revoke all on function public.commit_playbook_import(uuid, uuid, integer, text, jsonb, bigint, jsonb, text, uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_playbook_import(uuid, uuid, text, text, text, text, uuid, bigint) to service_role;
grant execute on function public.commit_playbook_import(uuid, uuid, integer, text, jsonb, bigint, jsonb, text, uuid, text) to service_role;
notify pgrst, 'reload schema';
