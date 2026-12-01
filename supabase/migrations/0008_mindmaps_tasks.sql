-- Mind maps ("Mindmapy") and the task board ("Úlohy") in the admin.
-- Safe to run more than once, on a database that ran 0001–0005.

-- A mind map is saved whole: its nodes are one jsonb array, written by the editor on every change.
create table if not exists mindmaps (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  -- [{ "id": text, "parent": text|null, "text": text, "x": number, "y": number, "color": text|null }]
  nodes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists mindmaps_updated_idx on mindmaps (updated_at desc);
alter table mindmaps enable row level security;

-- People that tasks are assigned to. They need no admin login; the name is enough.
create table if not exists team_members (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text,
  created_at timestamptz not null default now()
);
alter table team_members enable row level security;

do $$ begin
  create type task_status as enum ('todo', 'doing', 'review', 'done');
exception when duplicate_object then null; end $$;

do $$ begin
  create type task_priority as enum ('low', 'normal', 'high');
exception when duplicate_object then null; end $$;

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  status task_status not null default 'todo',
  priority task_priority not null default 'normal',
  assignee_id uuid references team_members (id) on delete set null,
  due_date date,
  -- Order inside a column, smallest on top.
  position double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists tasks_status_position_idx on tasks (status, position);
create index if not exists tasks_assignee_idx on tasks (assignee_id);
alter table tasks enable row level security;
