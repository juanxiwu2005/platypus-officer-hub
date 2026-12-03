begin;

create table platypus_private.club_settings (
  club_id uuid primary key references platypus_private.clubs (id),
  club_buffer_business_days integer not null check (club_buffer_business_days between 0 and 10),
  task_due_days integer not null check (task_due_days in (3, 5, 7)),
  max_reminders_per_task integer not null check (max_reminders_per_task between 1 and 3),
  reminder_mode text check (reminder_mode in ('auto_email', 'review_then_self', 'review_then_auto')),
  president_day integer not null check (president_day between 1 and 30),
  reassign_day integer not null check (reassign_day between 1 and 30),
  retro_day integer not null check (retro_day between 1 and 30),
  version integer not null check (version > 0),
  updated_at timestamptz not null default statement_timestamp(),
  check (president_day < reassign_day and reassign_day < retro_day)
);

alter table platypus_private.club_settings enable row level security;
revoke all on table platypus_private.club_settings from public, anon, authenticated, service_role;

create function platypus_private.club_rules_response(s platypus_private.club_settings)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  -- Keep these fallback values aligned with settingsDefaults.ts. An unset reminder choice stays unset.
  select jsonb_build_object(
    'clubBufferBusinessDays', coalesce(s.club_buffer_business_days, 3),
    'taskDueDays', coalesce(s.task_due_days, 5),
    'maxRemindersPerTask', coalesce(s.max_reminders_per_task, 3),
    'reminderMode', s.reminder_mode,
    'silenceProtocol', jsonb_build_object(
      'presidentDay', coalesce(s.president_day, 7),
      'reassignDay', coalesce(s.reassign_day, 8),
      'retroDay', coalesce(s.retro_day, 10)
    ),
    'version', coalesce(s.version, 0)
  );
$function$;

revoke all on function platypus_private.club_rules_response(platypus_private.club_settings) from public, anon, authenticated, service_role;

create function public.platypus_pilot_get_club_rules(p_club_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := platypus_private.caller_user_id();
  actor_membership_id uuid;
  current_rules platypus_private.club_settings;
  can_edit boolean;
begin
  select m.id into actor_membership_id
  from platypus_private.memberships m
  where m.club_id = p_club_id and m.user_id = actor_id and m.status = 'active';
  if not found then
    raise exception using errcode = '42501', message = 'Club access is unavailable.';
  end if;

  select exists (
    select 1 from platypus_private.role_terms t
    join platypus_private.club_roles r on r.club_id = t.club_id and r.id = t.role_id
    where t.club_id = p_club_id and t.membership_id = actor_membership_id
      and r.permission_key in ('president', 'vice_president')
      and t.started_at <= statement_timestamp()
      and (t.ended_at is null or t.ended_at > statement_timestamp())
  ) into can_edit;

  select * into current_rules from platypus_private.club_settings where club_id = p_club_id;
  return jsonb_build_object('canEdit', can_edit, 'rules', platypus_private.club_rules_response(current_rules));
end;
$function$;

create function public.platypus_pilot_save_club_rules(
  p_club_id uuid, p_expected_version integer, p_club_buffer_business_days integer,
  p_task_due_days integer, p_max_reminders_per_task integer, p_reminder_mode text,
  p_president_day integer, p_reassign_day integer, p_retro_day integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  actor_id uuid := platypus_private.caller_user_id();
  actor_membership_id uuid;
  saved platypus_private.club_settings;
begin
  -- Serialize against changes to the membership, term or role that authorizes this write.
  select m.id into actor_membership_id
  from platypus_private.memberships m
  where m.club_id = p_club_id and m.user_id = actor_id and m.status = 'active'
  for share;

  perform 1 from platypus_private.role_terms t
  join platypus_private.club_roles r on r.club_id = t.club_id and r.id = t.role_id
  where t.club_id = p_club_id and t.membership_id = actor_membership_id
    and r.permission_key in ('president', 'vice_president')
    and t.started_at <= statement_timestamp()
    and (t.ended_at is null or t.ended_at > statement_timestamp())
  for share of t, r;
  if not found then
    raise exception using errcode = '42501', message = 'Current club leadership is required to edit club rules.';
  end if;

  if p_expected_version is null or p_expected_version < 0
    or p_club_buffer_business_days is null or p_club_buffer_business_days not between 0 and 10
    or p_task_due_days is null or p_task_due_days not in (3, 5, 7)
    or p_max_reminders_per_task is null or p_max_reminders_per_task not between 1 and 3
    or (p_reminder_mode is not null and p_reminder_mode not in ('auto_email', 'review_then_self', 'review_then_auto'))
    or p_president_day is null or p_president_day not between 1 and 30
    or p_reassign_day is null or p_reassign_day not between 1 and 30
    or p_retro_day is null or p_retro_day not between 1 and 30
    or not (p_president_day < p_reassign_day and p_reassign_day < p_retro_day) then
    raise exception using errcode = '22023', message = 'The club rules are invalid.';
  end if;

  if p_expected_version = 0 then
    insert into platypus_private.club_settings (
      club_id, club_buffer_business_days, task_due_days, max_reminders_per_task,
      reminder_mode, president_day, reassign_day, retro_day, version
    ) values (
      p_club_id, p_club_buffer_business_days, p_task_due_days, p_max_reminders_per_task,
      p_reminder_mode, p_president_day, p_reassign_day, p_retro_day, 1
    ) on conflict (club_id) do nothing
    returning * into saved;
  else
    update platypus_private.club_settings s
    set club_buffer_business_days = p_club_buffer_business_days,
        task_due_days = p_task_due_days,
        max_reminders_per_task = p_max_reminders_per_task,
        reminder_mode = p_reminder_mode,
        president_day = p_president_day,
        reassign_day = p_reassign_day,
        retro_day = p_retro_day,
        version = s.version + 1,
        updated_at = statement_timestamp()
    where s.club_id = p_club_id and s.version = p_expected_version
    returning * into saved;
  end if;
  if not found then
    raise exception using errcode = '40001', message = 'Club rules changed. Reload before saving.';
  end if;
  return jsonb_build_object('canEdit', true, 'rules', platypus_private.club_rules_response(saved));
end;
$function$;

revoke all on function public.platypus_pilot_get_club_rules(uuid) from public, anon, service_role;
revoke all on function public.platypus_pilot_save_club_rules(uuid, integer, integer, integer, integer, text, integer, integer, integer) from public, anon, service_role;
grant execute on function public.platypus_pilot_get_club_rules(uuid) to authenticated;
grant execute on function public.platypus_pilot_save_club_rules(uuid, integer, integer, integer, integer, text, integer, integer, integer) to authenticated;

commit;
