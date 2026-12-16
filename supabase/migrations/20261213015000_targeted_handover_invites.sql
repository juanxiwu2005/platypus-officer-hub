-- Written by Codex as 20261212030000_targeted_handover_invites; NOT applied to the hosted database as of 2026-12-13. Renamed to
-- 20261213015000 so it sorts after the live 20261212185401_join_named_successor (a later `supabase db push` then applies it after
-- that join_club, so its own join_club, with the targeted invitation lookup, confirmed-address check and club-wide invite limited
-- to current officers, is the final definition, which is what the server expects once handover_invite_seat exists) and after
-- 20261213010000_reminder_email_delivery, whose notification_outbox_kind_check admits the 'handover_invite' rows that
-- reserve_handover_invite_mail inserts (the same order as Codex's original 020000 < 030000). Until it is applied the server falls
-- back to the live join_club (netlify/lib/supabase.mts handoverInviteSeat). Applying it needs Juanxi's yes. Body unchanged.
-- A targeted invitation identifies one open handover. The club-wide invite
-- keeps listing ordinary seats and cannot claim a pending handover.
create function public.handover_invitee(p_state jsonb, p_invite uuid)
returns table (person_id text, person_name text, role_name text, address text)
language sql immutable set search_path = '' as $$
  select person.value ->> 'id', person.value ->> 'name', role.value ->> 'displayName',
    lower(btrim(person.value ->> 'email'))
  from jsonb_array_elements(case when jsonb_typeof(p_state -> 'handoffRoles') = 'array' then p_state -> 'handoffRoles' else '[]'::jsonb end) h
  join lateral jsonb_array_elements(case when jsonb_typeof(p_state -> 'people') = 'array' then p_state -> 'people' else '[]'::jsonb end) person on person.value ->> 'id' = h.value ->> 'incomingId'
  join lateral jsonb_array_elements(case when jsonb_typeof(p_state -> 'roles') = 'array' then p_state -> 'roles' else '[]'::jsonb end) role on role.value ->> 'id' = h.value ->> 'roleId'
  where h.value ->> 'inviteCode' = p_invite::text
    and h.value -> 'completed' = 'false'::jsonb
    and person.value ->> 'incomingFor' = h.value ->> 'roleId'
    and nullif(person.value ->> 'leftOn', '') is null
    and nullif(btrim(person.value ->> 'email'), '') is not null;
$$;

create function public.handover_invite_seat(p_invite uuid, p_user uuid default null)
returns table (club_id uuid, club_name text, person_id text, person_name text, role_name text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, seat.person_id, seat.person_name, seat.role_name
  from public.clubs c
  cross join lateral public.handover_invitee(c.state, p_invite) seat
  where c.state -> 'handoffRoles' @> jsonb_build_array(jsonb_build_object('inviteCode', p_invite::text))
    and not exists (select 1 from public.club_members m where m.club_id = c.id
      and m.person_id = seat.person_id and m.user_id is distinct from p_user);
$$;

create or replace function public.join_club(p_user uuid, p_invite uuid, p_person text)
returns table (club_id uuid, outcome text)
language plpgsql security definer set search_path = '' as $$
declare
  v_club public.clubs%rowtype;
  v_address text;
  v_constraint text;
begin
  -- Match the same club lock as writes and mode transitions. Read the
  -- invitation and check the confirmed address again under this lock.
  select c.* into v_club from public.clubs c
  where c.invite_code = p_invite
    or c.state -> 'handoffRoles' @> jsonb_build_array(jsonb_build_object('inviteCode', p_invite::text))
  order by (c.invite_code = p_invite) desc, c.id limit 1 for update;
  if v_club.id is null then
    return query select null::uuid, 'invalid'::text;
    return;
  end if;
  if v_club.invite_code <> p_invite then
    select seat.address into v_address from public.handover_invitee(v_club.state, p_invite) seat
    where seat.person_id = p_person;
    if v_address is null or not exists (
      select 1 from auth.users u where u.id = p_user and u.email_confirmed_at is not null
        and lower(btrim(u.email)) = v_address
    ) then
      return query select v_club.id, 'invalid'::text;
      return;
    end if;
  end if;

  if exists (select 1 from public.club_members m where m.club_id = v_club.id and m.user_id = p_user) then
    return query select v_club.id, 'already_member'::text;
    return;
  end if;
  if exists (select 1 from public.club_members m where m.user_id = p_user) then
    return query select v_club.id, 'already_in_other_club'::text;
    return;
  end if;
  if v_club.invite_code = p_invite and not exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(v_club.state -> 'people') = 'array' then v_club.state -> 'people' else '[]'::jsonb end) person
    where person.value ->> 'id' = p_person
      and nullif(person.value ->> 'leftOn', '') is null and nullif(person.value ->> 'incomingFor', '') is null
  ) then
    return query select v_club.id, 'invalid'::text;
    return;
  end if;

  begin
    insert into public.club_members(club_id, user_id, person_id) values (v_club.id, p_user, p_person);
  exception when unique_violation then
    get stacked diagnostics v_constraint = constraint_name;
    if v_constraint = 'club_members_one_club_per_account' then
      if exists (select 1 from public.club_members m where m.club_id = v_club.id and m.user_id = p_user) then
        return query select v_club.id, 'already_member'::text;
      else
        return query select v_club.id, 'already_in_other_club'::text;
      end if;
    elsif v_constraint = 'club_members_pkey' then
      return query select v_club.id, 'already_member'::text;
    else
      return query select v_club.id, 'seat_taken'::text;
    end if;
    return;
  end;
  insert into public.audit_events(club_id, actor_user_id, person_id, kind)
  values (v_club.id, p_user, left(p_person, 100), 'member_joined');
  return query select v_club.id, 'joined'::text;
