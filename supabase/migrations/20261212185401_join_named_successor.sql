-- Recorded on the hosted database as version 20261212185401, name join_named_successor (applied 2026-12-12 with Juanxi's yes;
-- the earlier definition is backed up in backup_20261212.join_club_before_named_successor). Kept under its live version number so
-- `supabase db push` sees it as already applied. Migration 20261213000000_targeted_handover_invites later replaces this join_club.
-- A named next officer joins through their handover link (owner request, 2026-12-12 America/Phoenix). Until now join_club accepted
-- only current officers, so the person a president named for a handover could not create a membership and landed in the ordinary
-- new-member flow. join_club now also accepts the successor named on an open handover record for their role. When a real email is
-- on file for that person, only the account with that email may take the seat (the API checks the same thing first).
-- Signature, outcomes, locking and the audit row are unchanged; the seat list (GET /seats) still offers current officers only.
create or replace function public.join_club(p_user uuid, p_invite uuid, p_person text)
returns table (club_id uuid, outcome text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_club uuid;
  v_state jsonb;
  v_person jsonb;
  v_email text;
  v_constraint text;
begin
  -- Use the same club lock as writes and mode transitions before checking seat eligibility.
  select c.id, c.state into v_club, v_state from public.clubs c where c.invite_code = p_invite for update;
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
  select p.person into v_person
  from jsonb_array_elements(case when jsonb_typeof(v_state -> 'people') = 'array' then v_state -> 'people' else '[]'::jsonb end) p(person)
  where p.person ->> 'id' = p_person and coalesce(p.person ->> 'leftOn', '') = ''
  limit 1;
  if v_person is null then
    return query select v_club, 'invalid'::text;
    return;
  end if;
  if coalesce(v_person ->> 'incomingFor', '') <> '' then
    -- A named next officer: only while an open handover record for their role names them.
    if not exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(v_state -> 'handoffRoles') = 'array' then v_state -> 'handoffRoles' else '[]'::jsonb end) h(rec)
      where h.rec ->> 'roleId' = v_person ->> 'incomingFor' and h.rec ->> 'incomingId' = p_person
        and coalesce((h.rec ->> 'completed')::boolean, false) = false
    ) then
      return query select v_club, 'invalid'::text;
      return;
    end if;
    v_email := lower(btrim(coalesce(v_person ->> 'email', '')));
    if v_email <> '' and v_email not like '%@example.org'
      and not exists (select 1 from auth.users u where u.id = p_user and lower(btrim(coalesce(u.email, ''))) = v_email) then
      return query select v_club, 'invalid'::text;
      return;
    end if;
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

revoke all on function public.join_club(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.join_club(uuid, uuid, text) to service_role;
