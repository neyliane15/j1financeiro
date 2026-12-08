-- =====================================================================
-- J1 Financeiro — 0001_core.sql
-- Extensões, enums, empresas (companies), perfis (profiles), helpers de
-- autorização e RLS básico. Ver docs/CONTRATO.md.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Enums (todos os enums do contrato, inclusive os usados em 0003/0004)
-- ---------------------------------------------------------------------
create type public.user_role as enum ('admin', 'company_admin', 'company_user');
create type public.category_type as enum ('receita', 'despesa');
create type public.dre_group as enum (
  'receita_bruta',
  'deducoes',
  'custos',
  'despesas_operacionais',
  'receitas_financeiras',
  'despesas_financeiras',
  'impostos'
);
create type public.cash_type as enum ('entrada', 'saida');
create type public.budget_status as enum ('orcado', 'comprado', 'cancelado');

-- ---------------------------------------------------------------------
-- "Hoje" no fuso do Brasil. O banco do Supabase roda em UTC: usar
-- current_date faria uma conta que vence hoje aparecer como "vencida"
-- a partir das 21h (horário de Brasília) e os defaults de data
-- gravarem o dia seguinte. Use SEMPRE public.today_br() no lugar de
-- current_date (defaults, views de status, RPCs).
-- ---------------------------------------------------------------------
create or replace function public.today_br()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'America/Sao_Paulo')::date;
$$;

revoke all on function public.today_br() from public, anon;
grant execute on function public.today_br() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- companies
-- ---------------------------------------------------------------------
create table public.companies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  document    text,            -- CNPJ
  email       text,
  phone       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- profiles (1:1 com auth.users)
-- company_id é null somente para admin (ou para usuário recém-criado
-- ainda sem empresa, que não tem acesso a nada).
-- ---------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  company_id  uuid references public.companies (id) on delete cascade,
  full_name   text,
  email       text,
  role        public.user_role not null default 'company_user',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create index profiles_company_id_idx on public.profiles (company_id);
create index profiles_email_idx on public.profiles (lower(email));

-- ---------------------------------------------------------------------
-- Helpers de autorização (security definer => não sofrem RLS, evitando
-- recursão nas policies de profiles).
-- ---------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.profiles p
     where p.id = auth.uid()
       and p.role = 'admin'
       and p.active
  );
$$;

-- Empresa do usuário logado. Retorna null se o usuário estiver inativo
-- ou se a empresa estiver inativa (=> sem acesso aos dados).
create or replace function public.current_company_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.company_id
    from public.profiles p
    join public.companies c on c.id = p.company_id
   where p.id = auth.uid()
     and p.active
     and c.active;
$$;

-- Papel do usuário logado (null se inativo/inexistente).
create or replace function public.current_user_role()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select p.role
    from public.profiles p
   where p.id = auth.uid()
     and p.active;
$$;

revoke all on function public.is_admin() from public, anon;
revoke all on function public.current_company_id() from public, anon;
revoke all on function public.current_user_role() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;
grant execute on function public.current_company_id() to authenticated, service_role;
grant execute on function public.current_user_role() to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Trigger: cria o profile quando um usuário é criado em auth.users.
-- Lê company_id e role SOMENTE de raw_app_meta_data (gravável só pelo
-- service role); full_name pode vir de raw_user_meta_data.
-- NUNCA aceita role 'admin' vindo de metadata (default company_user).
-- Recomendação: desabilitar signups públicos no Supabase Auth; usuários
-- são criados pela Edge Function admin-users.
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_app      jsonb := coalesce(new.raw_app_meta_data, '{}'::jsonb);
  v_user     jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_role_txt text;
  v_role     public.user_role := 'company_user';
  v_comp_txt text;
  v_company  uuid;
begin
  v_role_txt := v_app ->> 'role';  -- só app_metadata (gravável apenas pelo service role)
  if v_role_txt in ('company_admin', 'company_user') then
    v_role := v_role_txt::public.user_role;
  end if;

  v_comp_txt := v_app ->> 'company_id';  -- user_metadata é editável pelo próprio usuário: ignorado
  if v_comp_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select c.id into v_company from public.companies c where c.id = v_comp_txt::uuid;
  end if;

  insert into public.profiles (id, company_id, full_name, email, role)
  values (
    new.id,
    v_company,
    coalesce(v_user ->> 'full_name', v_app ->> 'full_name'),
    new.email,
    v_role
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Mantém profiles.email sincronizado com auth.users.email
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function public.handle_user_email_change();

-- ---------------------------------------------------------------------
-- Trigger de proteção: usuário comum não pode alterar role, company_id,
-- active, email ou id do próprio perfil. Permitido para admin e para
-- conexões privilegiadas (service_role, postgres / SQL editor).
-- ---------------------------------------------------------------------
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') and not public.is_admin() then
    if new.id is distinct from old.id
       or new.role is distinct from old.role
       or new.company_id is distinct from old.company_id
       or new.active is distinct from old.active
       or new.email is distinct from old.email
       or new.created_at is distinct from old.created_at then
      raise exception 'Sem permissão para alterar role, empresa, status ou e-mail do perfil'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger profiles_protect_fields
  before update on public.profiles
  for each row execute function public.protect_profile_fields();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.companies enable row level security;
alter table public.profiles  enable row level security;

-- companies: usuário lê a própria; só admin cria/edita/exclui.
create policy companies_select on public.companies
  for select to authenticated
  using (public.is_admin() or id = public.current_company_id());

create policy companies_insert_admin on public.companies
  for insert to authenticated
  with check (public.is_admin());

create policy companies_update_admin on public.companies
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy companies_delete_admin on public.companies
  for delete to authenticated
  using (public.is_admin());

-- profiles: usuário lê o próprio; admin lê/edita todos;
-- company_admin lê perfis da própria empresa.
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = auth.uid()
    or public.is_admin()
    or (
      public.current_user_role() = 'company_admin'
      and company_id = public.current_company_id()
    )
  );

create policy profiles_insert_admin on public.profiles
  for insert to authenticated
  with check (public.is_admin());

-- Usuário pode editar o próprio perfil (apenas full_name, pelo trigger).
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());

create policy profiles_delete_admin on public.profiles
  for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------
-- Grants (RLS restringe as linhas)
-- ---------------------------------------------------------------------
grant select, insert, update, delete on public.companies to authenticated;
grant select, insert, update, delete on public.profiles  to authenticated;
grant all on public.companies to service_role;
grant all on public.profiles  to service_role;
revoke all on public.companies from anon;
revoke all on public.profiles  from anon;
