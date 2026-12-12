-- Preview 24 Phase C. Record the school, campus and exact source revisions a club has explicitly adopted.
-- Existing clubs and both scheduling paths keep their current behavior. The catalog reader reads metadata and source artifacts.
create table public.school_campuses (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete restrict,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  name text not null check (char_length(btrim(name)) between 1 and 200),
  timezone text not null check (char_length(timezone) between 1 and 64),
  source_url text not null check (source_url like 'https://%'),
  unique (school_id, slug),
  unique (school_id, id)
);

create table public.academic_calendar_revisions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null,
  campus_id uuid not null,
  revision text not null check (revision ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  checked_on date not null,
  covered_from date not null,
  covered_through date not null check (covered_through >= covered_from),
  provenance jsonb not null check (
    jsonb_typeof(provenance) = 'object' and provenance ? 'reference'
    and jsonb_typeof(provenance -> 'reference') = 'string'
    and char_length(btrim(provenance ->> 'reference')) between 1 and 400
  ),
  sources jsonb not null check (jsonb_typeof(sources) = 'array' and sources <> '[]'::jsonb),
  calendar jsonb not null check (
    jsonb_typeof(calendar) = 'object'
    and calendar ?& array['terms', 'finals', 'breaks', 'holidays']
    and jsonb_typeof(calendar -> 'terms') = 'array'
    and jsonb_typeof(calendar -> 'finals') = 'array'
    and jsonb_typeof(calendar -> 'breaks') = 'array'
    and jsonb_typeof(calendar -> 'holidays') = 'object'
  ),
  recorded_at timestamptz not null default now(),
  foreign key (school_id, campus_id) references public.school_campuses(school_id, id) on delete restrict,
  unique (school_id, campus_id, revision),
  unique (school_id, campus_id, id)
);

create table public.school_rule_pack_revisions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null,
  campus_id uuid not null,
  revision text not null check (revision ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  checked_on date not null,
  effective_from date,
  effective_through date check (
    effective_through is null or (effective_from is not null and effective_through >= effective_from)
  ),
  provenance jsonb not null check (
    jsonb_typeof(provenance) = 'object' and provenance ? 'reference'
    and jsonb_typeof(provenance -> 'reference') = 'string'
    and char_length(btrim(provenance ->> 'reference')) between 1 and 400
  ),
  sources jsonb not null check (jsonb_typeof(sources) = 'array' and sources <> '[]'::jsonb),
  rules jsonb not null check (jsonb_typeof(rules) = 'array' and rules <> '[]'::jsonb),
  recorded_at timestamptz not null default now(),
  foreign key (school_id, campus_id) references public.school_campuses(school_id, id) on delete restrict,
  unique (school_id, campus_id, revision),
  unique (school_id, campus_id, id)
);

comment on column public.academic_calendar_revisions.covered_from is 'First day covered by the recorded scheduling data.';
comment on column public.school_rule_pack_revisions.effective_from is 'Optional source-verified policy effective start. Null preserves unknown or mixed effective dates.';

create table public.club_school_catalog_bindings (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  school_id uuid not null,
  campus_id uuid not null,
  calendar_revision_id uuid not null,
  rule_pack_revision_id uuid not null,
  evidence_ref text not null check (char_length(btrim(evidence_ref)) between 1 and 400),
  bound_at timestamptz not null default clock_timestamp(),
  foreign key (school_id, campus_id) references public.school_campuses(school_id, id) on delete restrict,
  foreign key (school_id, campus_id, calendar_revision_id)
    references public.academic_calendar_revisions(school_id, campus_id, id) on delete restrict,
  foreign key (school_id, campus_id, rule_pack_revision_id)
    references public.school_rule_pack_revisions(school_id, campus_id, id) on delete restrict,
  unique (club_id, school_id, id)
);

create index club_school_catalog_bindings_history on public.club_school_catalog_bindings(club_id, bound_at desc, id);

