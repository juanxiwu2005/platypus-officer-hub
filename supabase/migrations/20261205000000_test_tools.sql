-- Test tools (docs/settings-redesign/DECISIONS.md §10 and §11.7, REVIEW.md §5): POST /api/club/test/reset, /test/fresh and
-- /test/clock. While PLATYPUS_TEST_TOOLS=on (Deploy previews only, never production), the president of a club marked is_test may
-- reset the club to the sample data, start it fresh, or move its clock forward.
--   * clubs.is_test: only a test club can be changed by the test tools. Every club starts false; the owner marks a test club by hand.
--   * club_backups: the stored club (state, name, version) as it was just before a test tool replaced it. Kept until deleted by hand.
--   * audit_events.kind gains test_reset, test_fresh and test_clock.
--   * save_club_test_change: compare and swap like save_club, refused for a club that is not a test club, with the backup and the
--     audit row in the same transaction.
-- Same rules as club_storage: row-level security on and denying by default; browsers get no table or function rights.
-- Not applied to any live database by the coding session: the lead applies it after a rolled-back dry run (DECISIONS.md §11.7).

alter table public.clubs
  add column is_test boolean not null default false;

comment on column public.clubs.is_test is 'A test club: only these may be reset, started fresh or have their clock moved by the test tools (PLATYPUS_TEST_TOOLS).';

create table public.club_backups (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs (id) on delete cascade,
  version bigint not null check (version >= 1),
  name text not null check (char_length(name) between 1 and 200),
  state jsonb not null check (jsonb_typeof(state) = 'object'),
  reason text not null check (reason in ('test_reset', 'test_fresh', 'test_clock')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.club_backups is 'A copy of a club taken just before a test tool replaced it, so a reset, fresh start or clock move can be undone by hand.';

create index club_backups_club_idx on public.club_backups (club_id, created_at desc);

alter table public.club_backups enable row level security;
revoke all on table public.club_backups from anon, authenticated;

-- The audit kinds gain the three test tools. The check was declared inline, so Postgres named it audit_events_kind_check.
alter table public.audit_events drop constraint audit_events_kind_check;
alter table public.audit_events
  add constraint audit_events_kind_check
  check (kind in ('club_created', 'member_joined', 'actions_saved', 'test_reset', 'test_fresh', 'test_clock'));

-- A test tool's change. Locks the club row; returns null when its version is no longer p_from (somebody saved first), and raises
-- an error for a club that is not a test club. Otherwise backs up the stored club, writes the new one and its audit row, and
-- returns the new version. p_date is the club date the clock moved to (test_clock only).
create or replace function public.save_club_test_change(p_club uuid, p_from bigint, p_state jsonb, p_name text, p_actor uuid, p_person text, p_tool text, p_date text default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current bigint;
  v_is_test boolean;
  v_backup uuid;
  v_version bigint;
  v_detail jsonb;
begin
  if p_tool is null or p_tool not in ('reset', 'fresh', 'clock') then
    raise exception 'unknown test tool';
  end if;
  select c.version, c.is_test into v_current, v_is_test
    from public.clubs c
   where c.id = p_club
     for update;
  if v_current is null or v_current <> p_from then
    return null;
  end if;
  if not v_is_test then
    raise exception 'not a test club';
  end if;
  insert into public.club_backups (club_id, version, name, state, reason, created_by)
  select c.id, c.version, c.name, c.state, 'test_' || p_tool, p_actor
    from public.clubs c
   where c.id = p_club
  returning id into v_backup;
  update public.clubs c
     set state = p_state, name = left(p_name, 200), version = c.version + 1, updated_at = now()
   where c.id = p_club
  returning c.version into v_version;
  v_detail := jsonb_build_object('from', p_from, 'to', v_version, 'backup', v_backup);
  if p_tool = 'clock' and p_date is not null then
    v_detail := v_detail || jsonb_build_object('date', left(p_date, 10));
  end if;
  insert into public.audit_events (club_id, actor_user_id, person_id, kind, detail)
  values (p_club, p_actor, left(p_person, 100), 'test_' || p_tool, v_detail);
  return v_version;
end;
$$;

revoke all on function public.save_club_test_change(uuid, bigint, jsonb, text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.save_club_test_change(uuid, bigint, jsonb, text, uuid, text, text, text) to service_role;

-- Let the REST layer see the new column and function at once.
notify pgrst, 'reload schema';
