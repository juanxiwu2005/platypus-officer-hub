-- Opted-in relational shadows. The original JSON is authoritative during comparison.
create table public.club_phase_b_projection (
  club_id uuid primary key references public.clubs(id) on delete cascade,
  enabled boolean not null default true,
  source_version bigint,
  checked_version bigint,
  collections text[] not null default '{}',
  hold_reasons text[] not null default '{}',
  checked_at timestamptz not null default now()
);

create table public.club_phase_b_checks (
  club_id uuid not null references public.clubs(id) on delete cascade,
  id bigint generated always as identity,
  checked_version bigint not null,
  operation text not null check (operation in ('enable', 'sync', 'disable')),
  hold_reasons text[] not null,
  checked_at timestamptz not null default now(),
  primary key (club_id, id)
);

-- People stay authoritative in the club record. These IDs serve as tenant-local FK targets.
create table public.club_entity_people (
  club_id uuid not null references public.clubs(id) on delete cascade,
  person_id text not null,
  primary key (club_id, person_id)
);

create table public.club_workflow_templates (
  club_id uuid not null references public.clubs(id) on delete cascade,
  id text not null,
  ordinal bigint not null,
  payload jsonb not null,
  has_versions boolean not null,
  primary key (club_id, id)
);
create index club_workflow_templates_order on public.club_workflow_templates (club_id, ordinal);

create table public.club_workflow_template_versions (
  club_id uuid not null,
  template_id text not null,
  version bigint not null,
  ordinal bigint not null,
  payload jsonb not null,
  primary key (club_id, template_id, version),
  foreign key (club_id, template_id) references public.club_workflow_templates(club_id, id) on delete cascade
);
create index club_workflow_template_versions_order on public.club_workflow_template_versions (club_id, template_id, ordinal);

create table public.club_events (
  club_id uuid not null references public.clubs(id) on delete cascade,
  id text not null,
  ordinal bigint not null,
  payload jsonb not null,
  event_on text generated always as (payload ->> 'date') stored,
  archived boolean generated always as (payload -> 'archived' = 'true'::jsonb) stored,
  template_id text,
  template_version bigint,
  primary key (club_id, id),
  foreign key (club_id, template_id, template_version) references public.club_workflow_template_versions(club_id, template_id, version)
    deferrable initially deferred,
  check ((template_id is null) = (template_version is null))
);
create index club_events_order on public.club_events (club_id, ordinal);
create index club_events_date on public.club_events (club_id, event_on, id) where archived is not true;
create index club_events_template_version on public.club_events (club_id, template_id, template_version) where template_id is not null;

create table public.club_event_budgets (
  club_id uuid not null,
  event_id text not null,
  has_lines boolean not null,
  allocation jsonb,
  allocation_source text generated always as (allocation ->> 'source') stored,
  allocated_amount numeric generated always as (
    case when jsonb_typeof(allocation -> 'amount') = 'number' then (allocation ->> 'amount')::numeric end
  ) stored,
  spent_amount numeric generated always as (
    case when jsonb_typeof(allocation -> 'spent') = 'number' then (allocation ->> 'spent')::numeric end
  ) stored,
  spend_by text generated always as (allocation ->> 'spendBy') stored,
  primary key (club_id, event_id),
  foreign key (club_id, event_id) references public.club_events(club_id, id) on delete cascade
);

create table public.club_event_budget_lines (
  club_id uuid not null,
  event_id text not null,
  id text not null,
  ordinal bigint not null,
  payload jsonb not null,
  quantity numeric generated always as (case when jsonb_typeof(payload -> 'quantity') = 'number' then (payload ->> 'quantity')::numeric end) stored,
  unit_price numeric generated always as (case when jsonb_typeof(payload -> 'pricePerUnit') = 'number' then (payload ->> 'pricePerUnit')::numeric end) stored,
  status text generated always as (payload ->> 'status') stored,
  primary key (club_id, event_id, id),
  foreign key (club_id, event_id) references public.club_event_budgets(club_id, event_id) on delete cascade
);
create index club_event_budget_lines_order on public.club_event_budget_lines (club_id, event_id, ordinal);

-- Legacy funding stays separate from the event-native allocation and is never summed twice.
create table public.club_legacy_event_funding (
  club_id uuid not null references public.clubs(id) on delete cascade,
  legacy_event_id text not null,
  event_id text,
  ordinal bigint not null,
  payload jsonb not null,
  primary key (club_id, legacy_event_id),
  foreign key (club_id, event_id) references public.club_events(club_id, id) deferrable initially deferred
);
create index club_legacy_event_funding_order on public.club_legacy_event_funding (club_id, ordinal);
create index club_legacy_event_funding_event on public.club_legacy_event_funding (club_id, event_id) where event_id is not null;