alter table public.clubs
  add column school_catalog_binding_id uuid,
  add constraint clubs_catalog_binding_requires_school check (school_catalog_binding_id is null or school_id is not null),
  add constraint clubs_catalog_binding_in_same_club foreign key (id, school_id, school_catalog_binding_id)
    references public.club_school_catalog_bindings(club_id, school_id, id);

alter table public.school_campuses enable row level security;
alter table public.academic_calendar_revisions enable row level security;
alter table public.school_rule_pack_revisions enable row level security;
alter table public.club_school_catalog_bindings enable row level security;

revoke all on public.school_campuses, public.academic_calendar_revisions, public.school_rule_pack_revisions,
  public.club_school_catalog_bindings from public, anon, authenticated, service_role;
grant select, insert on public.school_campuses, public.academic_calendar_revisions, public.school_rule_pack_revisions to service_role;
grant select on public.club_school_catalog_bindings to service_role;

-- Use explicit policies so the role's grants are also usable in environments without BYPASSRLS.
create policy catalog_service_campuses on public.school_campuses for all to service_role using (true) with check (true);
create policy catalog_service_calendars on public.academic_calendar_revisions for all to service_role using (true) with check (true);
create policy catalog_service_packs on public.school_rule_pack_revisions for all to service_role using (true) with check (true);
create policy catalog_service_bindings on public.club_school_catalog_bindings for select to service_role using (true);

create function public.prevent_school_catalog_rewrite()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = '55000', message = 'Publish a new catalog revision instead of changing an immutable revision.';
end;
$$;

revoke all on function public.prevent_school_catalog_rewrite() from public, anon, authenticated, service_role;

create trigger academic_calendar_revisions_immutable before update or delete or truncate on public.academic_calendar_revisions
  for each statement execute function public.prevent_school_catalog_rewrite();
create trigger school_rule_pack_revisions_immutable before update or delete or truncate on public.school_rule_pack_revisions
  for each statement execute function public.prevent_school_catalog_rewrite();

-- A deliberate operator action. Keep the evidence for the binding and retain older bindings on revision changes.
create function public.bind_club_school_catalog(
  p_club uuid, p_school uuid, p_campus uuid, p_calendar uuid, p_rule_pack uuid, p_evidence text
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  existing_school uuid;
  existing_binding uuid;
  next_binding uuid;
begin
  if p_evidence is null or char_length(btrim(p_evidence)) not between 1 and 400 then
    raise exception using errcode = '22023', message = 'Provide a reference confirming the club campus and revisions.';
  end if;

  select c.school_id, c.school_catalog_binding_id into existing_school, existing_binding
    from public.clubs c where c.id = p_club for update;
  if not found then
    raise exception using errcode = '23503', message = 'The club does not exist.';
  end if;
  if existing_school is not null and existing_school is distinct from p_school then
    raise exception using errcode = '23514', message = 'The club already belongs to another school.';
  end if;
  if exists (select 1 from public.club_school_catalog_bindings b
      where b.id = existing_binding and b.campus_id = p_campus
        and b.calendar_revision_id = p_calendar and b.rule_pack_revision_id = p_rule_pack) then
    return existing_binding;
  end if;

  insert into public.club_school_catalog_bindings (club_id, school_id, campus_id, calendar_revision_id, rule_pack_revision_id, evidence_ref)
    values (p_club, p_school, p_campus, p_calendar, p_rule_pack, btrim(p_evidence)) returning id into next_binding;
  update public.clubs set school_id = p_school, school_catalog_binding_id = next_binding where id = p_club;
  return next_binding;
end;
$$;

-- Check the account's club and current seat within the same read. A candidate can read the catalog to complete their handoff.
-- Return null for a non-member or former seat, and only public catalog content for an authorized seat.
create function public.read_club_school_catalog(p_user uuid, p_club uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when b.id is null then jsonb_build_object('status', 'unbound')
    else jsonb_build_object(
      'status', 'bound',
      'bindingId', b.id,
      'boundAt', b.bound_at,
      'school', jsonb_build_object('id', s.id, 'slug', s.slug, 'name', s.name),
      'campus', jsonb_build_object('id', campus.id, 'slug', campus.slug, 'name', campus.name,
        'timezone', campus.timezone, 'sourceUrl', campus.source_url),
      'calendar', jsonb_build_object('id', cal.id, 'revision', cal.revision, 'checkedOn', cal.checked_on,
        'coveredFrom', cal.covered_from, 'coveredThrough', cal.covered_through,
        'provenance', cal.provenance, 'sources', cal.sources, 'data', cal.calendar),
      'rulePack', jsonb_build_object('id', pack.id, 'revision', pack.revision, 'checkedOn', pack.checked_on,
        'effectiveFrom', pack.effective_from, 'effectiveThrough', pack.effective_through,
        'provenance', pack.provenance, 'sources', pack.sources, 'rules', pack.rules)
    ) end
  from public.club_members m
  join public.clubs c on c.id = m.club_id
  left join public.club_school_catalog_bindings b on b.id = c.school_catalog_binding_id
  left join public.schools s on s.id = b.school_id
  left join public.school_campuses campus on campus.id = b.campus_id
  left join public.academic_calendar_revisions cal on cal.id = b.calendar_revision_id
  left join public.school_rule_pack_revisions pack on pack.id = b.rule_pack_revision_id
  where m.user_id = p_user and m.club_id = p_club
    and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(c.state -> 'people') = 'array'
        then c.state -> 'people' else '[]'::jsonb end) as person(value)
      where person.value ->> 'id' = m.person_id and nullif(person.value ->> 'leftOn', '') is null
    );
