-- Complementos do stub Supabase (supabase/tests/00_supabase_stub.sql) para a
-- stack E2E: role de login do PostgREST, colunas/tabelas usadas pelo
-- mini-GoTrue do gateway (e2e/stack/gateway.mjs). SOMENTE PARA TESTES.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    create role authenticator login noinherit;
  end if;
end $$;
grant anon, authenticated, service_role to authenticator;

-- Como no Supabase: service_role enxerga o schema public inteiro
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on functions to service_role;

alter table auth.users add column if not exists banned_until timestamptz;
alter table auth.users add column if not exists last_sign_in_at timestamptz;

create table if not exists auth.sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists auth.refresh_tokens (
  token      text primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references auth.sessions (id) on delete cascade,
  revoked    boolean not null default false,
  created_at timestamptz not null default now()
);

-- Nada do schema auth é acessível pelos papéis da API (exceto as funções do stub)
revoke all on all tables in schema auth from anon, authenticated, service_role;
