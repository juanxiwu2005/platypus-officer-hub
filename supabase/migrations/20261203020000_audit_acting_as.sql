-- Test-mode member switching (docs/server-migration/PLAN.md, "Test-mode member switching"):
-- while PLATYPUS_TEST_VIEW_AS=on, a club's president may run requests as another member. save_club gains an optional
-- p_acting_as: the audit row keeps the real account (actor_user_id) and seat (person_id), and records the acted-as seat in
-- detail.acting_as. No new column: detail is the existing metadata field. Calls without p_acting_as behave exactly as before.
-- Not applied to any live database by the coding session: applying it is an owner step, before the flag is switched on.

drop function if exists public.save_club(uuid, bigint, jsonb, text, uuid, text, text[]);

create function public.save_club(p_club uuid, p_from bigint, p_state jsonb, p_name text, p_actor uuid, p_person text, p_actions text[], p_acting_as text default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version bigint;
  v_detail jsonb;
begin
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

-- Let the REST layer see the new signature at once.
notify pgrst, 'reload schema';