$$;

revoke all on function public.bind_club_school_catalog(uuid, uuid, uuid, uuid, uuid, text),
  public.read_club_school_catalog(uuid, uuid) from public, anon, authenticated;
grant execute on function public.bind_club_school_catalog(uuid, uuid, uuid, uuid, uuid, text),
  public.read_club_school_catalog(uuid, uuid) to service_role;

-- The initial records preserve the bundled Preview 24 data and its source verification dates.
-- No club is attached here. A school's homepage or a browser's display label cannot confirm a club campus.
insert into public.schools (slug, name, timezone)
  values ('asu', 'Arizona State University', 'America/Phoenix') on conflict (slug) do nothing;

insert into public.school_campuses (school_id, slug, name, timezone, source_url)
  select id, 'tempe', 'Tempe', 'America/Phoenix', 'https://campus.asu.edu/tempe'
  from public.schools where slug = 'asu';

insert into public.academic_calendar_revisions
  (school_id, campus_id, revision, checked_on, covered_from, covered_through, provenance, sources, calendar)
select campus.school_id, campus.id, 'preview24-calendar-2026-10-27', '2026-10-27', '2026-08-20', '2028-05-06',
  jsonb_build_object('reference', 'src/engine/calendar.ts', 'commit', 'c642d33e38e43efdc871a02646db9a5e77c7adbd', 'kind', 'bundled-release',
    'futureDates', 'Spring 2028 is projected in this release.'),
  $calendar_sources$