create table public.club_tasks (
  club_id uuid not null references public.clubs(id) on delete cascade,
  id text not null,
  event_id text,
  owner_id text,
  ordinal bigint not null,
  payload jsonb not null,
  has_dependencies boolean not null,
  status text generated always as (payload ->> 'status') stored,
  club_deadline text generated always as (payload ->> 'clubDeadline') stored,
  primary key (club_id, id),
  foreign key (club_id, event_id) references public.club_events(club_id, id) deferrable initially deferred,
  foreign key (club_id, owner_id) references public.club_entity_people(club_id, person_id) deferrable initially deferred
);
create index club_tasks_order on public.club_tasks (club_id, ordinal);
create index club_tasks_event on public.club_tasks (club_id, event_id, ordinal) where event_id is not null;
create index club_tasks_work_queue on public.club_tasks (club_id, owner_id, club_deadline, id) where status is distinct from 'done';
create index club_tasks_owner on public.club_tasks (club_id, owner_id) where owner_id is not null;

create table public.club_task_dependencies (
  club_id uuid not null,
  task_id text not null,
  ordinal bigint not null,
  required_task_id text,
  reference jsonb not null,
  primary key (club_id, task_id, ordinal),
  foreign key (club_id, task_id) references public.club_tasks(club_id, id) on delete cascade,
  foreign key (club_id, required_task_id) references public.club_tasks(club_id, id) deferrable initially deferred
);
create index club_task_dependencies_target on public.club_task_dependencies (club_id, required_task_id) where required_task_id is not null;

create table public.club_notifications (
  club_id uuid not null references public.clubs(id) on delete cascade,
  id text not null,
  ordinal bigint not null,
  recipient_id text,
  task_id text,
  payload jsonb not null,
  created_on text generated always as (payload ->> 'createdOn') stored,
  is_read boolean generated always as (payload -> 'read' = 'true'::jsonb) stored,
  primary key (club_id, id),
  foreign key (club_id, recipient_id) references public.club_entity_people(club_id, person_id) deferrable initially deferred,
  foreign key (club_id, task_id) references public.club_tasks(club_id, id) deferrable initially deferred
);
create index club_notifications_order on public.club_notifications (club_id, ordinal);
create index club_notifications_inbox on public.club_notifications (club_id, recipient_id, created_on desc, id);
create index club_notifications_task on public.club_notifications (club_id, task_id) where task_id is not null;

-- Array order and the difference between an absent key, null, and [] belong to the source contract.
create function public.phase_b_rows(p_json jsonb)
returns table(payload jsonb, ordinal bigint)
language sql immutable parallel safe set search_path = '' as $$
  select * from jsonb_array_elements(case when jsonb_typeof(p_json) = 'array' then p_json else '[]'::jsonb end) with ordinality;
$$;

