-- 돈톡 이메일 백업용 스키마 (Supabase 무료 프로젝트)
-- 1) Authentication > Providers > Email 을 켠다.
-- 2) URL Configuration 의 Redirect URLs 에 https://dontok.vercel.app (배포 도메인)을 추가한다.
-- 3) 아래 SQL을 SQL Editor 에서 한 번 실행한다.
-- 4) Vercel 환경변수에 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY 를 넣고 재배포한다.
--
-- lib/supabase-auth.ts 의 SupabaseLedgerCloud 가 이 테이블을 읽고 쓴다.
-- RLS 가 auth.uid() = id 이므로, 자기 장부 한 줄만 읽고 쓸 수 있다.

create table if not exists public.user_ledgers (
  id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.user_ledgers enable row level security;

drop policy if exists "user_ledgers select own" on public.user_ledgers;
create policy "user_ledgers select own" on public.user_ledgers
  for select using (auth.uid() = id);

drop policy if exists "user_ledgers insert own" on public.user_ledgers;
create policy "user_ledgers insert own" on public.user_ledgers
  for insert with check (auth.uid() = id);

drop policy if exists "user_ledgers update own" on public.user_ledgers;
create policy "user_ledgers update own" on public.user_ledgers
  for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "user_ledgers delete own" on public.user_ledgers;
create policy "user_ledgers delete own" on public.user_ledgers
  for delete using (auth.uid() = id);

create index if not exists user_ledgers_updated_at_idx on public.user_ledgers (updated_at desc);