[
  {
    "label": "ASU holiday schedule (2027 and 2028 columns)",
    "url": "https://cfo.asu.edu/holiday-schedule"
  },
  {
    "label": "ASU academic calendar (Registrar): Fall 2026 to Fall 2027",
    "url": "https://registrar.asu.edu/academic-calendar"
  },
  {
    "label": "ASU Registrar projected dates: Spring 2028 (not final)",
    "url": "https://registrar.asu.edu/projected-dates-future-semesters"
  }
]
$calendar_sources$::jsonb,
  $calendar_snapshot$
{
  "terms": [
    {
      "from": "2026-08-20",
      "to": "2026-12-12",
      "label": "Fall 2026"
    },
    {
      "from": "2027-01-11",
      "to": "2027-05-08",
      "label": "Spring 2027"
    },
    {
      "from": "2027-08-19",
      "to": "2027-12-11",
      "label": "Fall 2027"
    },
    {
      "from": "2028-01-10",
      "to": "2028-05-06",
      "label": "Spring 2028 (projected)"
    }
  ],
  "finals": [
    {
      "from": "2026-12-07",
      "to": "2026-12-12",
      "label": "Fall 2026 final exams"
    },
    {
      "from": "2027-05-03",
      "to": "2027-05-08",
      "label": "Spring 2027 final exams"
    },
    {
      "from": "2027-12-06",
      "to": "2027-12-11",
      "label": "Fall 2027 final exams"
    },
    {
      "from": "2028-05-01",
      "to": "2028-05-06",
      "label": "Spring 2028 final exams (projected)"
    }
  ],
  "breaks": [
    {
      "from": "2026-10-10",
      "to": "2026-10-13",
      "label": "Fall break"
    },
    {
      "from": "2027-03-07",
      "to": "2027-03-14",
      "label": "Spring break"
    },
    {
      "from": "2027-10-09",
      "to": "2027-10-12",
      "label": "Fall break"
    },
    {
      "from": "2028-03-05",
      "to": "2028-03-12",
      "label": "Spring break (projected)"
    }
  ],
  "holidays": {
    "2026-01-01": "New Year's Day",
    "2026-01-19": "Martin Luther King Jr. Day",
    "2026-05-25": "Memorial Day",
    "2026-07-03": "Independence Day (observed)",
    "2026-09-07": "Labor Day",
    "2026-11-11": "Veterans Day",
    "2026-11-26": "Thanksgiving",
    "2026-11-27": "Thanksgiving",
    "2026-12-24": "Winter break (university closed)",
    "2026-12-25": "Winter break (university closed)",
    "2027-01-01": "New Year's Day",
    "2027-01-18": "Martin Luther King Jr. Day",
    "2027-05-31": "Memorial Day",
    "2027-07-05": "Independence Day (observed)",
    "2027-09-06": "Labor Day",
    "2027-11-11": "Veterans Day",
    "2027-11-25": "Thanksgiving",
    "2027-11-26": "Thanksgiving",
    "2027-12-24": "Winter break (university closed)",
    "2027-12-27": "Winter break (university closed)",
    "2027-12-31": "New Year's Day (observed)",
    "2028-01-17": "Martin Luther King Jr. Day",
    "2028-05-29": "Memorial Day",
    "2028-07-04": "Independence Day",
    "2028-09-04": "Labor Day",
    "2028-11-10": "Veterans Day (observed)",
    "2028-11-23": "Thanksgiving",
    "2028-11-24": "Thanksgiving",
    "2028-12-25": "Winter break (university closed)",
    "2028-12-26": "Winter break (university closed)"
  }
}
$calendar_snapshot$::jsonb
from public.school_campuses campus join public.schools s on s.id = campus.school_id
where s.slug = 'asu' and campus.slug = 'tempe';

-- The sources have mixed policy dates. Preserve their exact citations without assigning a policy-wide start or expiration.
insert into public.school_rule_pack_revisions
  (school_id, campus_id, revision, checked_on, provenance, sources, rules)
select campus.school_id, campus.id, 'preview24-rules-2026-10-23', '2026-10-23',
  jsonb_build_object('reference', 'src/data/rules.ts', 'commit', 'c642d33e38e43efdc871a02646db9a5e77c7adbd', 'kind', 'bundled-release',
    'companion', 'docs/RULES.md'),
  $rule_sources$
[
  {
    "label": "Event Registry guidelines",
    "url": "https://eventreg.asu.edu/about-registry/event-guidelines"
  },
  {
    "label": "Student Organization Handbook 2025–26",
    "url": "https://eoss.asu.edu/sites/default/files/2025-04/ASU%20Student%20Organization%20-%2025_26%20Handbook.pdf"
  },
  {
    "label": "Submit a Space Request",
    "url": "https://eoss.asu.edu/student-unions/submit-a-space-request"
  },
  {
    "label": "Catering and Food FAQ (2023, recheck)",
    "url": "https://eoss.asu.edu/sites/default/files/2023-09/FAQ%20-%20Catering%20and%20Food%20Guidelines%202.pdf"
  },
  {
    "label": "USG Spending Guidelines",
    "url": "https://www.asuusgt.org/spending-guidelines"
  },
  {
    "label": "USG Funding Rules",
    "url": "https://www.asuusgt.org/funding-rules"
  }
]
$rule_sources$::jsonb,
  $rule_snapshot$
