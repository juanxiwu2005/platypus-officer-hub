-- One club per account (docs/settings-redesign/DECISIONS.md §3d and §11.7; docs/adr/0001-one-club-per-account.md).
--
-- An account (club_members.user_id) may belong to one club. club_members.person_id is the officer seat inside one club and
-- repeats across clubs, so the rule is a unique index on user_id, not on person_id. Dropping this index (and adding club
-- switching to the app) is the future multi-club migration; club_members_user_id_idx stays for lookups after that.
--
-- Not applied by the coding session. Before applying, the owner's assistant runs this read-only check; it must return no rows
-- (an account with more than one membership would make the unique index fail):
--
--   select m.user_id, count(*) as clubs, array_agg(m.club_id order by m.joined_at) as club_ids
--     from public.club_members m
--    group by m.user_id
--   having count(*) > 1;
--
-- Then a dry run of this whole file inside `begin; ... rollback;`, then the real apply.
-- Same rules as club_storage: browsers get no table or function rights; only the server key reaches these functions.

create unique index club_members_one_club_per_account on public.club_members (user_id);

comment on index public.club_members_one_club_per_account is
  'One club per account (ADR 0001). Drop this index to allow an account in several clubs.';

-- create_club gains an outcome column: 'created', or 'already_in_other_club' (no club is written) when the account already
-- belongs to a club. A concurrent create or join for the same account hits the unique index and gets the same outcome.
-- The return type changes, so the function is dropped and created again.
drop function if exists public.create_club(uuid, text, uuid, text, jsonb);

create function public.create_club(p_user uuid, p_name text, p_invite uuid, p_person text, p_state jsonb)
returns table (club_id uuid, club_version bigint, outcome text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_constraint text;
begin
  if exists (select 1 from public.club_members m where m.user_id = p_user) then
    return query select null::uuid, null::bigint, 'already_in_other_club'::text;
    return;
  end if;
  begin
    insert into public.clubs (name, invite_code, state, created_by)
    values (p_name, p_invite, p_state, p_user)
    returning id into v_id;
    insert into public.club_members (club_id, user_id, person_id, is_admin)
    values (v_id, p_user, p_person, true);
    insert into public.audit_events (club_id, actor_user_id, person_id, kind)
    values (v_id, p_user, left(p_person, 100), 'club_created');
  exception when unique_violation then
    -- The block rolls back, so the club row is not kept either. Any other unique violation (an invite code) is raised as before.
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'club_members_one_club_per_account' then
      return query select null::uuid, null::bigint, 'already_in_other_club'::text;
      return;
    end if;
    raise;
  end;
  return query select v_id, 1::bigint, 'created'::text;
end;
$$;

-- join_club keeps its signature and outcomes (joined, invalid, already_member, seat_taken) and adds already_in_other_club:
-- the same club again is still already_member; any other club while the account belongs to one is refused.
create or replace function public.join_club(p_user uuid, p_invite uuid, p_person text)
returns table (club_id uuid, outcome text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_club uuid;
  v_constraint text;
begin
  select c.id into v_club from public.clubs c where c.invite_code = p_invite;
  if v_club is null then
    return query select null::uuid, 'invalid'::text;
    return;
  end if;
  if exists (select 1 from public.club_members m where m.club_id = v_club and m.user_id = p_user) then
    return query select v_club, 'already_member'::text;
    return;
  end if;
  if exists (select 1 from public.club_members m where m.user_id = p_user) then
    return query select v_club, 'already_in_other_club'::text;
    return;
  end if;
  begin
    insert into public.club_members (club_id, user_id, person_id) values (v_club, p_user, p_person);
  exception when unique_violation then
    -- A concurrent request may have committed first: tell the three unique rules apart.
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'club_members_one_club_per_account' then
      return query select v_club, 'already_in_other_club'::text;
    elsif v_constraint = 'club_members_pkey' then
      return query select v_club, 'already_member'::text;
    else
      return query select v_club, 'seat_taken'::text;
    end if;
    return;
  end;
  insert into public.audit_events (club_id, actor_user_id, person_id, kind)
  values (v_club, p_user, left(p_person, 100), 'member_joined');
  return query select v_club, 'joined'::text;
end;
$$;

revoke all on function public.create_club(uuid, text, uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.join_club(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.create_club(uuid, text, uuid, text, jsonb) to service_role;
grant execute on function public.join_club(uuid, uuid, text) to service_role;

-- Let the REST layer see the new return type at once.
notify pgrst, 'reload schema';