create function public.phase_b_id(p_json jsonb)
returns text language sql immutable strict parallel safe set search_path = '' as $$
  select case when jsonb_typeof(p_json) = 'string' and length(p_json #>> '{}') between 1 and 200 then p_json #>> '{}' end;
$$;

create function public.phase_b_workflow_version(p_json jsonb)
returns bigint language sql immutable strict parallel safe set search_path = '' as $$
  select case when jsonb_typeof(p_json) = 'number' and p_json::text ~ '^[1-9][0-9]{0,15}$'
    then case when p_json::numeric <= 9007199254740991 then p_json::bigint end end;
$$;

create function public.phase_b_keys_valid(p_json jsonb, p_key text)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select (p_json is null or jsonb_typeof(p_json) in ('array', 'null'))
    and (select count(*) = count(distinct public.phase_b_id(x.payload -> p_key)) from public.phase_b_rows(p_json) x);
$$;

create function public.phase_b_collections(p_state jsonb)
returns text[] language sql immutable parallel safe set search_path = '' as $$
  select coalesce(array_agg(available.name order by available.name), '{}')
  from (values
    ('events', p_state -> 'events'), ('nodes', p_state -> 'nodes'), ('funding', p_state -> 'funding'),
    ('notifications', p_state -> 'notifications'), ('workflowTemplates', p_state #> '{org,workflowTemplates}')
  ) available(name, payload)
  where jsonb_typeof(available.payload) = 'array';
$$;

create function public.phase_b_base_state(p_state jsonb)
returns jsonb language sql immutable strict parallel safe set search_path = '' as $$
  select case when 'workflowTemplates' = any(collections) then (p_state - top_level) #- '{org,workflowTemplates}'
    else p_state - top_level end
  from (select array_remove(public.phase_b_collections(p_state), 'workflowTemplates') as top_level,
    public.phase_b_collections(p_state) as collections) fields;
$$;

create function public.phase_b_restore_entities(p_club uuid, p_base jsonb, p_collections text[])
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  result jsonb := p_base;
begin
  if 'events' = any(p_collections) then
    result := jsonb_set(result, '{events}', coalesce((
      select jsonb_agg(e.payload ||
        case when b.allocation is not null then jsonb_build_object('fundingAllocation', b.allocation) else '{}'::jsonb end ||
        case when b.has_lines then jsonb_build_object('budgetItems', coalesce((
          select jsonb_agg(l.payload order by l.ordinal)
          from public.club_event_budget_lines l where l.club_id = p_club and l.event_id = e.id
        ), '[]'::jsonb)) else '{}'::jsonb end
        order by e.ordinal)
      from public.club_events e
      left join public.club_event_budgets b on b.club_id = e.club_id and b.event_id = e.id
      where e.club_id = p_club
    ), '[]'::jsonb));
  end if;
  if 'nodes' = any(p_collections) then
    result := jsonb_set(result, '{nodes}', coalesce((
      select jsonb_agg(t.payload ||
        case when t.has_dependencies then jsonb_build_object('dependsOn', coalesce((
          select jsonb_agg(d.reference order by d.ordinal)
          from public.club_task_dependencies d where d.club_id = p_club and d.task_id = t.id
        ), '[]'::jsonb)) else '{}'::jsonb end
        order by t.ordinal)
      from public.club_tasks t where t.club_id = p_club
    ), '[]'::jsonb));
  end if;
  if 'workflowTemplates' = any(p_collections) then
    result := jsonb_set(result, '{org,workflowTemplates}', coalesce((
      select jsonb_agg(t.payload ||
        case when t.has_versions then jsonb_build_object('versions', coalesce((
          select jsonb_agg(v.payload order by v.ordinal)
          from public.club_workflow_template_versions v where v.club_id = p_club and v.template_id = t.id
        ), '[]'::jsonb)) else '{}'::jsonb end
        order by t.ordinal)
      from public.club_workflow_templates t where t.club_id = p_club
    ), '[]'::jsonb));
  end if;
  if 'funding' = any(p_collections) then
    result := jsonb_set(result, '{funding}', coalesce((
      select jsonb_agg(f.payload order by f.ordinal)
      from public.club_legacy_event_funding f where f.club_id = p_club
    ), '[]'::jsonb));
  end if;
  if 'notifications' = any(p_collections) then
    result := jsonb_set(result, '{notifications}', coalesce((
      select jsonb_agg(n.payload order by n.ordinal)
      from public.club_notifications n where n.club_id = p_club
    ), '[]'::jsonb));
  end if;
  return result;
end;
$$;

-- A source with ambiguous entity identity cannot replace the last full shadow.
create function public.phase_b_identity_holds(p_state jsonb)
returns text[] language sql immutable parallel safe set search_path = '' as $$
  select coalesce(array_agg(problem.code order by problem.code), '{}')
  from (values
    ('duplicate_people_ids', exists (
      select 1 from public.phase_b_rows(p_state -> 'people') p
      where public.phase_b_id(p.payload -> 'id') is not null
      group by public.phase_b_id(p.payload -> 'id') having count(*) > 1
    )),
    ('invalid_events', not public.phase_b_keys_valid(p_state -> 'events', 'id')),
    ('invalid_tasks', not public.phase_b_keys_valid(p_state -> 'nodes', 'id')),
    ('invalid_notifications', not public.phase_b_keys_valid(p_state -> 'notifications', 'id')),
    ('invalid_legacy_funding', not public.phase_b_keys_valid(p_state -> 'funding', 'eventId')),
    ('invalid_workflow_templates', not public.phase_b_keys_valid(p_state #> '{org,workflowTemplates}', 'id')),
    ('invalid_budget_lines', exists (
      select 1 from public.phase_b_rows(p_state -> 'events') e where not public.phase_b_keys_valid(e.payload -> 'budgetItems', 'id')
    )),
    ('invalid_workflow_versions', exists (
      select 1 from public.phase_b_rows(p_state #> '{org,workflowTemplates}') t
      where coalesce(jsonb_typeof(t.payload -> 'versions') not in ('array', 'null'), false) or (
        select count(*) <> count(distinct public.phase_b_workflow_version(v.payload -> 'version'))
        from public.phase_b_rows(t.payload -> 'versions') v
      )
    ))
  ) problem(code, invalid)
  where problem.invalid;
$$;

-- A unidirectional ordering certifies a DAG without computing reachability.
-- For mixed order, UNION visits each (origin, target) pair once even when paths converge.
create function public.phase_b_has_task_cycle(p_club uuid)
returns boolean language sql stable set search_path = '' as $$
  with recursive edges as materialized (
    select d.task_id as origin, d.required_task_id as target,
      t.ordinal as origin_ordinal, r.ordinal as target_ordinal
    from public.club_task_dependencies d
    join public.club_tasks t on t.club_id = d.club_id and t.id = d.task_id
    join public.club_tasks r on r.club_id = d.club_id and r.id = d.required_task_id
    where d.club_id = p_club
  ), reach(origin, target) as (
    select e.origin, e.target from edges e
    union
    select p.origin, d.required_task_id
    from reach p join public.club_task_dependencies d on d.club_id = p_club and d.task_id = p.target
    where d.required_task_id is not null and p.origin <> p.target
  )
  select case
    when bool_or(e.origin = e.target) then true
    when bool_or(e.origin_ordinal = e.target_ordinal)
      or (bool_or(e.origin_ordinal < e.target_ordinal) and bool_or(e.origin_ordinal > e.target_ordinal))
      then exists (select 1 from reach r where r.origin = r.target)
    else false end
  from edges e;
$$;

create function public.phase_b_relation_holds(p_club uuid)
returns text[] language sql stable set search_path = '' as $$
  select coalesce(array_agg(problem.code order by problem.code), '{}')
  from (values
    ('unresolved_task_event', exists (
      select 1 from public.club_tasks t where t.club_id = p_club and t.event_id is null and nullif(t.payload ->> 'eventId', '') is not null
    )),
    ('unresolved_task_owner', exists (
      select 1 from public.club_tasks t where t.club_id = p_club and t.owner_id is null and nullif(t.payload ->> 'ownerId', '') is not null
    )),
    ('unresolved_task_dependency', exists (
      select 1 from public.club_task_dependencies d where d.club_id = p_club and d.required_task_id is null
    )),
    ('cyclic_task_dependencies', public.phase_b_has_task_cycle(p_club)),
    ('invalid_task_dependencies', exists (
      select 1 from public.club_tasks t where t.club_id = p_club and jsonb_typeof(t.payload -> 'dependsOn') not in ('array', 'null')
    )),
    ('unresolved_notification_recipient', exists (
      select 1 from public.club_notifications n where n.club_id = p_club and n.recipient_id is null
    )),
    ('unresolved_notification_task', exists (
      select 1 from public.club_notifications n where n.club_id = p_club and n.task_id is null and nullif(n.payload ->> 'nodeId', '') is not null
    )),
    ('unresolved_legacy_funding_event', exists (
      select 1 from public.club_legacy_event_funding f where f.club_id = p_club and f.event_id is null
    )),
    ('invalid_legacy_funding_amount', exists (
      select 1 from public.club_legacy_event_funding f
      cross join lateral (values (f.payload -> 'amount'), (f.payload -> 'spent')) money(value)
      where f.club_id = p_club and case jsonb_typeof(money.value)
        when 'number' then (money.value #>> '{}')::numeric < 0
        when 'null' then false
        else money.value is not null end
    )),
    ('invalid_event_allocation', exists (
      select 1 from public.club_event_budgets b where b.club_id = p_club and (
        jsonb_typeof(b.allocation) not in ('object', 'null')
        or (jsonb_typeof(b.allocation) = 'object' and (b.allocated_amount is null or b.allocated_amount < 0
          or (b.allocation ? 'spent' and (b.spent_amount is null or b.spent_amount < 0))))
      )
    )),
    ('invalid_budget_line_amount', exists (
      select 1 from public.club_event_budget_lines l where l.club_id = p_club and (
        (l.payload ? 'quantity' and (l.quantity is null or l.quantity < 0))
        or (l.payload ? 'pricePerUnit' and (l.unit_price is null or l.unit_price < 0))
      )
    )),
    ('invalid_pinned_workflow', exists (
      select 1 from public.club_events e
      where e.club_id = p_club and e.payload -> 'workflowRun' is not null
        and e.payload -> 'workflowRun' <> 'null'::jsonb
        and (public.phase_b_id(e.payload #> '{workflowRun,templateId}') is null
          or public.phase_b_workflow_version(e.payload #> '{workflowRun,templateVersion}') is null
          or jsonb_typeof(e.payload #> '{workflowRun,snapshot}') is distinct from 'object')
    ))
  ) problem(code, invalid)
  where problem.invalid;
$$;

-- Insert new rows, update changed columns and remove only entities missing from this club's source.
-- Valid references can be reordered together because cross-entity FKs are checked at transaction end.
create function public.phase_b_store_entities(p_club uuid, p_state jsonb)
returns void language plpgsql set search_path = '' as $$
begin
  with source as materialized (
    select distinct public.phase_b_id(p.payload -> 'id') as person_id
    from public.phase_b_rows(p_state -> 'people') p where public.phase_b_id(p.payload -> 'id') is not null
  ), merged as (
    insert into public.club_entity_people as existing(club_id, person_id)
    select p_club, person_id from source
    on conflict (club_id, person_id) do nothing
  )
  delete from public.club_entity_people existing where existing.club_id = p_club
    and not exists (select 1 from source where source.person_id = existing.person_id);

  with source as materialized (
    select public.phase_b_id(t.payload -> 'id') as id, t.ordinal,
      case when h.has_versions then t.payload - 'versions' else t.payload end as payload, h.has_versions
    from public.phase_b_rows(p_state #> '{org,workflowTemplates}') t
    cross join lateral (select coalesce(jsonb_typeof(t.payload -> 'versions') = 'array', false) as has_versions) h
  ), merged as (
    insert into public.club_workflow_templates as existing(club_id, id, ordinal, payload, has_versions)
    select p_club, id, ordinal, payload, has_versions from source
    on conflict (club_id, id) do update set
      ordinal = excluded.ordinal, payload = excluded.payload, has_versions = excluded.has_versions
      where (existing.ordinal, existing.payload, existing.has_versions)
        is distinct from (excluded.ordinal, excluded.payload, excluded.has_versions)
  )
  delete from public.club_workflow_templates existing where existing.club_id = p_club
    and not exists (select 1 from source where source.id = existing.id);

  with source as materialized (
    select public.phase_b_id(t.payload -> 'id') as template_id, public.phase_b_workflow_version(v.payload -> 'version') as version,
      v.ordinal, v.payload
    from public.phase_b_rows(p_state #> '{org,workflowTemplates}') t
    cross join lateral public.phase_b_rows(t.payload -> 'versions') v
  ), merged as (
    insert into public.club_workflow_template_versions as existing(club_id, template_id, version, ordinal, payload)
    select p_club, template_id, version, ordinal, payload from source
    on conflict (club_id, template_id, version) do update set
      ordinal = excluded.ordinal, payload = excluded.payload
      where (existing.ordinal, existing.payload)
        is distinct from (excluded.ordinal, excluded.payload)
  )
  delete from public.club_workflow_template_versions existing where existing.club_id = p_club
    and not exists (select 1 from source where source.template_id = existing.template_id and source.version = existing.version);

  with source as materialized (
    select public.phase_b_id(e.payload -> 'id') as id, e.ordinal,
      case when jsonb_typeof(e.payload -> 'budgetItems') = 'array'
        then e.payload - array['budgetItems','fundingAllocation'] else e.payload - 'fundingAllocation' end as payload,
      v.template_id, v.version as template_version
    from public.phase_b_rows(p_state -> 'events') e
    left join public.club_workflow_template_versions v on v.club_id = p_club
      and v.template_id = public.phase_b_id(e.payload #> '{workflowRun,templateId}')
      and v.version = public.phase_b_workflow_version(e.payload #> '{workflowRun,templateVersion}')
  ), merged as (
    insert into public.club_events as existing(club_id, id, ordinal, payload, template_id, template_version)
    select p_club, id, ordinal, payload, template_id, template_version from source
    on conflict (club_id, id) do update set
      ordinal = excluded.ordinal, payload = excluded.payload, template_id = excluded.template_id, template_version = excluded.template_version
      where (existing.ordinal, existing.payload, existing.template_id, existing.template_version)
        is distinct from (excluded.ordinal, excluded.payload, excluded.template_id, excluded.template_version)
  )
  delete from public.club_events existing where existing.club_id = p_club
    and not exists (select 1 from source where source.id = existing.id);

  with source as materialized (
    select public.phase_b_id(e.payload -> 'id') as event_id, h.has_lines, e.payload -> 'fundingAllocation' as allocation
    from public.phase_b_rows(p_state -> 'events') e
    cross join lateral (select coalesce(jsonb_typeof(e.payload -> 'budgetItems') = 'array', false) as has_lines) h
    where h.has_lines or e.payload ? 'fundingAllocation'
  ), merged as (
    insert into public.club_event_budgets as existing(club_id, event_id, has_lines, allocation)
    select p_club, event_id, has_lines, allocation from source
    on conflict (club_id, event_id) do update set
      has_lines = excluded.has_lines, allocation = excluded.allocation
      where (existing.has_lines, existing.allocation)
        is distinct from (excluded.has_lines, excluded.allocation)
  )
  delete from public.club_event_budgets existing where existing.club_id = p_club
    and not exists (select 1 from source where source.event_id = existing.event_id);

  with source as materialized (
    select public.phase_b_id(e.payload -> 'id') as event_id, public.phase_b_id(l.payload -> 'id') as id, l.ordinal, l.payload
    from public.phase_b_rows(p_state -> 'events') e
    cross join lateral public.phase_b_rows(e.payload -> 'budgetItems') l
  ), merged as (
    insert into public.club_event_budget_lines as existing(club_id, event_id, id, ordinal, payload)
    select p_club, event_id, id, ordinal, payload from source
    on conflict (club_id, event_id, id) do update set
      ordinal = excluded.ordinal, payload = excluded.payload
      where (existing.ordinal, existing.payload)
        is distinct from (excluded.ordinal, excluded.payload)
  )
  delete from public.club_event_budget_lines existing where existing.club_id = p_club
    and not exists (select 1 from source where source.event_id = existing.event_id and source.id = existing.id);

  with source as materialized (
    select public.phase_b_id(f.payload -> 'eventId') as legacy_event_id, e.id as event_id, f.ordinal, f.payload
    from public.phase_b_rows(p_state -> 'funding') f
    left join public.club_events e on e.club_id = p_club and e.id = public.phase_b_id(f.payload -> 'eventId')
  ), merged as (
    insert into public.club_legacy_event_funding as existing(club_id, legacy_event_id, event_id, ordinal, payload)
    select p_club, legacy_event_id, event_id, ordinal, payload from source
    on conflict (club_id, legacy_event_id) do update set
      event_id = excluded.event_id, ordinal = excluded.ordinal, payload = excluded.payload
      where (existing.event_id, existing.ordinal, existing.payload)
        is distinct from (excluded.event_id, excluded.ordinal, excluded.payload)
  )
  delete from public.club_legacy_event_funding existing where existing.club_id = p_club
    and not exists (select 1 from source where source.legacy_event_id = existing.legacy_event_id);

  with source as materialized (
    select public.phase_b_id(t.payload -> 'id') as id, e.id as event_id, p.person_id as owner_id, t.ordinal,
      case when h.has_dependencies then t.payload - 'dependsOn' else t.payload end as payload, h.has_dependencies
    from public.phase_b_rows(p_state -> 'nodes') t
    cross join lateral (select coalesce(jsonb_typeof(t.payload -> 'dependsOn') = 'array', false) as has_dependencies) h
    left join public.club_events e on e.club_id = p_club and e.id = public.phase_b_id(t.payload -> 'eventId')
    left join public.club_entity_people p on p.club_id = p_club and p.person_id = public.phase_b_id(t.payload -> 'ownerId')
  ), merged as (
    insert into public.club_tasks as existing(club_id, id, event_id, owner_id, ordinal, payload, has_dependencies)
    select p_club, id, event_id, owner_id, ordinal, payload, has_dependencies from source
    on conflict (club_id, id) do update set
      event_id = excluded.event_id, owner_id = excluded.owner_id, ordinal = excluded.ordinal, payload = excluded.payload, has_dependencies = excluded.has_dependencies
      where (existing.event_id, existing.owner_id, existing.ordinal, existing.payload, existing.has_dependencies)
        is distinct from (excluded.event_id, excluded.owner_id, excluded.ordinal, excluded.payload, excluded.has_dependencies)
  )
  delete from public.club_tasks existing where existing.club_id = p_club
    and not exists (select 1 from source where source.id = existing.id);

  with source as materialized (
    select public.phase_b_id(t.payload -> 'id') as task_id, d.ordinal, r.id as required_task_id, d.payload as reference
    from public.phase_b_rows(p_state -> 'nodes') t
    cross join lateral public.phase_b_rows(t.payload -> 'dependsOn') d
    left join public.club_tasks r on r.club_id = p_club and r.id = public.phase_b_id(d.payload)
  ), merged as (
    insert into public.club_task_dependencies as existing(club_id, task_id, ordinal, required_task_id, reference)
    select p_club, task_id, ordinal, required_task_id, reference from source
    on conflict (club_id, task_id, ordinal) do update set
      required_task_id = excluded.required_task_id, reference = excluded.reference
      where (existing.required_task_id, existing.reference)
        is distinct from (excluded.required_task_id, excluded.reference)
  )
  delete from public.club_task_dependencies existing where existing.club_id = p_club
    and not exists (select 1 from source where source.task_id = existing.task_id and source.ordinal = existing.ordinal);

  with source as materialized (
    select public.phase_b_id(n.payload -> 'id') as id, p.person_id as recipient_id, t.id as task_id, n.ordinal, n.payload
    from public.phase_b_rows(p_state -> 'notifications') n
    left join public.club_entity_people p on p.club_id = p_club and p.person_id = public.phase_b_id(n.payload -> 'recipientId')
    left join public.club_tasks t on t.club_id = p_club and t.id = public.phase_b_id(n.payload -> 'nodeId')
  ), merged as (
    insert into public.club_notifications as existing(club_id, id, recipient_id, task_id, ordinal, payload)
    select p_club, id, recipient_id, task_id, ordinal, payload from source
    on conflict (club_id, id) do update set
      recipient_id = excluded.recipient_id, task_id = excluded.task_id, ordinal = excluded.ordinal, payload = excluded.payload
      where (existing.recipient_id, existing.task_id, existing.ordinal, existing.payload)
        is distinct from (excluded.recipient_id, excluded.task_id, excluded.ordinal, excluded.payload)
  )
  delete from public.club_notifications existing where existing.club_id = p_club
    and not exists (select 1 from source where source.id = existing.id);
end;
$$;

create function public.project_club_phase_b(p_club uuid, p_version bigint, p_state jsonb, p_operation text)
returns boolean language plpgsql set search_path = '' as $$
declare
  prior public.club_phase_b_projection%rowtype;
  available text[] := public.phase_b_collections(p_state);
  reasons text[] := public.phase_b_identity_holds(p_state);
  projected boolean := false;
begin
  select * into strict prior from public.club_phase_b_projection p where p.club_id = p_club;

  if cardinality(reasons) = 0 then
    begin
      perform public.phase_b_store_entities(p_club, p_state);
      if public.phase_b_restore_entities(p_club, public.phase_b_base_state(p_state), available) is distinct from p_state
      then raise exception using errcode = 'PB001', message = 'Phase B round trip differs from the source'; end if;
      reasons := public.phase_b_relation_holds(p_club);
      projected := true;
    exception
      when sqlstate 'PB001' then reasons := array['shadow_mismatch'];
      when data_exception or integrity_constraint_violation then reasons := array['projection_rejected_' || sqlstate];
    end;
  end if;

  update public.club_phase_b_projection p
  set checked_version = p_version, checked_at = now(), hold_reasons = reasons,
    source_version = case when projected then p_version else prior.source_version end,
    collections = case when projected then available else prior.collections end
  where p.club_id = p_club;

  if p_operation = 'enable' or prior.hold_reasons is distinct from reasons then
    insert into public.club_phase_b_checks(club_id, checked_version, operation, hold_reasons)
    values (p_club, p_version, p_operation, reasons);
  end if;
  return projected and cardinality(reasons) = 0;
end;
$$;

-- All versioned writers pass through this trigger, including Preview reset and Playbook publication.
create function public.sync_club_phase_b()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.club_phase_b_projection p where p.club_id = new.id and p.enabled)
    or (old.state is not distinct from new.state and old.version = new.version)
  then return new; end if;

  -- Settings and other modules can advance the club version without changing entity rows.
  if (old.state -> 'people', old.state -> 'events', old.state -> 'nodes', old.state -> 'funding',
      old.state -> 'notifications', old.state #> '{org,workflowTemplates}')
    is not distinct from
     (new.state -> 'people', new.state -> 'events', new.state -> 'nodes', new.state -> 'funding',
      new.state -> 'notifications', new.state #> '{org,workflowTemplates}') then
    update public.club_phase_b_projection p
    set checked_version = new.version, source_version = new.version, checked_at = now()
    where p.club_id = new.id and p.source_version = old.version and p.checked_version = old.version and cardinality(p.hold_reasons) = 0;
    if found then return new; end if;
  end if;

  perform public.project_club_phase_b(new.id, new.version, new.state, 'sync');
  return new;
end;
$$;

create trigger club_phase_b_projection_write after update of state, version on public.clubs
for each row execute function public.sync_club_phase_b();

create function public.enable_club_phase_b(p_club uuid, p_expected_version bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  current_state jsonb;
begin
  select c.state into current_state from public.clubs c where c.id = p_club and c.version = p_expected_version for update;
  if not found then return false; end if;

  insert into public.club_phase_b_projection as p(club_id) values (p_club)
  on conflict (club_id) do update set enabled = true;
  return public.project_club_phase_b(p_club, p_expected_version, current_state, 'enable');
end;
$$;

create function public.disable_club_phase_b(p_club uuid, p_expected_version bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.clubs c where c.id = p_club and c.version = p_expected_version for update;
  if not found then return false; end if;

  update public.club_phase_b_projection set enabled = false where club_id = p_club and enabled;
  if found then
    insert into public.club_phase_b_checks(club_id, checked_version, operation, hold_reasons)
    values (p_club, p_expected_version, 'disable', '{}');
  end if;
  return true;
end;
$$;

-- Diagnostic compose. A dangling reference can be replayed exactly while activation stays on hold.
create function public.restore_club_phase_b(p_club uuid, p_expected_version bigint, p_base jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.phase_b_restore_entities(p.club_id, p_base, p.collections)
  from public.club_phase_b_projection p join public.clubs c on c.id = p.club_id
  where p.club_id = p_club and p.enabled and p.source_version = p_expected_version and c.version = p_expected_version;
$$;

create function public.club_phase_b_status(p_club uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'enabled', coalesce(p.enabled, false), 'currentVersion', c.version,
    'sourceVersion', p.source_version, 'checkedVersion', p.checked_version, 'checkedAt', p.checked_at,
    'ready', cardinality(checks.reasons) = 0, 'holdReasons', checks.reasons
  )
  from public.clubs c left join public.club_phase_b_projection p on p.club_id = c.id
  cross join lateral (select case
    when p.enabled is not true then array['disabled']
    when p.checked_version is distinct from c.version then array['unchecked_version']
    when cardinality(p.hold_reasons) > 0 then p.hold_reasons
    when p.source_version is distinct from c.version then array['stale_shadow']
    when public.phase_b_restore_entities(c.id, public.phase_b_base_state(c.state), p.collections) is distinct from c.state then array['shadow_mismatch']
    else '{}'::text[]
    end as reasons) checks
  where c.id = p_club;
$$;

alter table public.club_phase_b_projection enable row level security;
alter table public.club_phase_b_checks enable row level security;
alter table public.club_entity_people enable row level security;
alter table public.club_workflow_templates enable row level security;
alter table public.club_workflow_template_versions enable row level security;
alter table public.club_events enable row level security;
alter table public.club_event_budgets enable row level security;
alter table public.club_event_budget_lines enable row level security;
alter table public.club_legacy_event_funding enable row level security;
alter table public.club_tasks enable row level security;
alter table public.club_task_dependencies enable row level security;
alter table public.club_notifications enable row level security;

revoke all on table public.club_phase_b_projection, public.club_phase_b_checks, public.club_entity_people,
  public.club_workflow_templates, public.club_workflow_template_versions, public.club_events,
  public.club_event_budgets, public.club_event_budget_lines, public.club_legacy_event_funding,
  public.club_tasks, public.club_task_dependencies, public.club_notifications
from public, anon, authenticated, service_role;

grant select on table public.club_phase_b_projection, public.club_phase_b_checks, public.club_entity_people,
  public.club_workflow_templates, public.club_workflow_template_versions, public.club_events,
  public.club_event_budgets, public.club_event_budget_lines, public.club_legacy_event_funding,
  public.club_tasks, public.club_task_dependencies, public.club_notifications to service_role;

revoke all on function public.phase_b_rows(jsonb), public.phase_b_id(jsonb), public.phase_b_workflow_version(jsonb),
  public.phase_b_keys_valid(jsonb,text), public.phase_b_collections(jsonb), public.phase_b_base_state(jsonb),
  public.phase_b_restore_entities(uuid,jsonb,text[]), public.phase_b_identity_holds(jsonb), public.phase_b_has_task_cycle(uuid), public.phase_b_relation_holds(uuid),
  public.phase_b_store_entities(uuid,jsonb), public.project_club_phase_b(uuid,bigint,jsonb,text),
  public.sync_club_phase_b(), public.enable_club_phase_b(uuid,bigint), public.disable_club_phase_b(uuid,bigint),
  public.restore_club_phase_b(uuid,bigint,jsonb), public.club_phase_b_status(uuid)
from public, anon, authenticated, service_role;

-- The base-state helper invokes the same pure collection-key selector as the internal writer.
grant execute on function public.phase_b_collections(jsonb), public.phase_b_base_state(jsonb),
  public.enable_club_phase_b(uuid,bigint), public.disable_club_phase_b(uuid,bigint),
  public.restore_club_phase_b(uuid,bigint,jsonb), public.club_phase_b_status(uuid) to service_role;

notify pgrst, 'reload schema';
