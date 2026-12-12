-- Storyboards: a storyboard, the plan made from it (shots, skills, gaps) and the
-- per-shot scores entered after a run. Apply once in the Supabase SQL Editor.
-- Until it is applied, the Storyboards page keeps its data in the browser.

create table if not exists public.storyboards (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  source_text text,
  source_file_name text,
  plan jsonb not null,
  results jsonb not null default '{}'::jsonb,
  planner_tokens integer,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists storyboards_created_at_idx on public.storyboards (created_at desc);

alter table public.storyboards enable row level security;

-- Same rule as the rest of the dashboard: any approved member can read and change them.
drop policy if exists "members manage storyboards" on public.storyboards;
create policy "members manage storyboards" on public.storyboards
  for all to authenticated
  using (exists (select 1 from public.dashboard_members m where m.user_id = auth.uid()))
  with check (exists (select 1 from public.dashboard_members m where m.user_id = auth.uid()));

grant select, insert, update on public.storyboards to authenticated;
