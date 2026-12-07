-- Require the same membership and seat at commit time. Revocation or reassignment and a
-- club write cannot both succeed as if the former seat were still current. RPC signatures,
-- stale-version outcomes and privileges remain compatible with previous Netlify builds.

create or replace function public.save_club(p_club uuid, p_from bigint, p_state jsonb, p_name text, p_actor uuid, p_person text, p_actions text[], p_acting_as text default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version bigint;
  v_detail jsonb;
begin
  -- All write paths lock the club before its membership to match Playbook publication.
  perform 1 from public.clubs c where c.id = p_club and c.version = p_from for update;
  if not found then return null; end if;
  perform 1 from public.club_members m
   where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person
     for update;
  if not found then return null; end if;

  update public.clubs c
     set state = p_state, name = left(p_name, 200), version = c.version + 1, updated_at = now()
   where c.id = p_club and c.version = p_from
  returning c.version into v_version;
  if v_version is null then
    return null;
  end if;
  v_detail := jsonb_build_object(
    'from', p_from,
    'to', v_version,
    'actions', (select coalesce(jsonb_agg(left(a, 60)), '[]'::jsonb) from unnest(p_actions[1:20]) as a)
  );
  if p_acting_as is not null then
    v_detail := v_detail || jsonb_build_object('acting_as', left(p_acting_as, 100));
  end if;
  insert into public.audit_events (club_id, actor_user_id, person_id, kind, detail)
  values (p_club, p_actor, left(p_person, 100), 'actions_saved', v_detail);
  return v_version;
end;
$$;

revoke all on function public.save_club(uuid, bigint, jsonb, text, uuid, text, text[], text) from public, anon, authenticated;
grant execute on function public.save_club(uuid, bigint, jsonb, text, uuid, text, text[], text) to service_role;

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
  perform 1 from public.club_members m
   where m.club_id = p_club and m.user_id = p_actor and m.person_id = p_person
     for update;
  if not found then return null; end if;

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

notify pgrst, 'reload schema';