end;
$$;

-- Undo revokes a restricted pending seat in the same transaction as the
-- nomination. A completed transfer promotes the person and keeps membership.
create function public.revoke_withdrawn_handover()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.club_members m
  using jsonb_array_elements(case when jsonb_typeof(old.state -> 'handoffRoles') = 'array'
    then old.state -> 'handoffRoles' else '[]'::jsonb end) previous
  where m.club_id = old.id and m.person_id = previous.value ->> 'incomingId'
    and previous.value ->> 'inviteCode' is not null
    and not exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(new.state -> 'people') = 'array'
        then new.state -> 'people' else '[]'::jsonb end) person
      where person.value ->> 'id' = m.person_id and nullif(person.value ->> 'incomingFor', '') is null
        and nullif(person.value ->> 'leftOn', '') is null
    )
    and not exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(new.state -> 'handoffRoles') = 'array'
        then new.state -> 'handoffRoles' else '[]'::jsonb end) handover
      where handover.value ->> 'roleId' = previous.value ->> 'roleId'
        and handover.value ->> 'incomingId' = m.person_id
        and handover.value ->> 'inviteCode' = previous.value ->> 'inviteCode'
        and handover.value -> 'completed' = 'false'::jsonb
    );
  return null;
end;
$$;

create trigger revoke_withdrawn_handover after update of state on public.clubs
for each row when (old.state -> 'handoffRoles' is distinct from new.state -> 'handoffRoles')
execute function public.revoke_withdrawn_handover();

revoke all on function public.handover_invitee(jsonb,uuid), public.handover_invite_seat(uuid,uuid),
  public.revoke_withdrawn_handover(), public.join_club(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.handover_invite_seat(uuid,uuid), public.join_club(uuid,uuid,text) to service_role;
notify pgrst, 'reload schema';

-- The server checks permission against the named version. Reserve the send
-- under the same club lock and bind retries to the same invitation and address.
create function public.reserve_handover_invite_mail(
  p_club uuid, p_version bigint, p_user uuid, p_actor text, p_invite uuid,
  p_recipient text, p_intent text, p_fingerprint text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_club public.clubs%rowtype;
  v_lease uuid;
begin
  select c.* into v_club from public.clubs c where c.id = p_club and c.version = p_version for update;
  if v_club.id is null or not exists (
    select 1 from public.club_members m where m.club_id = p_club and m.user_id = p_user and m.person_id = p_actor
  ) or not exists (
    select 1 from public.handover_invitee(v_club.state, p_invite) seat where seat.person_id = p_recipient
      and not exists (select 1 from public.club_members m where m.club_id = p_club and m.person_id = p_recipient)
  ) then
    return null;
  end if;
  insert into public.notification_outbox as existing (
    club_id, kind, intent_key, recipient_id, payload, source_version, status,
    lease_token, lease_until, envelope_fingerprint, first_attempt_at, attempts
  ) values (
    p_club, 'handover_invite', p_intent, p_recipient, '{}'::jsonb, p_version, 'processing',
    gen_random_uuid(), now() + interval '30 seconds', p_fingerprint, now(), 1
  ) on conflict (club_id, kind, intent_key) do update
    set status = 'processing', lease_token = excluded.lease_token, lease_until = excluded.lease_until, attempts = existing.attempts + 1
    where existing.envelope_fingerprint = excluded.envelope_fingerprint and existing.attempts < 4
      and ((existing.status = 'processing' and existing.lease_until < now())
        or (existing.status = 'pending' and existing.next_attempt_at <= now()))
  returning lease_token into v_lease;
  return v_lease;
end;
$$;

create function public.finish_handover_invite_mail(
  p_club uuid, p_intent text, p_lease uuid, p_status text, p_provider_id text, p_error text, p_retry integer
) returns boolean language sql security definer set search_path = '' as $$
  with finished as (
    update public.notification_outbox
    set status = p_status, provider_id = p_provider_id, last_error = p_error, lease_token = null, lease_until = null,
        finished_at = case when p_status <> 'pending' then now() end,
        next_attempt_at = now() + make_interval(secs => greatest(30, coalesce(p_retry, 0)))
    where club_id = p_club and kind = 'handover_invite' and intent_key = p_intent and lease_token = p_lease
      and status = 'processing' and p_status in ('accepted', 'failed', 'pending')
    returning 1
  ) select exists (select 1 from finished);
$$;

revoke all on function public.reserve_handover_invite_mail(uuid,bigint,uuid,text,uuid,text,text,text),
  public.finish_handover_invite_mail(uuid,text,uuid,text,text,text,integer) from public, anon, authenticated;
grant execute on function public.reserve_handover_invite_mail(uuid,bigint,uuid,text,uuid,text,text,text),
  public.finish_handover_invite_mail(uuid,text,uuid,text,text,text,integer) to service_role;