[
  {
    "id": "R01",
    "category": "venue",
    "short": "Register events in Event Registry",
    "timing": "30 days",
    "text": "In-person events on university property, and off-campus events that use university funds or student fees, must be registered in Event Registry.",
    "limit": "At least 14 days (Event Registry page); 30 days (Handbook)",
    "sources": [
      {
        "label": "Event Registry guidelines",
        "url": "https://eventreg.asu.edu/about-registry/event-guidelines"
      },
      {
        "label": "Student Organization Handbook 2025–26",
        "url": "https://eoss.asu.edu/sites/default/files/2025-04/ASU%20Student%20Organization%20-%2025_26%20Handbook.pdf"
      }
    ],
    "checkedOn": "2026-10-23",
    "note": "Two sources disagree. Platypus uses the stricter 30 days."
  },
  {
    "id": "R02",
    "category": "compliance",
    "short": "Advisor attends; 250+ people needs a university rep",
    "text": "Student-organization events need the advisor present. Public events or events over 250 people need a university representative present throughout.",
    "limit": "—",
    "sources": [
      {
        "label": "Event Registry guidelines",
        "url": "https://eventreg.asu.edu/about-registry/event-guidelines"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R03",
    "category": "venue",
    "short": "Book union rooms in Mazevo (up to three officers)",
    "timing": "16 days",
    "text": "Student union spaces are booked in Mazevo; up to three elected officers per organization can hold an account.",
    "limit": "At least 16 days; outdoor tabling 3 business days; complex setups 2 weeks",
    "sources": [
      {
        "label": "Submit a Space Request",
        "url": "https://eoss.asu.edu/student-unions/submit-a-space-request"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R04",
    "category": "venue",
    "short": "Add the RITM number to the room request",
    "timing": "14 days",
    "text": "The space request must include the event's RITM number from Event Registry.",
    "limit": "At least 14 days before, or the booking may be canceled with a fee",
    "sources": [
      {
        "label": "Submit a Space Request",
        "url": "https://eoss.asu.edu/student-unions/submit-a-space-request"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R05",
    "category": "food",
    "short": "Union venues use Sun Devil Dining only",
    "timing": "2 weeks",
    "text": "Memorial Union, Student Pavilion and similar venues use Aramark / Sun Devil Dining exclusively for food.",
    "limit": "Arrange at least 2 weeks ahead",
    "sources": [
      {
        "label": "Student Organization Handbook 2025–26",
        "url": "https://eoss.asu.edu/sites/default/files/2025-04/ASU%20Student%20Organization%20-%2025_26%20Handbook.pdf"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R06",
    "category": "food",
    "short": "Outside caterer: Food Exception Request and insurance",
    "timing": "14 days",
    "text": "Outside caterers need a Food Exception Request plus the vendor's proof of insurance.",
    "limit": "14 days before",
    "sources": [
      {
        "label": "Student Organization Handbook 2025–26",
        "url": "https://eoss.asu.edu/sites/default/files/2025-04/ASU%20Student%20Organization%20-%2025_26%20Handbook.pdf"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R07",
    "category": "food",
    "short": "Food made on site needs an $85 permit",
    "timing": "7 business days",
    "text": "Food prepared on site needs a temporary food permit ($85).",
    "limit": "At least 7 business days",
    "sources": [
      {
        "label": "Catering and Food FAQ (2023, recheck)",
        "url": "https://eoss.asu.edu/sites/default/files/2023-09/FAQ%20-%20Catering%20and%20Food%20Guidelines%202.pdf"
      }
    ],
    "checkedOn": "2026-10-23",
    "note": "Source is an undated FAQ posted in 2023; applications go to the ASU Food Safety & Health Manager, and the vendor usually pays the fee."
  },
  {
    "id": "R08",
    "category": "food",
    "short": "No homemade food",
    "text": "Homemade food may not be served.",
    "limit": "—",
    "sources": [
      {
        "label": "Student Organization Handbook 2025–26",
        "url": "https://eoss.asu.edu/sites/default/files/2025-04/ASU%20Student%20Organization%20-%2025_26%20Handbook.pdf"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R09",
    "category": "money",
    "short": "USG food and service requests",
    "timing": "10 business days",
    "text": "USG food and service requests (rentals, setup, lighting).",
    "limit": "10 business days before",
    "sources": [
      {
        "label": "USG Spending Guidelines",
        "url": "https://www.asuusgt.org/spending-guidelines"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R10",
    "category": "money",
    "short": "USG speaker requests need a signed SAP",
    "timing": "14 business days",
    "text": "USG guest speaker or performer requests need a signed SAP agreement.",
    "limit": "14 business days before",
    "sources": [
      {
        "label": "USG Spending Guidelines",
        "url": "https://www.asuusgt.org/spending-guidelines"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R11",
    "category": "money",
    "short": "USG purchases: flyer, purpose, $999 reimbursement cap",
    "text": "USG purchase requests need the event flyer and a public-purpose statement. Invoices are addressed to ASU, reimbursements are capped at $999, Amazon purchases may not be reimbursed, and checks arrive in about 3 weeks.",
    "limit": "—",
    "sources": [
      {
        "label": "USG Spending Guidelines",
        "url": "https://www.asuusgt.org/spending-guidelines"
      }
    ],
    "checkedOn": "2026-10-23",
    "note": "On the USG page the $999 sentence follows the Amazon sentence, so it may apply only to Amazon purchases. Platypus warns at $999 to be safe."
  },
  {
    "id": "R12",
    "category": "money",
    "short": "Meals $25+ per person: form and attendance list",
    "text": "Meals at $25 or more per person need a Business Meals Form and an attendance list.",
    "limit": "—",
    "sources": [
      {
        "label": "USG Funding Rules",
        "url": "https://www.asuusgt.org/funding-rules"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R13",
    "category": "venue",
    "short": "No events during final exams",
    "text": "No events during final exams.",
    "limit": "—",
    "sources": [
      {
        "label": "Student Organization Handbook 2025–26",
        "url": "https://eoss.asu.edu/sites/default/files/2025-04/ASU%20Student%20Organization%20-%2025_26%20Handbook.pdf"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R14",
    "category": "compliance",
    "short": "Officers should not sign binding contracts",
    "text": "Student officers should avoid signing legally binding contracts.",
    "limit": "—",
    "sources": [
      {
        "label": "Student Organization Handbook 2025–26",
        "url": "https://eoss.asu.edu/sites/default/files/2025-04/ASU%20Student%20Organization%20-%2025_26%20Handbook.pdf"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R15",
    "category": "compliance",
    "short": "No raffles; free equal-chance drawings are fine",
    "text": "ASU cannot run raffles. Free ticket drawings where everyone has an equal chance are allowed.",
    "limit": "—",
    "sources": [
      {
        "label": "Student Organization Handbook 2025–26",
        "url": "https://eoss.asu.edu/sites/default/files/2025-04/ASU%20Student%20Organization%20-%2025_26%20Handbook.pdf"
      }
    ],
    "checkedOn": "2026-10-23"
  },
  {
    "id": "R16",
    "category": "transition",
    "short": "Officer transition checklist; re-register every spring",
    "timing": "Spring",
    "text": "Officer transition: contact the advisor; new officers complete training and read the handbook and constitution; tell the Campus Liaisons; update Sun Devil Central and bank access; re-register every spring.",
    "limit": "Spring",
    "sources": [
      {
        "label": "Student Organization Handbook 2025–26",
        "url": "https://eoss.asu.edu/sites/default/files/2025-04/ASU%20Student%20Organization%20-%2025_26%20Handbook.pdf"
      }
    ],
    "checkedOn": "2026-10-23"
  }
]
$rule_snapshot$::jsonb
from public.school_campuses campus join public.schools s on s.id = campus.school_id
where s.slug = 'asu' and campus.slug = 'tempe';
