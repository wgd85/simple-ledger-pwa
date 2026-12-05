-- 참고용 스키마 — Supabase 무료 프로젝트에 그대로 붙여 넣으면
-- lib/storage-adapter.ts 의 SupabaseAdapter(기본 LocalStorage 대체)가 동작한다.
--
-- 주의: 아래 정책은 "기기별 id 한 줄"만 다루는 MVP용이다.
-- anon 키를 가진 사람은 누구나 테이블을 읽을 수 있으므로, 실제 사용자 데이터를
-- 여러 명이 함께 쓰려면 Supabase Auth를 켜고 auth.uid() 기준으로 정책을 좁혀야 한다.

create table if not exists public.ledgers (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.ledgers enable row level security;

drop policy if exists "ledger read" on public.ledgers;
create policy "ledger read" on public.ledgers
  for select using (true);

drop policy if exists "ledger insert" on public.ledgers;
create policy "ledger insert" on public.ledgers
  for insert with check (true);

drop policy if exists "ledger update" on public.ledgers;
create policy "ledger update" on public.ledgers
  for update using (true) with check (true);

-- 저장은 POST upsert(prefer: resolution=merge-duplicates)로 하므로
-- insert/update 두 정책이 모두 필요하다.

create index if not exists ledgers_updated_at_idx on public.ledgers (updated_at desc);
