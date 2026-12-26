-- Courses group the video lessons on the Resources page. A lesson belongs to at most one course; deleting a course keeps its videos.
create table courses (
  id uuid primary key,
  title text not null check (title <> ''),
  description text,
  level text not null check (level in ('beginner', 'intermediate', 'advanced')),
  status text not null check (status in ('draft', 'published')),
  sort_order integer not null default 0 check (sort_order >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table resources add column course_id uuid references courses(id) on delete set null;

-- Starter groups. A course is shown to the public only once it has a published video.
insert into courses (id, title, description, level, status, sort_order) values
  ('c0000000-0000-4000-8000-000000000001', 'Getting started', 'Trading basics, charts and how to place your first practice trades.', 'beginner', 'published', 10),
  ('c0000000-0000-4000-8000-000000000002', 'Golden Bull Strategy', 'Lessons on the 4HUB strategy.', 'intermediate', 'published', 20),
  ('c0000000-0000-4000-8000-000000000003', 'Risk management', 'Position size, stop losses and protecting your account.', 'beginner', 'published', 30),
  ('c0000000-0000-4000-8000-000000000004', 'Trading psychology', 'Discipline, patience and reviewing your own decisions.', 'intermediate', 'published', 40);
