begin;

create table public.connection_test_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  created_at timestamptz not null default now()
);

alter table public.connection_test_events enable row level security;

revoke all on table public.connection_test_events from public, anon, authenticated;
grant select on table public.connection_test_events to authenticated;
grant insert (title) on table public.connection_test_events to authenticated;

create policy "Read own test events" on public.connection_test_events
  for select to authenticated using ((select auth.uid()) = user_id);

create policy "Create own test events" on public.connection_test_events
  for insert to authenticated with check ((select auth.uid()) = user_id);

commit;
