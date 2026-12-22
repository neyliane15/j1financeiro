-- Prumo — instalação completa do banco (migrations 0001 a 0012 em ordem).
-- Cole TUDO no SQL Editor de um projeto Supabase NOVO e clique em Run. Rode apenas UMA vez.
-- (Quem já instalou a versão anterior — 0001 a 0004 — deve rodar supabase/atualizar_v2.sql e depois
--  supabase/atualizar_debito_em_conta.sql; quem já tem a V2 roda só o segundo.)

-- ===================== supabase/migrations/0001_core.sql =====================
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

-- ===================== supabase/migrations/0002_empresa.sql =====================
-- =====================================================================
-- J1 Financeiro — 0002_empresa.sql
-- Categorias, Contas a Pagar, Contas a Receber, Lançamentos de caixa,
-- views com status calculado e RLS por empresa. Ver docs/CONTRATO.md.
-- =====================================================================

-- ---------------------------------------------------------------------
-- categories
-- ---------------------------------------------------------------------
create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.current_company_id()
              references public.companies (id) on delete cascade,
  name        text not null,
  type        public.category_type not null,
  dre_group   public.dre_group not null,
  created_at  timestamptz not null default now()
);

create index categories_company_id_idx on public.categories (company_id);

-- Categorias padrão criadas ao inserir uma empresa
create or replace function public.create_default_categories()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.categories (company_id, name, type, dre_group)
  values
    (new.id, 'Vendas',                 'receita', 'receita_bruta'),
    (new.id, 'Serviços',               'receita', 'receita_bruta'),
    (new.id, 'Impostos sobre vendas',  'despesa', 'deducoes'),
    (new.id, 'Materiais',              'despesa', 'custos'),
    (new.id, 'Mão de obra',            'despesa', 'custos'),
    (new.id, 'Aluguel',                'despesa', 'despesas_operacionais'),
    (new.id, 'Salários',               'despesa', 'despesas_operacionais'),
    (new.id, 'Marketing',              'despesa', 'despesas_operacionais'),
    (new.id, 'Rendimentos',            'receita', 'receitas_financeiras'),
    (new.id, 'Juros e tarifas',        'despesa', 'despesas_financeiras'),
    (new.id, 'IRPJ/CSLL',              'despesa', 'impostos');
  return new;
end;
$$;

create trigger companies_default_categories
  after insert on public.companies
  for each row execute function public.create_default_categories();

-- ---------------------------------------------------------------------
-- accounts_payable (Contas a Pagar)
-- ---------------------------------------------------------------------
create table public.accounts_payable (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null default public.current_company_id()
                   references public.companies (id) on delete cascade,
  description      text not null,
  supplier         text,
  category_id      uuid references public.categories (id) on delete set null,
  amount           numeric(14,2) not null check (amount > 0),
  competence_date  date not null default public.today_br(),
  due_date         date not null,
  paid_date        date,
  paid_amount      numeric(14,2) check (paid_amount is null or paid_amount >= 0),
  payment_method   text,
  notes            text,
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now()
);

create index accounts_payable_company_id_idx      on public.accounts_payable (company_id);
create index accounts_payable_due_date_idx        on public.accounts_payable (company_id, due_date);
create index accounts_payable_competence_date_idx on public.accounts_payable (company_id, competence_date);
create index accounts_payable_paid_date_idx       on public.accounts_payable (company_id, paid_date);
create index accounts_payable_category_id_idx     on public.accounts_payable (category_id);

-- ---------------------------------------------------------------------
-- accounts_receivable (Contas a Receber)
-- ---------------------------------------------------------------------
create table public.accounts_receivable (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null default public.current_company_id()
                   references public.companies (id) on delete cascade,
  description      text not null,
  customer         text,
  category_id      uuid references public.categories (id) on delete set null,
  amount           numeric(14,2) not null check (amount > 0),
  competence_date  date not null default public.today_br(),
  due_date         date not null,
  received_date    date,
  received_amount  numeric(14,2) check (received_amount is null or received_amount >= 0),
  payment_method   text,
  notes            text,
  -- FK para public.clients (on delete set null) é adicionada em
  -- 0003_cliente.sql, pois a tabela clients é criada lá.
  client_id        uuid,
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now()
);

create index accounts_receivable_company_id_idx      on public.accounts_receivable (company_id);
create index accounts_receivable_due_date_idx        on public.accounts_receivable (company_id, due_date);
create index accounts_receivable_competence_date_idx on public.accounts_receivable (company_id, competence_date);
create index accounts_receivable_received_date_idx   on public.accounts_receivable (company_id, received_date);
create index accounts_receivable_category_id_idx     on public.accounts_receivable (category_id);
create index accounts_receivable_client_id_idx       on public.accounts_receivable (client_id);

-- ---------------------------------------------------------------------
-- cash_transactions (lançamentos avulsos de caixa da empresa)
-- ---------------------------------------------------------------------
create table public.cash_transactions (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null default public.current_company_id()
                    references public.companies (id) on delete cascade,
  transaction_date  date not null default public.today_br(),
  description       text not null,
  category_id       uuid references public.categories (id) on delete set null,
  type              public.cash_type not null,
  amount            numeric(14,2) not null check (amount > 0),
  created_by        uuid default auth.uid(),
  created_at        timestamptz not null default now()
);

create index cash_transactions_company_id_idx on public.cash_transactions (company_id);
create index cash_transactions_date_idx       on public.cash_transactions (company_id, transaction_date);
create index cash_transactions_category_idx   on public.cash_transactions (category_id);

-- ---------------------------------------------------------------------
-- Validações
-- ---------------------------------------------------------------------

-- category_id precisa pertencer à mesma empresa do lançamento
create or replace function public.validate_category_company()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.category_id is not null and not exists (
    select 1 from public.categories c
     where c.id = new.category_id
       and c.company_id = new.company_id
  ) then
    raise exception 'Categoria inválida para esta empresa'
      using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger accounts_payable_validate_category
  before insert or update of category_id, company_id on public.accounts_payable
  for each row execute function public.validate_category_company();

create trigger accounts_receivable_validate_category
  before insert or update of category_id, company_id on public.accounts_receivable
  for each row execute function public.validate_category_company();

create trigger cash_transactions_validate_category
  before insert or update of category_id, company_id on public.cash_transactions
  for each row execute function public.validate_category_company();

-- paid_amount = amount quando paid_date preenchida e paid_amount vazio;
-- ao limpar paid_date, limpa paid_amount.
create or replace function public.payable_set_paid_amount()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.paid_date is null then
    new.paid_amount := null;
  elsif new.paid_amount is null then
    new.paid_amount := new.amount;
  end if;
  return new;
end;
$$;

create trigger accounts_payable_paid_amount
  before insert or update on public.accounts_payable
  for each row execute function public.payable_set_paid_amount();

create or replace function public.receivable_set_received_amount()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.received_date is null then
    new.received_amount := null;
  elsif new.received_amount is null then
    new.received_amount := new.amount;
  end if;
  return new;
end;
$$;

create trigger accounts_receivable_received_amount
  before insert or update on public.accounts_receivable
  for each row execute function public.receivable_set_received_amount();

-- ---------------------------------------------------------------------
-- Views (security_invoker => respeitam o RLS do usuário)
-- ---------------------------------------------------------------------
create view public.accounts_payable_view
with (security_invoker = on) as
select
  ap.*,
  c.name      as category_name,
  c.dre_group as dre_group,
  case
    when ap.paid_date is not null then 'pago'
    when ap.due_date < public.today_br() then 'vencido'
    else 'pendente'
  end::text   as status
from public.accounts_payable ap
left join public.categories c on c.id = ap.category_id;

create view public.accounts_receivable_view
with (security_invoker = on) as
select
  ar.*,
  c.name      as category_name,
  c.dre_group as dre_group,
  case
    when ar.received_date is not null then 'recebido'
    when ar.due_date < public.today_br() then 'vencido'
    else 'pendente'
  end::text   as status
from public.accounts_receivable ar
left join public.categories c on c.id = ar.category_id;

-- ---------------------------------------------------------------------
-- RLS: admin vê tudo; usuário de empresa só a própria empresa
-- ---------------------------------------------------------------------
alter table public.categories          enable row level security;
alter table public.accounts_payable    enable row level security;
alter table public.accounts_receivable enable row level security;
alter table public.cash_transactions   enable row level security;

create policy categories_company_access on public.categories
  for all to authenticated
  using (public.is_admin() or company_id = public.current_company_id())
  with check (public.is_admin() or company_id = public.current_company_id());

create policy accounts_payable_company_access on public.accounts_payable
  for all to authenticated
  using (public.is_admin() or company_id = public.current_company_id())
  with check (public.is_admin() or company_id = public.current_company_id());

create policy accounts_receivable_company_access on public.accounts_receivable
  for all to authenticated
  using (public.is_admin() or company_id = public.current_company_id())
  with check (public.is_admin() or company_id = public.current_company_id());

create policy cash_transactions_company_access on public.cash_transactions
  for all to authenticated
  using (public.is_admin() or company_id = public.current_company_id())
  with check (public.is_admin() or company_id = public.current_company_id());

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
grant select, insert, update, delete on
  public.categories, public.accounts_payable, public.accounts_receivable, public.cash_transactions
  to authenticated;
grant select on public.accounts_payable_view, public.accounts_receivable_view to authenticated;

grant all on
  public.categories, public.accounts_payable, public.accounts_receivable, public.cash_transactions,
  public.accounts_payable_view, public.accounts_receivable_view
  to service_role;

revoke all on
  public.categories, public.accounts_payable, public.accounts_receivable, public.cash_transactions,
  public.accounts_payable_view, public.accounts_receivable_view
  from anon;

-- ===================== supabase/migrations/0003_cliente.sql =====================
-- =====================================================================
-- J1 Financeiro — 0003_cliente.sql  (Backend agente B)
-- Módulo Cliente/Obra: clients, budget_items (orçamento), client_cash_entries
-- (caixa do cliente), sincronização orçamento -> caixa, views e RLS.
-- Depende de 0001_core.sql (enums, is_admin(), current_company_id())
-- e de 0002_empresa.sql (accounts_receivable.client_id).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------
create table if not exists public.clients (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.current_company_id()
              references public.companies(id) on delete cascade,
  name        text not null,
  document    text,
  email       text,
  phone       text,
  address     text,
  notes       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  -- permite FKs compostas (client_id, company_id) garantindo mesma empresa
  unique (id, company_id)
);

create table if not exists public.budget_items (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.current_company_id()
              references public.companies(id) on delete cascade,
  client_id   uuid not null references public.clients(id) on delete cascade,
  item_date   date not null default public.today_br(),
  description text not null,
  category    text not null default 'Material',
  supplier    text,
  quantity    numeric(14,3) not null default 1 check (quantity > 0),
  unit_price  numeric(14,2) not null check (unit_price >= 0),
  total       numeric(14,2) generated always as (round(quantity * unit_price, 2)) stored,
  status      public.budget_status not null default 'comprado',
  notes       text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (id, company_id),
  -- cliente precisa ser da mesma empresa do item
  constraint budget_items_client_company_fk
    foreign key (client_id, company_id) references public.clients(id, company_id) on delete cascade
);

create table if not exists public.client_cash_entries (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null default public.current_company_id()
                 references public.companies(id) on delete cascade,
  client_id      uuid not null references public.clients(id) on delete cascade,
  entry_date     date not null default public.today_br(),
  category       text not null,
  description    text,
  type           public.cash_type not null,
  amount         numeric(14,2) not null check (amount > 0),
  budget_item_id uuid references public.budget_items(id) on delete cascade,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  constraint client_cash_entries_client_company_fk
    foreign key (client_id, company_id) references public.clients(id, company_id) on delete cascade,
  -- no máximo UMA saída por item de orçamento
  constraint client_cash_entries_budget_item_uniq unique (budget_item_id)
);

-- ---------------------------------------------------------------------
-- FK de accounts_receivable.client_id (coluna criada em 0002 sem FK)
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'accounts_receivable_client_id_fkey'
       and conrelid = 'public.accounts_receivable'::regclass
  ) then
    alter table public.accounts_receivable
      add constraint accounts_receivable_client_id_fkey
      foreign key (client_id) references public.clients(id) on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Índices
-- ---------------------------------------------------------------------
create index if not exists clients_company_idx            on public.clients (company_id, name);
create index if not exists budget_items_company_idx       on public.budget_items (company_id);
create index if not exists budget_items_client_idx        on public.budget_items (client_id, item_date);
create index if not exists client_cash_company_idx        on public.client_cash_entries (company_id);
create index if not exists client_cash_client_idx         on public.client_cash_entries (client_id, entry_date, created_at, id);

-- ---------------------------------------------------------------------
-- Validação: client_id pertence à empresa do registro
-- (mensagem amigável; a FK composta garante também)
-- ---------------------------------------------------------------------
create or replace function public.check_client_company()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.client_id is null then
    return new;
  end if;
  if not exists (select 1 from public.clients c
                  where c.id = new.client_id and c.company_id = new.company_id) then
    raise exception 'Cliente % não pertence à empresa do registro', new.client_id
      using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger budget_items_check_client
  before insert or update of client_id, company_id on public.budget_items
  for each row execute function public.check_client_company();

create trigger client_cash_check_client
  before insert or update of client_id, company_id on public.client_cash_entries
  for each row execute function public.check_client_company();

create trigger accounts_receivable_check_client
  before insert or update of client_id, company_id on public.accounts_receivable
  for each row execute function public.check_client_company();

-- ---------------------------------------------------------------------
-- Sincronização budget_items -> client_cash_entries
-- status 'comprado' e total > 0  => mantém UMA saída
-- outro status / total 0          => remove a saída
-- delete do item                  => remove (cascade)
-- ---------------------------------------------------------------------
create or replace function public.sync_budget_item_cash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('app.budget_sync', 'on', true);

  if tg_op = 'DELETE' then
    delete from public.client_cash_entries where budget_item_id = old.id;
    perform set_config('app.budget_sync', 'off', true);
    return old;
  end if;

  if new.status = 'comprado' and coalesce(new.total, 0) > 0 then
    insert into public.client_cash_entries
      (company_id, client_id, entry_date, category, description, type, amount, budget_item_id, created_by)
    values
      (new.company_id, new.client_id, new.item_date, new.category,
       'Orçamento: ' || new.description, 'saida', new.total, new.id, new.created_by)
    on conflict (budget_item_id) do update
      set company_id  = excluded.company_id,
          client_id   = excluded.client_id,
          entry_date  = excluded.entry_date,
          category    = excluded.category,
          description = excluded.description,
          type        = 'saida',
          amount      = excluded.amount;
  else
    delete from public.client_cash_entries where budget_item_id = new.id;
  end if;

  perform set_config('app.budget_sync', 'off', true);
  return new;
end;
$$;

create trigger budget_items_sync_cash
  after insert or update on public.budget_items
  for each row execute function public.sync_budget_item_cash();

-- BEFORE DELETE: remove a saída antes do item (o cascade fica como garantia)
create trigger budget_items_sync_cash_del
  before delete on public.budget_items
  for each row execute function public.sync_budget_item_cash();

-- ---------------------------------------------------------------------
-- Bloqueio de alterações manuais em lançamentos vindos do orçamento
-- ---------------------------------------------------------------------
create or replace function public.protect_budget_cash_entries()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('app.budget_sync', true), 'off') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' then
    if new.budget_item_id is not null then
      raise exception 'Lançamentos vinculados ao orçamento são gerados automaticamente'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.budget_item_id is not null or new.budget_item_id is not null then
      raise exception 'Lançamento gerado pelo orçamento não pode ser editado; altere o item do orçamento'
        using errcode = '42501';
    end if;
    return new;
  end if;

  -- DELETE
  if old.budget_item_id is not null then
    -- permite exclusões em cascata (item do orçamento ou cliente já removidos)
    if exists (select 1 from public.budget_items b where b.id = old.budget_item_id)
       and exists (select 1 from public.clients c where c.id = old.client_id)
       and exists (select 1 from public.companies co where co.id = old.company_id) then
      raise exception 'Lançamento gerado pelo orçamento não pode ser excluído; altere o item do orçamento'
        using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;

create trigger client_cash_protect
  before insert or update or delete on public.client_cash_entries
  for each row execute function public.protect_budget_cash_entries();

-- ---------------------------------------------------------------------
-- Views (security_invoker => RLS do usuário se aplica)
-- ---------------------------------------------------------------------
create or replace view public.client_cash_view
with (security_invoker = on) as
select
  e.id, e.company_id, e.client_id, e.entry_date, e.category, e.description,
  e.type, e.amount, e.budget_item_id, e.created_by, e.created_at,
  case when e.type = 'entrada' then e.amount else 0 end::numeric(14,2) as entrada,
  case when e.type = 'saida'   then e.amount else 0 end::numeric(14,2) as saida,
  case when e.type = 'entrada' then e.amount else -e.amount end::numeric(14,2) as valor,
  sum(case when e.type = 'entrada' then e.amount else -e.amount end)
    over (partition by e.client_id order by e.entry_date, e.created_at, e.id
          rows between unbounded preceding and current row)::numeric(14,2) as caixa
from public.client_cash_entries e;

create or replace view public.clients_view
with (security_invoker = on) as
select
  c.id, c.company_id, c.name, c.document, c.email, c.phone, c.address,
  c.notes, c.active, c.created_at,
  coalesce(ce.total_entradas, 0)::numeric(14,2) as total_entradas,
  coalesce(ce.total_saidas, 0)::numeric(14,2)   as total_saidas,
  (coalesce(ce.total_entradas, 0) - coalesce(ce.total_saidas, 0))::numeric(14,2) as saldo,
  coalesce(bi.total_orcado, 0)::numeric(14,2)   as total_orcado,
  coalesce(bi.total_comprado, 0)::numeric(14,2) as total_comprado
from public.clients c
left join lateral (
  select sum(e.amount) filter (where e.type = 'entrada') as total_entradas,
         sum(e.amount) filter (where e.type = 'saida')   as total_saidas
    from public.client_cash_entries e
   where e.client_id = c.id
) ce on true
left join lateral (
  select sum(b.total) filter (where b.status <> 'cancelado') as total_orcado,
         sum(b.total) filter (where b.status = 'comprado')   as total_comprado
    from public.budget_items b
   where b.client_id = c.id
) bi on true;

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.clients             enable row level security;
alter table public.budget_items        enable row level security;
alter table public.client_cash_entries enable row level security;

do $$
declare t text;
begin
  foreach t in array array['clients', 'budget_items', 'client_cash_entries'] loop

    execute format($p$create policy %I on public.%I for select to authenticated
      using (public.is_admin() or company_id = public.current_company_id())$p$, t || '_select', t);
    execute format($p$create policy %I on public.%I for insert to authenticated
      with check (public.is_admin() or company_id = public.current_company_id())$p$, t || '_insert', t);
    execute format($p$create policy %I on public.%I for update to authenticated
      using (public.is_admin() or company_id = public.current_company_id())
      with check (public.is_admin() or company_id = public.current_company_id())$p$, t || '_update', t);
    execute format($p$create policy %I on public.%I for delete to authenticated
      using (public.is_admin() or company_id = public.current_company_id())$p$, t || '_delete', t);
  end loop;
end $$;

grant select, insert, update, delete on public.clients, public.budget_items, public.client_cash_entries to authenticated;
grant select on public.clients_view, public.client_cash_view to authenticated;
grant all on public.clients, public.budget_items, public.client_cash_entries,
             public.clients_view, public.client_cash_view to service_role;
revoke all on public.clients, public.budget_items, public.client_cash_entries,
              public.clients_view, public.client_cash_view from anon;

-- ===================== supabase/migrations/0004_relatorios.sql =====================
-- =====================================================================
-- J1 Financeiro — 0004_relatorios.sql  (Backend agente B)
-- RPCs de relatórios: fluxo de caixa, projeção, DRE, resumo DRE,
-- DRE x Caixa e dashboard da empresa.
-- Todas security invoker (RLS do usuário continua valendo) e, além disso,
-- filtram explicitamente pela empresa efetiva:
--   admin         -> coalesce(p_company_id, current_company_id())
--   demais        -> current_company_id()  (p_company_id é ignorado)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Empresa efetiva para relatórios
-- ---------------------------------------------------------------------
create or replace function public.report_company_id(p_company_id uuid default null)
returns uuid
language sql
stable
security invoker
set search_path = public
as $$
  select case when public.is_admin()
              then coalesce(p_company_id, public.current_company_id())
              else public.current_company_id()
         end;
$$;

-- ---------------------------------------------------------------------
-- Fluxo de caixa (regime de caixa)
-- ---------------------------------------------------------------------
create or replace function public.rpc_cash_flow(
  p_start date, p_end date, p_company_id uuid default null)
returns table (month date, entradas numeric, saidas numeric, saldo numeric, saldo_acumulado numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  months as (
    select gs::date as month
      from generate_series(date_trunc('month', p_start), date_trunc('month', p_end), interval '1 month') gs
  ),
  mov as (
    select date_trunc('month', r.received_date)::date as month,
           coalesce(r.received_amount, r.amount) as entrada, 0::numeric as saida
      from public.accounts_receivable r, cid
     where r.company_id = cid.id and r.received_date is not null
       and r.received_date between p_start and p_end
    union all
    select date_trunc('month', p.paid_date)::date, 0, coalesce(p.paid_amount, p.amount)
      from public.accounts_payable p, cid
     where p.company_id = cid.id and p.paid_date is not null
       and p.paid_date between p_start and p_end
    union all
    select date_trunc('month', t.transaction_date)::date,
           case when t.type = 'entrada' then t.amount else 0 end,
           case when t.type = 'saida'   then t.amount else 0 end
      from public.cash_transactions t, cid
     where t.company_id = cid.id
       and t.transaction_date between p_start and p_end
  ),
  agg as (
    select m.month,
           coalesce(sum(v.entrada), 0)::numeric(14,2) as entradas,
           coalesce(sum(v.saida), 0)::numeric(14,2)   as saidas
      from months m
      left join mov v on v.month = m.month
     group by m.month
  )
  select a.month, a.entradas, a.saidas,
         (a.entradas - a.saidas)::numeric(14,2) as saldo,
         sum(a.entradas - a.saidas) over (order by a.month)::numeric(14,2) as saldo_acumulado
    from agg a
   order by a.month;
$$;

-- ---------------------------------------------------------------------
-- Projeção do fluxo de caixa: realizado + previsto (pendentes por due_date)
-- saldo / saldo_acumulado consideram realizado + previsto.
-- ---------------------------------------------------------------------
create or replace function public.rpc_cash_flow_projection(
  p_start date, p_end date, p_company_id uuid default null)
returns table (month date, entradas numeric, saidas numeric, saldo numeric, saldo_acumulado numeric,
               entradas_previstas numeric, saidas_previstas numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  realizado as (
    select * from public.rpc_cash_flow(p_start, p_end, p_company_id)
  ),
  prev as (
    select date_trunc('month', r.due_date)::date as month,
           r.amount as entrada, 0::numeric as saida
      from public.accounts_receivable r, cid
     where r.company_id = cid.id and r.received_date is null
       and r.due_date between p_start and p_end
    union all
    select date_trunc('month', p.due_date)::date, 0, p.amount
      from public.accounts_payable p, cid
     where p.company_id = cid.id and p.paid_date is null
       and p.due_date between p_start and p_end
  ),
  agg as (
    select r.month, r.entradas, r.saidas,
           coalesce(sum(v.entrada), 0)::numeric(14,2) as entradas_previstas,
           coalesce(sum(v.saida), 0)::numeric(14,2)   as saidas_previstas
      from realizado r
      left join prev v on v.month = r.month
     group by r.month, r.entradas, r.saidas
  )
  select a.month, a.entradas, a.saidas,
         (a.entradas + a.entradas_previstas - a.saidas - a.saidas_previstas)::numeric(14,2) as saldo,
         sum(a.entradas + a.entradas_previstas - a.saidas - a.saidas_previstas)
           over (order by a.month)::numeric(14,2) as saldo_acumulado,
         a.entradas_previstas, a.saidas_previstas
    from agg a
   order by a.month;
$$;

-- ---------------------------------------------------------------------
-- DRE (regime de competência) — total positivo por grupo/categoria
-- Sem categoria: receber -> receita_bruta, pagar -> despesas_operacionais,
-- lançamentos avulsos -> conforme o tipo (entrada/saída).
-- ---------------------------------------------------------------------
create or replace function public.rpc_dre(
  p_start date, p_end date, p_company_id uuid default null)
returns table (month date, dre_group public.dre_group, category_name text, total numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  base as (
    select date_trunc('month', r.competence_date)::date as month,
           coalesce(c.dre_group, 'receita_bruta'::public.dre_group) as dre_group,
           coalesce(c.name, 'Sem categoria') as category_name,
           r.amount as total
      from public.accounts_receivable r
      join cid on r.company_id = cid.id
      left join public.categories c on c.id = r.category_id
     where r.competence_date between p_start and p_end
    union all
    select date_trunc('month', p.competence_date)::date,
           coalesce(c.dre_group, 'despesas_operacionais'::public.dre_group),
           coalesce(c.name, 'Sem categoria'),
           p.amount
      from public.accounts_payable p
      join cid on p.company_id = cid.id
      left join public.categories c on c.id = p.category_id
     where p.competence_date between p_start and p_end
    union all
    select date_trunc('month', t.transaction_date)::date,
           coalesce(c.dre_group, case when t.type = 'entrada' then 'receita_bruta'::public.dre_group
                                      else 'despesas_operacionais'::public.dre_group end),
           coalesce(c.name, 'Sem categoria'),
           t.amount
      from public.cash_transactions t
      join cid on t.company_id = cid.id
      left join public.categories c on c.id = t.category_id
     where t.transaction_date between p_start and p_end
  )
  select b.month, b.dre_group, b.category_name, sum(b.total)::numeric(14,2) as total
    from base b
   group by b.month, b.dre_group, b.category_name
   order by b.month, b.dre_group, b.category_name;
$$;

-- ---------------------------------------------------------------------
-- Resumo da DRE por mês (todos os meses do intervalo)
-- ---------------------------------------------------------------------
create or replace function public.rpc_dre_summary(
  p_start date, p_end date, p_company_id uuid default null)
returns table (month date, receita_bruta numeric, deducoes numeric, receita_liquida numeric,
               custos numeric, lucro_bruto numeric, despesas_operacionais numeric,
               resultado_operacional numeric, resultado_financeiro numeric,
               impostos numeric, resultado_liquido numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with months as (
    select gs::date as month
      from generate_series(date_trunc('month', p_start), date_trunc('month', p_end), interval '1 month') gs
  ),
  g as (
    select m.month,
      coalesce(sum(d.total) filter (where d.dre_group = 'receita_bruta'), 0)         as rb,
      coalesce(sum(d.total) filter (where d.dre_group = 'deducoes'), 0)              as ded,
      coalesce(sum(d.total) filter (where d.dre_group = 'custos'), 0)                as cus,
      coalesce(sum(d.total) filter (where d.dre_group = 'despesas_operacionais'), 0) as dop,
      coalesce(sum(d.total) filter (where d.dre_group = 'receitas_financeiras'), 0)  as rfin,
      coalesce(sum(d.total) filter (where d.dre_group = 'despesas_financeiras'), 0)  as dfin,
      coalesce(sum(d.total) filter (where d.dre_group = 'impostos'), 0)              as imp
    from months m
    left join public.rpc_dre(p_start, p_end, p_company_id) d on d.month = m.month
    group by m.month
  )
  select g.month,
         g.rb::numeric(14,2),
         g.ded::numeric(14,2),
         (g.rb - g.ded)::numeric(14,2)                                   as receita_liquida,
         g.cus::numeric(14,2),
         (g.rb - g.ded - g.cus)::numeric(14,2)                           as lucro_bruto,
         g.dop::numeric(14,2),
         (g.rb - g.ded - g.cus - g.dop)::numeric(14,2)                   as resultado_operacional,
         (g.rfin - g.dfin)::numeric(14,2)                                as resultado_financeiro,
         g.imp::numeric(14,2),
         (g.rb - g.ded - g.cus - g.dop + g.rfin - g.dfin - g.imp)::numeric(14,2) as resultado_liquido
    from g
   order by g.month;
$$;

-- ---------------------------------------------------------------------
-- DRE x Caixa
-- ---------------------------------------------------------------------
create or replace function public.rpc_dre_vs_cash(
  p_start date, p_end date, p_company_id uuid default null)
returns table (month date, resultado_dre numeric, saldo_caixa numeric, diferenca numeric)
language sql
stable
security invoker
set search_path = public
as $$
  select d.month,
         d.resultado_liquido                         as resultado_dre,
         c.saldo                                     as saldo_caixa,
         (d.resultado_liquido - c.saldo)::numeric(14,2) as diferenca
    from public.rpc_dre_summary(p_start, p_end, p_company_id) d
    join public.rpc_cash_flow(p_start, p_end, p_company_id) c on c.month = d.month
   order by d.month;
$$;

-- ---------------------------------------------------------------------
-- Dashboard da empresa
--   a_pagar_mes / a_receber_mes : valores pendentes com vencimento no mês corrente
--   vencidos_pagar / vencidos_receber : valores em aberto com vencimento < hoje
--   saldo_caixa_total : saldo realizado de todo o histórico (regime de caixa)
--   total_clientes : clientes (obras) ativos
--   qtd_vencidos_pagar / qtd_vencidos_receber : quantidades (extras)
-- ---------------------------------------------------------------------
create or replace function public.rpc_company_dashboard(p_company_id uuid default null)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  mes as (
    select date_trunc('month', public.today_br())::date as ini,
           (date_trunc('month', public.today_br()) + interval '1 month - 1 day')::date as fim
  )
  select json_build_object(
    'a_pagar_mes', (select coalesce(sum(p.amount), 0) from public.accounts_payable p, cid, mes
                     where p.company_id = cid.id and p.paid_date is null
                       and p.due_date between mes.ini and mes.fim),
    'a_receber_mes', (select coalesce(sum(r.amount), 0) from public.accounts_receivable r, cid, mes
                       where r.company_id = cid.id and r.received_date is null
                         and r.due_date between mes.ini and mes.fim),
    'vencidos_pagar', (select coalesce(sum(p.amount), 0) from public.accounts_payable p, cid
                        where p.company_id = cid.id and p.paid_date is null
                          and p.due_date < public.today_br()),
    'vencidos_receber', (select coalesce(sum(r.amount), 0) from public.accounts_receivable r, cid
                          where r.company_id = cid.id and r.received_date is null
                            and r.due_date < public.today_br()),
    'qtd_vencidos_pagar', (select count(*) from public.accounts_payable p, cid
                            where p.company_id = cid.id and p.paid_date is null
                              and p.due_date < public.today_br()),
    'qtd_vencidos_receber', (select count(*) from public.accounts_receivable r, cid
                              where r.company_id = cid.id and r.received_date is null
                                and r.due_date < public.today_br()),
    'saldo_caixa_total', (
        (select coalesce(sum(coalesce(r.received_amount, r.amount)), 0) from public.accounts_receivable r, cid
          where r.company_id = cid.id and r.received_date is not null)
      - (select coalesce(sum(coalesce(p.paid_amount, p.amount)), 0) from public.accounts_payable p, cid
          where p.company_id = cid.id and p.paid_date is not null)
      + (select coalesce(sum(case when t.type = 'entrada' then t.amount else -t.amount end), 0)
           from public.cash_transactions t, cid where t.company_id = cid.id)),
    'total_clientes', (select count(*) from public.clients c, cid
                        where c.company_id = cid.id and c.active)
  );
$$;

-- ---------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------
revoke all on function public.report_company_id(uuid) from public;
revoke all on function public.rpc_cash_flow(date, date, uuid) from public;
revoke all on function public.rpc_cash_flow_projection(date, date, uuid) from public;
revoke all on function public.rpc_dre(date, date, uuid) from public;
revoke all on function public.rpc_dre_summary(date, date, uuid) from public;
revoke all on function public.rpc_dre_vs_cash(date, date, uuid) from public;
revoke all on function public.rpc_company_dashboard(uuid) from public;

grant execute on function public.report_company_id(uuid) to authenticated, service_role;
grant execute on function public.rpc_cash_flow(date, date, uuid) to authenticated, service_role;
grant execute on function public.rpc_cash_flow_projection(date, date, uuid) to authenticated, service_role;
grant execute on function public.rpc_dre(date, date, uuid) to authenticated, service_role;
grant execute on function public.rpc_dre_summary(date, date, uuid) to authenticated, service_role;
grant execute on function public.rpc_dre_vs_cash(date, date, uuid) to authenticated, service_role;
grant execute on function public.rpc_company_dashboard(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Endurecimento final de permissões (vale para todas as migrations)
-- No Supabase hospedado, as "default privileges" do schema public dão
-- EXECUTE em toda função nova DIRETAMENTE para anon e authenticated
-- ("revoke ... from public" não remove esses grants). Aqui:
--   * anon (visitante sem login) não executa nenhuma função do schema;
--   * funções de trigger não podem ser chamadas pela API por ninguém.
-- Tabelas e views já tiveram o acesso de anon revogado em cada migration.
-- ---------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           p.prorettype = 'pg_catalog.trigger'::regtype as is_trigger
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.is_trigger then
      execute format('revoke all on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;

-- TRUNCATE/REFERENCES/TRIGGER (também vindos das default privileges) não
-- são necessários para a API e o TRUNCATE ignoraria o RLS.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- ===================== supabase/migrations/0005_v2.sql =====================
-- =====================================================================
-- Prumo — 0005_v2.sql  (Backend agente A) — ver docs/CONTRATO_V2.md
-- Unidades de negócio, centros de custo, bancos e conciliação, cadastros
-- (parties), status da obra, caixinha no formato da planilha e alertas
-- diários do dashboard.
--
-- ADITIVA: roda UMA vez em cima de 0001–0004 já com dados reais (também é
-- re-executável). Não apaga dados: só cria tabelas/colunas, recria views,
-- funções e triggers.
--
-- Notas de implementação (sem desvio de nomes/assinaturas do contrato):
--  * bank_statement_lines: "unique(bank_account_id, fitid) where fitid not
--    null" foi implementado como UNIQUE simples (bank_account_id, fitid).
--    Como NULLs são distintos, o efeito é o mesmo, e assim o frontend pode
--    usar upsert/on conflict (bank_account_id, fitid) (índice parcial não
--    serve para on conflict sem predicado).
--  * Um mesmo registro só pode ser conciliado com UMA linha por conta
--    (transferência pode ser conciliada uma vez em cada conta).
--  * Ao conciliar, o sinal é validado: débito (valor < 0) ↔ payable /
--    lançamento avulso de saída / transferência enviada; crédito ↔
--    receivable / avulso de entrada / transferência recebida.
--  * diferenca (bank_account_balances_view) = saldo_sistema − saldo_extrato.
--  * Reabrir uma obra concluída (status volta a ativo/em_andamento) limpa
--    end_date, salvo se o próprio update informar outra end_date.
--  * accounts_payable/receivable/cash_transactions: ao escolher um centro de
--    custo de obra, client_id (payable) é preenchido com o cliente do centro;
--    ao informar client_id sem centro de custo, usa o centro da obra.
--  * Custos J1 na obra (obra_costs_view.total_custos_j1, clients_view.custos_j1)
--    = contas a pagar + lançamentos avulsos de SAÍDA com o centro de custo
--    da obra. Nenhum deles abate a caixinha do cliente.
--  * RPCs: p_business_unit_id null = Todas (inclui registros sem unidade);
--    o uuid zero ('00000000-0000-0000-0000-000000000000') = só "Sem unidade".
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tabelas novas
-- ---------------------------------------------------------------------
create table if not exists public.business_units (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.current_company_id()
              references public.companies (id) on delete cascade,
  name        text not null,
  description text,
  color       text default '#009D71',
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (company_id, name)
);

create table if not exists public.cost_centers (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null default public.current_company_id()
                   references public.companies (id) on delete cascade,
  name             text not null,
  kind             text not null check (kind in ('empresa', 'obra')),
  client_id        uuid references public.clients (id) on delete set null,
  business_unit_id uuid references public.business_units (id) on delete set null,
  active           boolean not null default true,
  created_at       timestamptz not null default now(),
  unique (company_id, name)
);

create table if not exists public.bank_accounts (
  id                   uuid primary key default gen_random_uuid(),
  company_id           uuid not null default public.current_company_id()
                       references public.companies (id) on delete cascade,
  business_unit_id     uuid references public.business_units (id) on delete set null,
  name                 text not null,
  bank_name            text,
  agency               text,
  account_number       text,
  pix_key              text,
  initial_balance      numeric(14,2) not null default 0,
  initial_balance_date date not null default public.today_br(),
  active               boolean not null default true,
  created_at           timestamptz not null default now()
);

create table if not exists public.bank_transfers (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null default public.current_company_id()
                  references public.companies (id) on delete cascade,
  from_account_id uuid not null references public.bank_accounts (id) on delete cascade,
  to_account_id   uuid not null references public.bank_accounts (id) on delete cascade,
  transfer_date   date not null default public.today_br(),
  amount          numeric(14,2) not null check (amount > 0),
  description     text,
  created_by      uuid default auth.uid(),
  created_at      timestamptz not null default now(),
  constraint bank_transfers_distinct_accounts check (from_account_id <> to_account_id)
);

create table if not exists public.bank_statement_lines (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null default public.current_company_id()
                  references public.companies (id) on delete cascade,
  bank_account_id uuid not null references public.bank_accounts (id) on delete cascade,
  line_date       date not null,
  description     text not null,
  amount          numeric(14,2) not null check (amount <> 0),  -- + crédito / − débito
  fitid           text,
  document        text,
  balance         numeric(14,2),
  import_batch    uuid,
  status          text not null default 'pendente'
                  check (status in ('pendente', 'conciliado', 'ignorado')),
  matched_kind    text check (matched_kind in ('payable', 'receivable', 'cash_transaction', 'transfer')),
  matched_id      uuid,
  reconciled_at   timestamptz,
  reconciled_by   uuid,
  created_at      timestamptz not null default now(),
  constraint bank_statement_lines_fitid_uniq unique (bank_account_id, fitid)
);

create table if not exists public.parties (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null default public.current_company_id()
                 references public.companies (id) on delete cascade,
  type           text not null check (type in ('fornecedor', 'colaborador', 'prestador')),
  name           text not null,
  document       text,
  email          text,
  phone          text,
  pix_key        text,
  bank_name      text,
  agency         text,
  account_number text,
  role           text,
  notes          text,
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 2. Colunas novas em tabelas existentes
-- ---------------------------------------------------------------------
alter table public.accounts_payable
  add column if not exists business_unit_id uuid references public.business_units (id) on delete set null,
  add column if not exists cost_center_id   uuid references public.cost_centers (id) on delete set null,
  add column if not exists client_id        uuid references public.clients (id) on delete set null,
  add column if not exists party_id         uuid references public.parties (id) on delete set null,
  add column if not exists bank_account_id  uuid references public.bank_accounts (id) on delete set null,
  add column if not exists subcategory      text;

alter table public.accounts_receivable
  add column if not exists business_unit_id uuid references public.business_units (id) on delete set null,
  add column if not exists cost_center_id   uuid references public.cost_centers (id) on delete set null,
  add column if not exists party_id         uuid references public.parties (id) on delete set null,
  add column if not exists bank_account_id  uuid references public.bank_accounts (id) on delete set null,
  add column if not exists subcategory      text;

alter table public.cash_transactions
  add column if not exists business_unit_id uuid references public.business_units (id) on delete set null,
  add column if not exists cost_center_id   uuid references public.cost_centers (id) on delete set null,
  add column if not exists bank_account_id  uuid references public.bank_accounts (id) on delete set null,
  add column if not exists party_id         uuid references public.parties (id) on delete set null,
  add column if not exists supplier         text,
  add column if not exists subcategory      text;

alter table public.clients
  add column if not exists status text not null default 'ativo'
    constraint clients_status_check check (status in ('ativo', 'em_andamento', 'concluido', 'inativo')),
  add column if not exists obra_name        text,
  add column if not exists start_date       date,
  add column if not exists end_date         date,
  add column if not exists cash_number      text,
  add column if not exists business_unit_id uuid references public.business_units (id) on delete set null;

alter table public.client_cash_entries
  add column if not exists party_id       uuid references public.parties (id) on delete set null,
  add column if not exists supplier       text,
  add column if not exists subcategory    text,
  add column if not exists payment_method text,
  add column if not exists notes          text;

alter table public.budget_items
  add column if not exists subcategory    text,
  add column if not exists payment_method text,
  add column if not exists party_id       uuid references public.parties (id) on delete set null;

-- ---------------------------------------------------------------------
-- 3. Índices
-- ---------------------------------------------------------------------
create index if not exists business_units_company_idx   on public.business_units (company_id, name);
create index if not exists cost_centers_company_idx     on public.cost_centers (company_id, kind, name);
create index if not exists cost_centers_client_idx      on public.cost_centers (client_id);
create index if not exists cost_centers_bu_idx          on public.cost_centers (business_unit_id);
create index if not exists bank_accounts_company_idx    on public.bank_accounts (company_id, name);
create index if not exists bank_accounts_bu_idx         on public.bank_accounts (business_unit_id);
create index if not exists bank_transfers_company_idx   on public.bank_transfers (company_id, transfer_date);
create index if not exists bank_transfers_from_idx      on public.bank_transfers (from_account_id, transfer_date);
create index if not exists bank_transfers_to_idx        on public.bank_transfers (to_account_id, transfer_date);
create index if not exists bank_statement_company_idx   on public.bank_statement_lines (company_id);
create index if not exists bank_statement_account_idx   on public.bank_statement_lines (bank_account_id, status, line_date);
create index if not exists bank_statement_matched_idx   on public.bank_statement_lines (matched_kind, matched_id);
create unique index if not exists bank_statement_match_uniq
  on public.bank_statement_lines (bank_account_id, matched_kind, matched_id)
  where matched_id is not null;
create index if not exists parties_company_type_name_idx on public.parties (company_id, type, name);

create index if not exists accounts_payable_bu_idx        on public.accounts_payable (company_id, business_unit_id);
create index if not exists accounts_payable_cc_idx        on public.accounts_payable (cost_center_id);
create index if not exists accounts_payable_client_idx    on public.accounts_payable (client_id);
create index if not exists accounts_payable_party_idx     on public.accounts_payable (party_id);
create index if not exists accounts_payable_bank_idx      on public.accounts_payable (bank_account_id);
create index if not exists accounts_receivable_bu_idx     on public.accounts_receivable (company_id, business_unit_id);
create index if not exists accounts_receivable_cc_idx     on public.accounts_receivable (cost_center_id);
create index if not exists accounts_receivable_party_idx  on public.accounts_receivable (party_id);
create index if not exists accounts_receivable_bank_idx   on public.accounts_receivable (bank_account_id);
create index if not exists cash_transactions_bu_idx       on public.cash_transactions (company_id, business_unit_id);
create index if not exists cash_transactions_cc_idx       on public.cash_transactions (cost_center_id);
create index if not exists cash_transactions_bank_idx     on public.cash_transactions (bank_account_id);
create index if not exists cash_transactions_party_idx    on public.cash_transactions (party_id);
create index if not exists clients_status_idx             on public.clients (company_id, status);
create index if not exists clients_bu_idx                 on public.clients (business_unit_id);
create index if not exists client_cash_party_idx          on public.client_cash_entries (party_id);
create index if not exists budget_items_party_idx         on public.budget_items (party_id);

-- ---------------------------------------------------------------------
-- 4. Validação genérica: FK para entidade de empresa deve ser da MESMA
--    empresa do registro. Argumentos do trigger: pares (coluna, tabela).
-- ---------------------------------------------------------------------
create or replace function public.validate_same_company_refs()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new  jsonb := to_jsonb(new);
  v_old  jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_col  text;
  v_tab  text;
  v_id   uuid;
  v_comp uuid;
  i      int := 0;
begin
  while i < tg_nargs loop
    v_col := tg_argv[i];
    v_tab := tg_argv[i + 1];
    i := i + 2;
    v_id := (v_new ->> v_col)::uuid;
    continue when v_id is null;
    -- só valida quando a referência ou a empresa mudam
    continue when tg_op = 'UPDATE'
      and (v_old ->> v_col) is not distinct from (v_new ->> v_col)
      and (v_old ->> 'company_id') is not distinct from (v_new ->> 'company_id');
    execute format('select company_id from public.%I where id = $1', v_tab) into v_comp using v_id;
    if v_comp is null or v_comp is distinct from (v_new ->> 'company_id')::uuid then
      raise exception 'Registro relacionado (%) inválido para esta empresa', v_col
        using errcode = '23503';
    end if;
  end loop;
  return new;
end;
$$;

do $$
declare r record;
begin
  for r in select * from (values
    ('accounts_payable',     'business_unit_id, business_units, cost_center_id, cost_centers, client_id, clients, party_id, parties, bank_account_id, bank_accounts'),
    ('accounts_receivable',  'business_unit_id, business_units, cost_center_id, cost_centers, party_id, parties, bank_account_id, bank_accounts'),
    ('cash_transactions',    'business_unit_id, business_units, cost_center_id, cost_centers, bank_account_id, bank_accounts, party_id, parties'),
    ('clients',              'business_unit_id, business_units'),
    ('client_cash_entries',  'party_id, parties'),
    ('budget_items',         'party_id, parties'),
    ('bank_accounts',        'business_unit_id, business_units'),
    ('cost_centers',         'business_unit_id, business_units, client_id, clients'),
    ('bank_transfers',       'from_account_id, bank_accounts, to_account_id, bank_accounts'),
    ('bank_statement_lines', 'bank_account_id, bank_accounts')
  ) as t(tab, args)
  loop
    execute format('drop trigger if exists %I on public.%I', r.tab || '_validate_refs', r.tab);
    execute format(
      'create trigger %I before insert or update on public.%I for each row execute function public.validate_same_company_refs(%s)',
      r.tab || '_validate_refs', r.tab,
      (select string_agg(quote_literal(trim(x)), ', ') from unnest(string_to_array(r.args, ',')) x));
  end loop;
end $$;

-- company_id de transferências/linhas de extrato: se vazio (ex.: admin sem
-- empresa no perfil), herda da conta bancária.
create or replace function public.bank_child_fill_company()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.company_id is null then
    if tg_table_name = 'bank_transfers' then
      select company_id into new.company_id from public.bank_accounts where id = new.from_account_id;
    else
      select company_id into new.company_id from public.bank_accounts where id = new.bank_account_id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists bank_transfers_fill_company on public.bank_transfers;
create trigger bank_transfers_fill_company
  before insert on public.bank_transfers
  for each row execute function public.bank_child_fill_company();
drop trigger if exists bank_statement_lines_fill_company on public.bank_statement_lines;
create trigger bank_statement_lines_fill_company
  before insert on public.bank_statement_lines
  for each row execute function public.bank_child_fill_company();

-- ---------------------------------------------------------------------
-- 5. Cadastros (parties): copia o nome para o texto livre se vazio.
--    Argumento: coluna de texto (supplier / customer).
-- ---------------------------------------------------------------------
create or replace function public.party_fill_text()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_col  text := tg_argv[0];
  v_name text;
begin
  if new.party_id is not null and coalesce(btrim(to_jsonb(new) ->> v_col), '') = '' then
    select p.name into v_name from public.parties p
     where p.id = new.party_id and p.company_id = new.company_id;
    if v_name is not null then
      new := jsonb_populate_record(new, jsonb_build_object(v_col, v_name));
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists accounts_payable_party_text on public.accounts_payable;
create trigger accounts_payable_party_text
  before insert or update of party_id, supplier on public.accounts_payable
  for each row execute function public.party_fill_text('supplier');
drop trigger if exists accounts_receivable_party_text on public.accounts_receivable;
create trigger accounts_receivable_party_text
  before insert or update of party_id, customer on public.accounts_receivable
  for each row execute function public.party_fill_text('customer');
drop trigger if exists cash_transactions_party_text on public.cash_transactions;
create trigger cash_transactions_party_text
  before insert or update of party_id, supplier on public.cash_transactions
  for each row execute function public.party_fill_text('supplier');
drop trigger if exists client_cash_party_text on public.client_cash_entries;
create trigger client_cash_party_text
  before insert or update of party_id, supplier on public.client_cash_entries
  for each row execute function public.party_fill_text('supplier');
drop trigger if exists budget_items_party_text on public.budget_items;
create trigger budget_items_party_text
  before insert or update of party_id, supplier on public.budget_items
  for each row execute function public.party_fill_text('supplier');

-- ---------------------------------------------------------------------
-- 6. Status da obra (clients): status <-> active, end_date
-- ---------------------------------------------------------------------
-- migração de dados: clientes inativos
update public.clients set status = 'inativo' where active = false and status in ('ativo', 'em_andamento');

create or replace function public.clients_sync_status()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.active is false and new.status in ('ativo', 'em_andamento') then
      new.status := 'inativo';
    end if;
  else
    if new.status is distinct from old.status then
      -- reabertura: limpa a data de conclusão (salvo se informada no update)
      if old.status = 'concluido' and new.status in ('ativo', 'em_andamento')
         and new.end_date is not distinct from old.end_date then
        new.end_date := null;
      end if;
    elsif new.active is distinct from old.active then
      new.status := case
        when new.active and old.status in ('concluido', 'inativo') then 'ativo'
        when not new.active and old.status in ('ativo', 'em_andamento') then 'inativo'
        else old.status end;
    end if;
  end if;
  new.active := new.status in ('ativo', 'em_andamento');
  if new.status = 'concluido' and new.end_date is null then
    new.end_date := public.today_br();
  end if;
  return new;
end;
$$;

drop trigger if exists clients_status_sync on public.clients;
create trigger clients_status_sync
  before insert or update on public.clients
  for each row execute function public.clients_sync_status();

-- ---------------------------------------------------------------------
-- 7. Centros de custo
-- ---------------------------------------------------------------------
-- Nome livre na empresa (sufixo " (2)", " (3)"... se já existir)
create or replace function public.cost_center_free_name(p_company_id uuid, p_base text, p_exclude uuid default null)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_name text := p_base;
  n      int := 1;
begin
  while exists (select 1 from public.cost_centers cc
                 where cc.company_id = p_company_id and cc.name = v_name
                   and cc.id is distinct from p_exclude) loop
    n := n + 1;
    v_name := p_base || ' (' || n || ')';
  end loop;
  return v_name;
end;
$$;

-- Centro de custo da obra (cria ou sincroniza nome/unidade)
create or replace function public.clients_sync_cost_center()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text := 'Obra – ' || coalesce(nullif(btrim(new.obra_name), ''), new.name);
  v_cc   public.cost_centers%rowtype;
begin
  select * into v_cc from public.cost_centers
   where client_id = new.id and kind = 'obra'
   order by created_at, id limit 1;

  if v_cc.id is null then
    insert into public.cost_centers (company_id, name, kind, client_id, business_unit_id)
    values (new.company_id, public.cost_center_free_name(new.company_id, v_base), 'obra',
            new.id, new.business_unit_id);
  elsif tg_op = 'UPDATE' then
    if (new.name is distinct from old.name or new.obra_name is distinct from old.obra_name)
       and v_cc.name <> v_base then
      update public.cost_centers
         set name = public.cost_center_free_name(new.company_id, v_base, v_cc.id)
       where id = v_cc.id;
    end if;
    if new.business_unit_id is distinct from old.business_unit_id then
      update public.cost_centers set business_unit_id = new.business_unit_id where id = v_cc.id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists clients_cost_center on public.clients;
create trigger clients_cost_center
  after insert or update of name, obra_name, business_unit_id on public.clients
  for each row execute function public.clients_sync_cost_center();

-- Centros padrão da empresa
create or replace function public.create_default_cost_centers()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.cost_centers (company_id, name, kind)
  values (new.id, 'Administrativo', 'empresa'), (new.id, 'Comercial', 'empresa')
  on conflict (company_id, name) do nothing;
  return new;
end;
$$;

drop trigger if exists companies_default_cost_centers on public.companies;
create trigger companies_default_cost_centers
  after insert on public.companies
  for each row execute function public.create_default_cost_centers();

-- Dados existentes: centros padrão por empresa e centro de obra por cliente
insert into public.cost_centers (company_id, name, kind)
select c.id, v.name, 'empresa'
  from public.companies c
 cross join (values ('Administrativo'), ('Comercial')) v(name)
on conflict (company_id, name) do nothing;

do $$
declare r record;
begin
  for r in
    select c.* from public.clients c
     where not exists (select 1 from public.cost_centers cc where cc.client_id = c.id and cc.kind = 'obra')
     order by c.company_id, c.created_at, c.id
  loop
    insert into public.cost_centers (company_id, name, kind, client_id, business_unit_id)
    values (r.company_id,
            public.cost_center_free_name(r.company_id, 'Obra – ' || coalesce(nullif(btrim(r.obra_name), ''), r.name)),
            'obra', r.id, r.business_unit_id);
  end loop;
end $$;

-- Ligação centro de custo de obra <-> cliente nos lançamentos da empresa.
-- accounts_payable: client_id segue o centro de obra; client_id sem centro
-- => centro da obra. receivable/cash_transactions: só client->centro
-- (receivable tem client_id; cash_transactions não).
create or replace function public.link_cost_center_client()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_has_client boolean := tg_table_name in ('accounts_payable', 'accounts_receivable');
  v_new  jsonb := to_jsonb(new);
  v_cc   uuid := (v_new ->> 'cost_center_id')::uuid;
  v_cli  uuid := case when v_has_client then (v_new ->> 'client_id')::uuid end;
  v_old_cc  uuid;
  v_old_cli uuid;
  v_cc_cli  uuid;
  v_cc_kind text;
  v_changes jsonb := '{}'::jsonb;
begin
  if tg_op = 'UPDATE' then
    v_old_cc  := (to_jsonb(old) ->> 'cost_center_id')::uuid;
    v_old_cli := case when v_has_client then (to_jsonb(old) ->> 'client_id')::uuid end;
  end if;

  if not v_has_client then
    return new;
  end if;

  if v_cc is not null and (tg_op = 'INSERT' or v_cc is distinct from v_old_cc) then
    select kind, client_id into v_cc_kind, v_cc_cli
      from public.cost_centers where id = v_cc and company_id = new.company_id;
    if v_cc_kind = 'obra' and v_cc_cli is not null then
      if tg_table_name = 'accounts_payable' then
        v_changes := jsonb_build_object('client_id', v_cc_cli);
      end if;
    elsif tg_op = 'UPDATE' and tg_table_name = 'accounts_payable'
          and v_cli is not distinct from v_old_cli and v_old_cc is not null
          and exists (select 1 from public.cost_centers o
                       where o.id = v_old_cc and o.kind = 'obra' and o.client_id = v_old_cli) then
      -- trocou de um centro de obra para um centro da empresa: desvincula a obra
      v_changes := jsonb_build_object('client_id', null);
    end if;
  elsif v_cc is null and v_cli is not null
        and (tg_op = 'INSERT' or v_cli is distinct from v_old_cli)
        and (tg_op = 'INSERT' or v_old_cc is null) then
    select id into v_cc_cli from public.cost_centers
     where client_id = v_cli and kind = 'obra' and company_id = new.company_id
     order by created_at, id limit 1;
    if v_cc_cli is not null then
      v_changes := jsonb_build_object('cost_center_id', v_cc_cli);
    end if;
  end if;

  if v_changes <> '{}'::jsonb then
    new := jsonb_populate_record(new, v_changes);
  end if;
  return new;
end;
$$;

drop trigger if exists accounts_payable_obra_link on public.accounts_payable;
create trigger accounts_payable_obra_link
  before insert or update of cost_center_id, client_id on public.accounts_payable
  for each row execute function public.link_cost_center_client();
drop trigger if exists accounts_receivable_obra_link on public.accounts_receivable;
create trigger accounts_receivable_obra_link
  before insert or update of cost_center_id, client_id on public.accounts_receivable
  for each row execute function public.link_cost_center_client();

-- payable.client_id: mensagem amigável igual às demais (validação de 0003)
drop trigger if exists accounts_payable_check_client on public.accounts_payable;
create trigger accounts_payable_check_client
  before insert or update of client_id, company_id on public.accounts_payable
  for each row execute function public.check_client_company();

-- ---------------------------------------------------------------------
-- 8. Orçamento -> caixa: copia supplier/subcategory/payment_method/party_id
--    (mesmo comportamento e proteções de 0003)
-- ---------------------------------------------------------------------
create or replace function public.sync_budget_item_cash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('app.budget_sync', 'on', true);

  if tg_op = 'DELETE' then
    delete from public.client_cash_entries where budget_item_id = old.id;
    perform set_config('app.budget_sync', 'off', true);
    return old;
  end if;

  if new.status = 'comprado' and coalesce(new.total, 0) > 0 then
    insert into public.client_cash_entries
      (company_id, client_id, entry_date, category, description, type, amount, budget_item_id, created_by,
       supplier, subcategory, payment_method, party_id)
    values
      (new.company_id, new.client_id, new.item_date, new.category,
       'Orçamento: ' || new.description, 'saida', new.total, new.id, new.created_by,
       new.supplier, new.subcategory, new.payment_method, new.party_id)
    on conflict (budget_item_id) do update
      set company_id     = excluded.company_id,
          client_id      = excluded.client_id,
          entry_date     = excluded.entry_date,
          category       = excluded.category,
          description    = excluded.description,
          type           = 'saida',
          amount         = excluded.amount,
          supplier       = excluded.supplier,
          subcategory    = excluded.subcategory,
          payment_method = excluded.payment_method,
          party_id       = excluded.party_id;
  else
    delete from public.client_cash_entries where budget_item_id = new.id;
  end if;

  perform set_config('app.budget_sync', 'off', true);
  return new;
end;
$$;

-- Proteção dos lançamentos do orçamento: igual a 0003, mas permite o
-- "on delete set null" de party_id (exclusão de um cadastro).
create or replace function public.protect_budget_cash_entries()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('app.budget_sync', true), 'off') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' then
    if new.budget_item_id is not null then
      raise exception 'Lançamentos vinculados ao orçamento são gerados automaticamente'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.budget_item_id is not null or new.budget_item_id is not null then
      if new.party_id is null and old.party_id is not null
         and (to_jsonb(new) - 'party_id') = (to_jsonb(old) - 'party_id') then
        return new;  -- cadastro excluído (FK on delete set null)
      end if;
      raise exception 'Lançamento gerado pelo orçamento não pode ser editado; altere o item do orçamento'
        using errcode = '42501';
    end if;
    return new;
  end if;

  -- DELETE
  if old.budget_item_id is not null then
    if exists (select 1 from public.budget_items b where b.id = old.budget_item_id)
       and exists (select 1 from public.clients c where c.id = old.client_id)
       and exists (select 1 from public.companies co where co.id = old.company_id) then
      raise exception 'Lançamento gerado pelo orçamento não pode ser excluído; altere o item do orçamento'
        using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;

-- Dados existentes: preenche o favorecido das saídas geradas pelo orçamento
do $$
begin
  perform set_config('app.budget_sync', 'on', true);
  update public.client_cash_entries e
     set supplier = b.supplier
    from public.budget_items b
   where b.id = e.budget_item_id and e.supplier is null and b.supplier is not null;
  perform set_config('app.budget_sync', 'off', true);
end $$;

-- ---------------------------------------------------------------------
-- 9. Conciliação bancária
-- ---------------------------------------------------------------------
create or replace function public.bank_statement_reconcile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_comp uuid;
  v_acc  uuid;
  v_ok   boolean;
begin
  if new.status <> 'conciliado' then
    new.matched_kind  := null;
    new.matched_id    := null;
    new.reconciled_at := null;
    new.reconciled_by := null;
    return new;
  end if;

  if new.matched_kind is null or new.matched_id is null then
    raise exception 'Linha conciliada exige o lançamento casado (matched_kind e matched_id)'
      using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and old.status = 'conciliado'
     and new.matched_kind = old.matched_kind and new.matched_id = old.matched_id
     and new.bank_account_id = old.bank_account_id and new.company_id = old.company_id
     and new.amount = old.amount then
    return new;  -- nada de novo a validar
  end if;

  if new.matched_kind = 'payable' then
    if new.amount > 0 then
      raise exception 'Conta a pagar só concilia com débito' using errcode = '23514';
    end if;
    select company_id, bank_account_id into v_comp, v_acc from public.accounts_payable where id = new.matched_id;
  elsif new.matched_kind = 'receivable' then
    if new.amount < 0 then
      raise exception 'Conta a receber só concilia com crédito' using errcode = '23514';
    end if;
    select company_id, bank_account_id into v_comp, v_acc from public.accounts_receivable where id = new.matched_id;
  elsif new.matched_kind = 'cash_transaction' then
    select company_id, bank_account_id,
           (type = 'entrada') = (new.amount > 0)
      into v_comp, v_acc, v_ok
      from public.cash_transactions where id = new.matched_id;
    if v_comp is not null and not v_ok then
      raise exception 'Tipo do lançamento (entrada/saída) não confere com a linha do extrato' using errcode = '23514';
    end if;
  else -- transfer
    select company_id,
           case when new.amount < 0 then from_account_id else to_account_id end
      into v_comp, v_acc
      from public.bank_transfers where id = new.matched_id;
    if v_comp is not null and v_acc is distinct from new.bank_account_id then
      raise exception 'Transferência não corresponde a esta conta bancária' using errcode = '23514';
    end if;
  end if;

  if v_comp is null or v_comp <> new.company_id then
    raise exception 'Lançamento casado não encontrado nesta empresa' using errcode = '23503';
  end if;

  if new.matched_kind <> 'transfer' then
    if v_acc is null then
      if new.matched_kind = 'payable' then
        update public.accounts_payable set bank_account_id = new.bank_account_id where id = new.matched_id;
      elsif new.matched_kind = 'receivable' then
        update public.accounts_receivable set bank_account_id = new.bank_account_id where id = new.matched_id;
      else
        update public.cash_transactions set bank_account_id = new.bank_account_id where id = new.matched_id;
      end if;
    elsif v_acc <> new.bank_account_id then
      raise exception 'Lançamento casado pertence a outra conta bancária' using errcode = '23514';
    end if;
  end if;

  new.reconciled_at := coalesce(new.reconciled_at, now());
  new.reconciled_by := coalesce(new.reconciled_by, auth.uid());
  return new;
end;
$$;

drop trigger if exists bank_statement_lines_reconcile on public.bank_statement_lines;
create trigger bank_statement_lines_reconcile
  before insert or update on public.bank_statement_lines
  for each row execute function public.bank_statement_reconcile();

-- Lançamento casado excluído => linha volta a pendente
create or replace function public.bank_statement_unmatch_deleted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.bank_statement_lines
     set status = 'pendente'
   where matched_kind = tg_argv[0] and matched_id = old.id;
  return old;
end;
$$;

drop trigger if exists accounts_payable_unmatch on public.accounts_payable;
create trigger accounts_payable_unmatch after delete on public.accounts_payable
  for each row execute function public.bank_statement_unmatch_deleted('payable');
drop trigger if exists accounts_receivable_unmatch on public.accounts_receivable;
create trigger accounts_receivable_unmatch after delete on public.accounts_receivable
  for each row execute function public.bank_statement_unmatch_deleted('receivable');
drop trigger if exists cash_transactions_unmatch on public.cash_transactions;
create trigger cash_transactions_unmatch after delete on public.cash_transactions
  for each row execute function public.bank_statement_unmatch_deleted('cash_transaction');
drop trigger if exists bank_transfers_unmatch on public.bank_transfers;
create trigger bank_transfers_unmatch after delete on public.bank_transfers
  for each row execute function public.bank_statement_unmatch_deleted('transfer');

-- ---------------------------------------------------------------------
-- 10. Views (recriadas; todas security_invoker)
-- ---------------------------------------------------------------------
drop view if exists public.accounts_payable_view;
drop view if exists public.accounts_receivable_view;
drop view if exists public.clients_view;
drop view if exists public.client_cash_view;
drop view if exists public.obra_costs_view;
drop view if exists public.bank_account_balances_view;

create view public.accounts_payable_view
with (security_invoker = on) as
select
  ap.*,
  c.name      as category_name,
  c.dre_group as dre_group,
  case
    when ap.paid_date is not null then 'pago'
    when ap.due_date < public.today_br() then 'vencido'
    else 'pendente'
  end::text   as status,
  bu.name     as business_unit_name,
  cc.name     as cost_center_name,
  cc.kind     as cost_center_kind,
  cl.name     as client_name,
  pt.name     as party_name,
  ba.name     as bank_account_name,
  (ap.paid_date is null and ap.due_date = public.today_br()) as vence_hoje,
  case when ap.paid_date is null and ap.due_date < public.today_br()
       then public.today_br() - ap.due_date else 0 end::int as dias_atraso
from public.accounts_payable ap
left join public.categories c      on c.id  = ap.category_id
left join public.business_units bu on bu.id = ap.business_unit_id
left join public.cost_centers cc   on cc.id = ap.cost_center_id
left join public.clients cl        on cl.id = ap.client_id
left join public.parties pt        on pt.id = ap.party_id
left join public.bank_accounts ba  on ba.id = ap.bank_account_id;

create view public.accounts_receivable_view
with (security_invoker = on) as
select
  ar.*,
  c.name      as category_name,
  c.dre_group as dre_group,
  case
    when ar.received_date is not null then 'recebido'
    when ar.due_date < public.today_br() then 'vencido'
    else 'pendente'
  end::text   as status,
  bu.name     as business_unit_name,
  cc.name     as cost_center_name,
  cc.kind     as cost_center_kind,
  cl.name     as client_name,
  pt.name     as party_name,
  ba.name     as bank_account_name,
  (ar.received_date is null and ar.due_date = public.today_br()) as vence_hoje,
  case when ar.received_date is null and ar.due_date < public.today_br()
       then public.today_br() - ar.due_date else 0 end::int as dias_atraso
from public.accounts_receivable ar
left join public.categories c      on c.id  = ar.category_id
left join public.business_units bu on bu.id = ar.business_unit_id
left join public.cost_centers cc   on cc.id = ar.cost_center_id
left join public.clients cl        on cl.id = ar.client_id
left join public.parties pt        on pt.id = ar.party_id
left join public.bank_accounts ba  on ba.id = ar.bank_account_id;

create view public.client_cash_view
with (security_invoker = on) as
select
  e.id, e.company_id, e.client_id, e.entry_date, e.category, e.description,
  e.type, e.amount, e.budget_item_id, e.created_by, e.created_at,
  case when e.type = 'entrada' then e.amount else 0 end::numeric(14,2) as entrada,
  case when e.type = 'saida'   then e.amount else 0 end::numeric(14,2) as saida,
  case when e.type = 'entrada' then e.amount else -e.amount end::numeric(14,2) as valor,
  sum(case when e.type = 'entrada' then e.amount else -e.amount end)
    over (partition by e.client_id order by e.entry_date, e.created_at, e.id
          rows between unbounded preceding and current row)::numeric(14,2) as caixa,
  e.party_id, e.supplier, e.subcategory, e.payment_method, e.notes,
  p.name as party_name
from public.client_cash_entries e
left join public.parties p on p.id = e.party_id;

create view public.obra_costs_view
with (security_invoker = on) as
select
  c.id         as client_id,
  c.company_id,
  c.name       as client_name,
  c.obra_name,
  c.status,
  c.business_unit_id,
  coalesce(ce.saidas, 0)::numeric(14,2)   as total_caixinha_saidas,
  coalesce(j1.total, 0)::numeric(14,2)    as total_custos_j1,
  coalesce(j1.pagos, 0)::numeric(14,2)    as custos_j1_pagos,
  (coalesce(ce.saidas, 0) + coalesce(j1.total, 0))::numeric(14,2) as custo_total_obra,
  coalesce(ce.entradas, 0)::numeric(14,2) as total_aportes
from public.clients c
left join lateral (
  select sum(e.amount) filter (where e.type = 'saida')   as saidas,
         sum(e.amount) filter (where e.type = 'entrada') as entradas
    from public.client_cash_entries e
   where e.client_id = c.id
) ce on true
left join lateral (
  -- custos da J1 na obra: contas a pagar + lançamentos avulsos de SAÍDA com o
  -- centro de custo da obra (pagos com dinheiro da J1: não abatem a caixinha)
  select sum(v.total) as total, sum(v.pago) as pagos
    from (
      select p.amount as total,
             case when p.paid_date is not null then coalesce(p.paid_amount, p.amount) end as pago
        from public.accounts_payable p
        join public.cost_centers cc on cc.id = p.cost_center_id
       where cc.client_id = c.id and cc.kind = 'obra'
      union all
      select t.amount, t.amount
        from public.cash_transactions t
        join public.cost_centers cc on cc.id = t.cost_center_id
       where cc.client_id = c.id and cc.kind = 'obra' and t.type = 'saida'
    ) v
) j1 on true;

create view public.clients_view
with (security_invoker = on) as
select
  c.id, c.company_id, c.name, c.document, c.email, c.phone, c.address,
  c.notes, c.active, c.created_at,
  coalesce(ce.total_entradas, 0)::numeric(14,2) as total_entradas,
  coalesce(ce.total_saidas, 0)::numeric(14,2)   as total_saidas,
  (coalesce(ce.total_entradas, 0) - coalesce(ce.total_saidas, 0))::numeric(14,2) as saldo,
  coalesce(bi.total_orcado, 0)::numeric(14,2)   as total_orcado,
  coalesce(bi.total_comprado, 0)::numeric(14,2) as total_comprado,
  c.status, c.obra_name, c.start_date, c.end_date, c.cash_number, c.business_unit_id,
  bu.name as business_unit_name,
  coalesce(j1.total, 0)::numeric(14,2) as custos_j1,
  (coalesce(ce.total_saidas, 0) + coalesce(j1.total, 0))::numeric(14,2) as custo_total_obra
from public.clients c
left join public.business_units bu on bu.id = c.business_unit_id
left join lateral (
  select sum(e.amount) filter (where e.type = 'entrada') as total_entradas,
         sum(e.amount) filter (where e.type = 'saida')   as total_saidas
    from public.client_cash_entries e
   where e.client_id = c.id
) ce on true
left join lateral (
  select sum(b.total) filter (where b.status <> 'cancelado') as total_orcado,
         sum(b.total) filter (where b.status = 'comprado')   as total_comprado
    from public.budget_items b
   where b.client_id = c.id
) bi on true
left join lateral (
  select sum(v.amount) as total
    from (
      select p.amount
        from public.accounts_payable p
        join public.cost_centers cc on cc.id = p.cost_center_id
       where cc.client_id = c.id and cc.kind = 'obra'
      union all
      select t.amount
        from public.cash_transactions t
        join public.cost_centers cc on cc.id = t.cost_center_id
       where cc.client_id = c.id and cc.kind = 'obra' and t.type = 'saida'
    ) v
) j1 on true;

create view public.bank_account_balances_view
with (security_invoker = on) as
select
  b.id as bank_account_id,
  b.company_id,
  b.name,
  b.bank_name,
  b.business_unit_id,
  b.active,
  b.initial_balance,
  b.initial_balance_date,
  s.saldo_sistema,
  x.saldo_extrato,
  (s.saldo_sistema - x.saldo_extrato)::numeric(14,2) as diferenca,
  x.linhas_pendentes,
  x.ultima_importacao
from public.bank_accounts b
cross join lateral (
  select (b.initial_balance
    + coalesce((select sum(coalesce(r.received_amount, r.amount)) from public.accounts_receivable r
                 where r.bank_account_id = b.id and r.received_date is not null
                   and r.received_date >= b.initial_balance_date), 0)
    - coalesce((select sum(coalesce(p.paid_amount, p.amount)) from public.accounts_payable p
                 where p.bank_account_id = b.id and p.paid_date is not null
                   and p.paid_date >= b.initial_balance_date), 0)
    + coalesce((select sum(case when t.type = 'entrada' then t.amount else -t.amount end)
                  from public.cash_transactions t
                 where t.bank_account_id = b.id and t.transaction_date >= b.initial_balance_date), 0)
    + coalesce((select sum(t.amount) from public.bank_transfers t
                 where t.to_account_id = b.id and t.transfer_date >= b.initial_balance_date), 0)
    - coalesce((select sum(t.amount) from public.bank_transfers t
                 where t.from_account_id = b.id and t.transfer_date >= b.initial_balance_date), 0)
  )::numeric(14,2) as saldo_sistema
) s
cross join lateral (
  select (b.initial_balance + coalesce(sum(l.amount), 0))::numeric(14,2) as saldo_extrato,
         count(*) filter (where l.status = 'pendente')::int as linhas_pendentes,
         max(l.created_at) as ultima_importacao
    from public.bank_statement_lines l
   where l.bank_account_id = b.id
) x;

-- ---------------------------------------------------------------------
-- 11. RPCs de relatório com p_business_unit_id
--     null = Todas (unidades + registros sem unidade);
--     '00000000-0000-0000-0000-000000000000' = só registros SEM unidade
--     (pílula "Sem unidade" do frontend; útil para classificar dados da V1).
-- ---------------------------------------------------------------------
drop function if exists public.rpc_dre_vs_cash(date, date, uuid);
drop function if exists public.rpc_dre_summary(date, date, uuid);
drop function if exists public.rpc_dre(date, date, uuid);
drop function if exists public.rpc_cash_flow_projection(date, date, uuid);
drop function if exists public.rpc_cash_flow(date, date, uuid);
drop function if exists public.rpc_company_dashboard(uuid);

create or replace function public.rpc_cash_flow(
  p_start date, p_end date, p_company_id uuid default null, p_business_unit_id uuid default null)
returns table (month date, entradas numeric, saidas numeric, saldo numeric, saldo_acumulado numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  months as (
    select gs::date as month
      from generate_series(date_trunc('month', p_start), date_trunc('month', p_end), interval '1 month') gs
  ),
  mov as (
    select date_trunc('month', r.received_date)::date as month,
           coalesce(r.received_amount, r.amount) as entrada, 0::numeric as saida
      from public.accounts_receivable r, cid
     where r.company_id = cid.id and r.received_date is not null
       and r.received_date between p_start and p_end
       and (p_business_unit_id is null or r.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', p.paid_date)::date, 0, coalesce(p.paid_amount, p.amount)
      from public.accounts_payable p, cid
     where p.company_id = cid.id and p.paid_date is not null
       and p.paid_date between p_start and p_end
       and (p_business_unit_id is null or p.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', t.transaction_date)::date,
           case when t.type = 'entrada' then t.amount else 0 end,
           case when t.type = 'saida'   then t.amount else 0 end
      from public.cash_transactions t, cid
     where t.company_id = cid.id
       and t.transaction_date between p_start and p_end
       and (p_business_unit_id is null or t.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
  ),
  agg as (
    select m.month,
           coalesce(sum(v.entrada), 0)::numeric(14,2) as entradas,
           coalesce(sum(v.saida), 0)::numeric(14,2)   as saidas
      from months m
      left join mov v on v.month = m.month
     group by m.month
  )
  select a.month, a.entradas, a.saidas,
         (a.entradas - a.saidas)::numeric(14,2) as saldo,
         sum(a.entradas - a.saidas) over (order by a.month)::numeric(14,2) as saldo_acumulado
    from agg a
   order by a.month;
$$;

create or replace function public.rpc_cash_flow_projection(
  p_start date, p_end date, p_company_id uuid default null, p_business_unit_id uuid default null)
returns table (month date, entradas numeric, saidas numeric, saldo numeric, saldo_acumulado numeric,
               entradas_previstas numeric, saidas_previstas numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  realizado as (
    select * from public.rpc_cash_flow(p_start, p_end, p_company_id, p_business_unit_id)
  ),
  prev as (
    select date_trunc('month', r.due_date)::date as month,
           r.amount as entrada, 0::numeric as saida
      from public.accounts_receivable r, cid
     where r.company_id = cid.id and r.received_date is null
       and r.due_date between p_start and p_end
       and (p_business_unit_id is null or r.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', p.due_date)::date, 0, p.amount
      from public.accounts_payable p, cid
     where p.company_id = cid.id and p.paid_date is null
       and p.due_date between p_start and p_end
       and (p_business_unit_id is null or p.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
  ),
  agg as (
    select r.month, r.entradas, r.saidas,
           coalesce(sum(v.entrada), 0)::numeric(14,2) as entradas_previstas,
           coalesce(sum(v.saida), 0)::numeric(14,2)   as saidas_previstas
      from realizado r
      left join prev v on v.month = r.month
     group by r.month, r.entradas, r.saidas
  )
  select a.month, a.entradas, a.saidas,
         (a.entradas + a.entradas_previstas - a.saidas - a.saidas_previstas)::numeric(14,2) as saldo,
         sum(a.entradas + a.entradas_previstas - a.saidas - a.saidas_previstas)
           over (order by a.month)::numeric(14,2) as saldo_acumulado,
         a.entradas_previstas, a.saidas_previstas
    from agg a
   order by a.month;
$$;

create or replace function public.rpc_dre(
  p_start date, p_end date, p_company_id uuid default null, p_business_unit_id uuid default null)
returns table (month date, dre_group public.dre_group, category_name text, total numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  base as (
    select date_trunc('month', r.competence_date)::date as month,
           coalesce(c.dre_group, 'receita_bruta'::public.dre_group) as dre_group,
           coalesce(c.name, 'Sem categoria') as category_name,
           r.amount as total
      from public.accounts_receivable r
      join cid on r.company_id = cid.id
      left join public.categories c on c.id = r.category_id
     where r.competence_date between p_start and p_end
       and (p_business_unit_id is null or r.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', p.competence_date)::date,
           coalesce(c.dre_group, 'despesas_operacionais'::public.dre_group),
           coalesce(c.name, 'Sem categoria'),
           p.amount
      from public.accounts_payable p
      join cid on p.company_id = cid.id
      left join public.categories c on c.id = p.category_id
     where p.competence_date between p_start and p_end
       and (p_business_unit_id is null or p.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', t.transaction_date)::date,
           coalesce(c.dre_group, case when t.type = 'entrada' then 'receita_bruta'::public.dre_group
                                      else 'despesas_operacionais'::public.dre_group end),
           coalesce(c.name, 'Sem categoria'),
           t.amount
      from public.cash_transactions t
      join cid on t.company_id = cid.id
      left join public.categories c on c.id = t.category_id
     where t.transaction_date between p_start and p_end
       and (p_business_unit_id is null or t.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
  )
  select b.month, b.dre_group, b.category_name, sum(b.total)::numeric(14,2) as total
    from base b
   group by b.month, b.dre_group, b.category_name
   order by b.month, b.dre_group, b.category_name;
$$;

create or replace function public.rpc_dre_summary(
  p_start date, p_end date, p_company_id uuid default null, p_business_unit_id uuid default null)
returns table (month date, receita_bruta numeric, deducoes numeric, receita_liquida numeric,
               custos numeric, lucro_bruto numeric, despesas_operacionais numeric,
               resultado_operacional numeric, resultado_financeiro numeric,
               impostos numeric, resultado_liquido numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with months as (
    select gs::date as month
      from generate_series(date_trunc('month', p_start), date_trunc('month', p_end), interval '1 month') gs
  ),
  g as (
    select m.month,
      coalesce(sum(d.total) filter (where d.dre_group = 'receita_bruta'), 0)         as rb,
      coalesce(sum(d.total) filter (where d.dre_group = 'deducoes'), 0)              as ded,
      coalesce(sum(d.total) filter (where d.dre_group = 'custos'), 0)                as cus,
      coalesce(sum(d.total) filter (where d.dre_group = 'despesas_operacionais'), 0) as dop,
      coalesce(sum(d.total) filter (where d.dre_group = 'receitas_financeiras'), 0)  as rfin,
      coalesce(sum(d.total) filter (where d.dre_group = 'despesas_financeiras'), 0)  as dfin,
      coalesce(sum(d.total) filter (where d.dre_group = 'impostos'), 0)              as imp
    from months m
    left join public.rpc_dre(p_start, p_end, p_company_id, p_business_unit_id) d on d.month = m.month
    group by m.month
  )
  select g.month,
         g.rb::numeric(14,2),
         g.ded::numeric(14,2),
         (g.rb - g.ded)::numeric(14,2)                                   as receita_liquida,
         g.cus::numeric(14,2),
         (g.rb - g.ded - g.cus)::numeric(14,2)                           as lucro_bruto,
         g.dop::numeric(14,2),
         (g.rb - g.ded - g.cus - g.dop)::numeric(14,2)                   as resultado_operacional,
         (g.rfin - g.dfin)::numeric(14,2)                                as resultado_financeiro,
         g.imp::numeric(14,2),
         (g.rb - g.ded - g.cus - g.dop + g.rfin - g.dfin - g.imp)::numeric(14,2) as resultado_liquido
    from g
   order by g.month;
$$;

create or replace function public.rpc_dre_vs_cash(
  p_start date, p_end date, p_company_id uuid default null, p_business_unit_id uuid default null)
returns table (month date, resultado_dre numeric, saldo_caixa numeric, diferenca numeric)
language sql
stable
security invoker
set search_path = public
as $$
  select d.month,
         d.resultado_liquido                         as resultado_dre,
         c.saldo                                     as saldo_caixa,
         (d.resultado_liquido - c.saldo)::numeric(14,2) as diferenca
    from public.rpc_dre_summary(p_start, p_end, p_company_id, p_business_unit_id) d
    join public.rpc_cash_flow(p_start, p_end, p_company_id, p_business_unit_id) c on c.month = d.month
   order by d.month;
$$;

-- Dashboard: campos atuais + alertas do dia (§8)
--   vence_hoje_*         : em aberto com vencimento hoje
--   pendentes_7d_*       : em aberto vencendo de amanhã até hoje+7
create or replace function public.rpc_company_dashboard(
  p_company_id uuid default null, p_business_unit_id uuid default null)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  d as (
    select public.today_br() as hoje,
           date_trunc('month', public.today_br())::date as ini,
           (date_trunc('month', public.today_br()) + interval '1 month - 1 day')::date as fim
  ),
  pg as (
    select p.* from public.accounts_payable p, cid
     where p.company_id = cid.id
       and (p_business_unit_id is null or p.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
  ),
  rc as (
    select r.* from public.accounts_receivable r, cid
     where r.company_id = cid.id
       and (p_business_unit_id is null or r.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
  ),
  ct as (
    select t.* from public.cash_transactions t, cid
     where t.company_id = cid.id
       and (p_business_unit_id is null or t.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
  )
  select json_build_object(
    'a_pagar_mes', (select coalesce(sum(p.amount), 0) from pg p, d
                     where p.paid_date is null and p.due_date between d.ini and d.fim),
    'a_receber_mes', (select coalesce(sum(r.amount), 0) from rc r, d
                       where r.received_date is null and r.due_date between d.ini and d.fim),
    'vencidos_pagar', (select coalesce(sum(p.amount), 0) from pg p, d
                        where p.paid_date is null and p.due_date < d.hoje),
    'vencidos_receber', (select coalesce(sum(r.amount), 0) from rc r, d
                          where r.received_date is null and r.due_date < d.hoje),
    'qtd_vencidos_pagar', (select count(*) from pg p, d
                            where p.paid_date is null and p.due_date < d.hoje),
    'qtd_vencidos_receber', (select count(*) from rc r, d
                              where r.received_date is null and r.due_date < d.hoje),
    'saldo_caixa_total', (
        (select coalesce(sum(coalesce(r.received_amount, r.amount)), 0) from rc r where r.received_date is not null)
      - (select coalesce(sum(coalesce(p.paid_amount, p.amount)), 0) from pg p where p.paid_date is not null)
      + (select coalesce(sum(case when t.type = 'entrada' then t.amount else -t.amount end), 0) from ct t)),
    'total_clientes', (select count(*) from public.clients c, cid
                        where c.company_id = cid.id and c.active
                          and (p_business_unit_id is null or c.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))),
    'vence_hoje_pagar', (select coalesce(sum(p.amount), 0) from pg p, d
                          where p.paid_date is null and p.due_date = d.hoje),
    'qtd_vence_hoje_pagar', (select count(*) from pg p, d
                              where p.paid_date is null and p.due_date = d.hoje),
    'vence_hoje_receber', (select coalesce(sum(r.amount), 0) from rc r, d
                            where r.received_date is null and r.due_date = d.hoje),
    'qtd_vence_hoje_receber', (select count(*) from rc r, d
                                where r.received_date is null and r.due_date = d.hoje),
    'pendentes_7d_pagar', (select coalesce(sum(p.amount), 0) from pg p, d
                            where p.paid_date is null and p.due_date between d.hoje + 1 and d.hoje + 7),
    'qtd_pendentes_7d_pagar', (select count(*) from pg p, d
                                where p.paid_date is null and p.due_date between d.hoje + 1 and d.hoje + 7),
    'pendentes_7d_receber', (select coalesce(sum(r.amount), 0) from rc r, d
                              where r.received_date is null and r.due_date between d.hoje + 1 and d.hoje + 7),
    'qtd_pendentes_7d_receber', (select count(*) from rc r, d
                                  where r.received_date is null and r.due_date between d.hoje + 1 and d.hoje + 7)
  );
$$;

-- ---------------------------------------------------------------------
-- 12. Sugestões de conciliação
-- ---------------------------------------------------------------------
create or replace function public.rpc_reconciliation_suggestions(p_bank_account_id uuid)
returns table (line_id uuid, kind text, record_id uuid, record_date date, description text,
               party text, amount numeric, score int)
language sql
stable
security invoker
set search_path = public
as $$
  with lines as (
    select l.* from public.bank_statement_lines l
     where l.bank_account_id = p_bank_account_id and l.status = 'pendente'
  ),
  cand as (
    -- débitos
    select 'payable'::text as kind, p.id as record_id, p.company_id, p.paid_date as record_date,
           p.description, coalesce(pt.name, p.supplier) as party,
           -coalesce(p.paid_amount, p.amount) as signed_amount, p.bank_account_id as acc
      from public.accounts_payable p
      left join public.parties pt on pt.id = p.party_id
     where p.paid_date is not null
       and (p.bank_account_id is null or p.bank_account_id = p_bank_account_id)
    union all
    select 'receivable', r.id, r.company_id, r.received_date, r.description,
           coalesce(pt.name, r.customer), coalesce(r.received_amount, r.amount), r.bank_account_id
      from public.accounts_receivable r
      left join public.parties pt on pt.id = r.party_id
     where r.received_date is not null
       and (r.bank_account_id is null or r.bank_account_id = p_bank_account_id)
    union all
    select 'cash_transaction', t.id, t.company_id, t.transaction_date, t.description,
           coalesce(pt.name, t.supplier),
           case when t.type = 'entrada' then t.amount else -t.amount end, t.bank_account_id
      from public.cash_transactions t
      left join public.parties pt on pt.id = t.party_id
     where t.bank_account_id is null or t.bank_account_id = p_bank_account_id
    union all
    select 'transfer', t.id, t.company_id, t.transfer_date, coalesce(t.description, 'Transferência'),
           b.name, -t.amount, t.from_account_id
      from public.bank_transfers t
      join public.bank_accounts b on b.id = t.to_account_id
     where t.from_account_id = p_bank_account_id
    union all
    select 'transfer', t.id, t.company_id, t.transfer_date, coalesce(t.description, 'Transferência'),
           b.name, t.amount, t.to_account_id
      from public.bank_transfers t
      join public.bank_accounts b on b.id = t.from_account_id
     where t.to_account_id = p_bank_account_id
  ),
  livres as (
    select c.* from cand c
     where not exists (
       select 1 from public.bank_statement_lines x
        where x.status = 'conciliado' and x.matched_kind = c.kind and x.matched_id = c.record_id
          and (c.kind <> 'transfer' or x.bank_account_id = p_bank_account_id))
  )
  select l.id as line_id, c.kind, c.record_id, c.record_date, c.description, c.party,
         abs(c.signed_amount)::numeric(14,2) as amount,
         (50
          + case when c.record_date = l.line_date then 30
                 else greatest(0, 20 - 4 * abs(c.record_date - l.line_date)) end
          + case when c.acc = p_bank_account_id then 10 else 0 end
          + case when exists (
                   select 1
                     from regexp_split_to_table(lower(coalesce(c.description, '') || ' ' || coalesce(c.party, '')),
                                                '[^[:alnum:]]+') w
                    where length(w) >= 4 and position(w in lower(l.description)) > 0)
                 then 10 else 0 end)::int as score
    from lines l
    join livres c
      on c.company_id = l.company_id
     and c.signed_amount = l.amount
     and c.record_date between l.line_date - 5 and l.line_date + 5
   order by l.line_date, l.id, score desc, c.record_date;
$$;

-- ---------------------------------------------------------------------
-- 13. RLS, policies e grants dos objetos novos
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['business_units', 'cost_centers', 'bank_accounts', 'bank_transfers',
                           'bank_statement_lines', 'parties'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_company_access', t);
    execute format($p$create policy %I on public.%I for all to authenticated
      using (public.is_admin() or company_id = public.current_company_id())
      with check (public.is_admin() or company_id = public.current_company_id())$p$,
      t || '_company_access', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

grant select on public.accounts_payable_view, public.accounts_receivable_view, public.clients_view,
                public.client_cash_view, public.obra_costs_view, public.bank_account_balances_view
  to authenticated;
grant all on public.accounts_payable_view, public.accounts_receivable_view, public.clients_view,
             public.client_cash_view, public.obra_costs_view, public.bank_account_balances_view
  to service_role;
revoke all on public.accounts_payable_view, public.accounts_receivable_view, public.clients_view,
              public.client_cash_view, public.obra_costs_view, public.bank_account_balances_view
  from anon;

revoke all on function public.rpc_cash_flow(date, date, uuid, uuid) from public;
revoke all on function public.rpc_cash_flow_projection(date, date, uuid, uuid) from public;
revoke all on function public.rpc_dre(date, date, uuid, uuid) from public;
revoke all on function public.rpc_dre_summary(date, date, uuid, uuid) from public;
revoke all on function public.rpc_dre_vs_cash(date, date, uuid, uuid) from public;
revoke all on function public.rpc_company_dashboard(uuid, uuid) from public;
revoke all on function public.rpc_reconciliation_suggestions(uuid) from public;

grant execute on function public.rpc_cash_flow(date, date, uuid, uuid) to authenticated, service_role;
grant execute on function public.rpc_cash_flow_projection(date, date, uuid, uuid) to authenticated, service_role;
grant execute on function public.rpc_dre(date, date, uuid, uuid) to authenticated, service_role;
grant execute on function public.rpc_dre_summary(date, date, uuid, uuid) to authenticated, service_role;
grant execute on function public.rpc_dre_vs_cash(date, date, uuid, uuid) to authenticated, service_role;
grant execute on function public.rpc_company_dashboard(uuid, uuid) to authenticated, service_role;
grant execute on function public.rpc_reconciliation_suggestions(uuid) to authenticated, service_role;

-- helper interno (security definer): não exposto pela API
revoke all on function public.cost_center_free_name(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.cost_center_free_name(uuid, text, uuid) to service_role;

-- ---------------------------------------------------------------------
-- 14. Endurecimento final de permissões (igual ao fim de 0004, agora
--     cobrindo também os objetos criados aqui)
-- ---------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           p.prorettype = 'pg_catalog.trigger'::regtype as is_trigger
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.is_trigger then
      execute format('revoke all on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;

revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- PostgREST (API do Supabase) recarrega o schema: colunas, views e RPCs novas
-- ficam disponíveis na hora (sem isso o app pode ver "column not found" por
-- alguns minutos). Só tem efeito no COMMIT.
notify pgrst, 'reload schema';

-- ===================== supabase/migrations/0006_debito_em_conta.sql =====================
-- =====================================================================
-- Prumo — 0006_debito_em_conta.sql
-- Forma de pagamento "Débito em conta": a caixinha da obra e os itens do
-- orçamento passam a guardar a conta bancária de onde o valor saiu.
-- (Contas a pagar/receber e lançamentos avulsos já tinham bank_account_id.)
--
-- ADITIVA e re-executável: só cria colunas, recria funções/triggers e
-- acrescenta colunas no fim de client_cash_view. Não apaga dados.
-- Informativo: a conta da caixinha NÃO entra no saldo dos bancos nem na
-- conciliação (a caixinha é o dinheiro do cliente).
-- =====================================================================

alter table public.client_cash_entries
  add column if not exists bank_account_id uuid references public.bank_accounts (id) on delete set null;

alter table public.budget_items
  add column if not exists bank_account_id uuid references public.bank_accounts (id) on delete set null;

create index if not exists client_cash_entries_bank_idx on public.client_cash_entries (bank_account_id);
create index if not exists budget_items_bank_idx        on public.budget_items (bank_account_id);

-- a conta precisa ser da mesma empresa (mesma validação genérica da V2)
drop trigger if exists client_cash_entries_validate_refs on public.client_cash_entries;
create trigger client_cash_entries_validate_refs
  before insert or update on public.client_cash_entries
  for each row execute function public.validate_same_company_refs('party_id', 'parties', 'bank_account_id', 'bank_accounts');

drop trigger if exists budget_items_validate_refs on public.budget_items;
create trigger budget_items_validate_refs
  before insert or update on public.budget_items
  for each row execute function public.validate_same_company_refs('party_id', 'parties', 'bank_account_id', 'bank_accounts');

-- Orçamento -> caixa: também copia a conta bancária
create or replace function public.sync_budget_item_cash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('app.budget_sync', 'on', true);

  if tg_op = 'DELETE' then
    delete from public.client_cash_entries where budget_item_id = old.id;
    perform set_config('app.budget_sync', 'off', true);
    return old;
  end if;

  if new.status = 'comprado' and coalesce(new.total, 0) > 0 then
    insert into public.client_cash_entries
      (company_id, client_id, entry_date, category, description, type, amount, budget_item_id, created_by,
       supplier, subcategory, payment_method, party_id, bank_account_id)
    values
      (new.company_id, new.client_id, new.item_date, new.category,
       'Orçamento: ' || new.description, 'saida', new.total, new.id, new.created_by,
       new.supplier, new.subcategory, new.payment_method, new.party_id, new.bank_account_id)
    on conflict (budget_item_id) do update
      set company_id      = excluded.company_id,
          client_id       = excluded.client_id,
          entry_date      = excluded.entry_date,
          category        = excluded.category,
          description     = excluded.description,
          type            = 'saida',
          amount          = excluded.amount,
          supplier        = excluded.supplier,
          subcategory     = excluded.subcategory,
          payment_method  = excluded.payment_method,
          party_id        = excluded.party_id,
          bank_account_id = excluded.bank_account_id;
  else
    delete from public.client_cash_entries where budget_item_id = new.id;
  end if;

  perform set_config('app.budget_sync', 'off', true);
  return new;
end;
$$;

-- Proteção dos lançamentos do orçamento: permite o "on delete set null" de
-- party_id e de bank_account_id (exclusão de um cadastro ou de uma conta).
create or replace function public.protect_budget_cash_entries()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('app.budget_sync', true), 'off') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' then
    if new.budget_item_id is not null then
      raise exception 'Lançamentos vinculados ao orçamento são gerados automaticamente'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.budget_item_id is not null or new.budget_item_id is not null then
      if (new.party_id is null or new.party_id is not distinct from old.party_id)
         and (new.bank_account_id is null or new.bank_account_id is not distinct from old.bank_account_id)
         and (to_jsonb(new) - 'party_id' - 'bank_account_id') = (to_jsonb(old) - 'party_id' - 'bank_account_id')
         and (to_jsonb(new) <> to_jsonb(old)) then
        return new;  -- cadastro/conta excluídos (FK on delete set null)
      end if;
      raise exception 'Lançamento gerado pelo orçamento não pode ser editado; altere o item do orçamento'
        using errcode = '42501';
    end if;
    return new;
  end if;

  -- DELETE
  if old.budget_item_id is not null then
    if exists (select 1 from public.budget_items b where b.id = old.budget_item_id)
       and exists (select 1 from public.clients c where c.id = old.client_id)
       and exists (select 1 from public.companies co where co.id = old.company_id) then
      raise exception 'Lançamento gerado pelo orçamento não pode ser excluído; altere o item do orçamento'
        using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;

-- Saídas já geradas pelo orçamento herdam a conta do item (se houver)
do $$
begin
  perform set_config('app.budget_sync', 'on', true);
  update public.client_cash_entries e
     set bank_account_id = b.bank_account_id
    from public.budget_items b
   where e.budget_item_id = b.id
     and b.bank_account_id is not null
     and e.bank_account_id is distinct from b.bank_account_id;
  perform set_config('app.budget_sync', 'off', true);
end $$;

-- Caixinha: colunas novas no FIM da view (create or replace mantém grants)
create or replace view public.client_cash_view
with (security_invoker = on) as
select
  e.id, e.company_id, e.client_id, e.entry_date, e.category, e.description,
  e.type, e.amount, e.budget_item_id, e.created_by, e.created_at,
  case when e.type = 'entrada' then e.amount else 0 end::numeric(14,2) as entrada,
  case when e.type = 'saida'   then e.amount else 0 end::numeric(14,2) as saida,
  case when e.type = 'entrada' then e.amount else -e.amount end::numeric(14,2) as valor,
  sum(case when e.type = 'entrada' then e.amount else -e.amount end)
    over (partition by e.client_id order by e.entry_date, e.created_at, e.id
          rows between unbounded preceding and current row)::numeric(14,2) as caixa,
  e.party_id, e.supplier, e.subcategory, e.payment_method, e.notes,
  p.name as party_name,
  e.bank_account_id,
  ba.name as bank_account_name,
  ba.bank_name as bank_name
from public.client_cash_entries e
left join public.parties p        on p.id  = e.party_id
left join public.bank_accounts ba on ba.id = e.bank_account_id;

-- Endurecimento (mesmo padrão de 0004/0005)
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           p.prorettype = 'pg_catalog.trigger'::regtype as is_trigger
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.is_trigger then
      execute format('revoke all on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;

revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

notify pgrst, 'reload schema';

-- ===================== supabase/migrations/0007_plano_de_contas.sql =====================
-- =====================================================================
-- Prumo — 0007_plano_de_contas.sql
-- Plano de contas com CATEGORIAS e SUBCATEGORIAS (Contas a Pagar, DRE e
-- Fluxo de Caixa):
--   1 Operacionais   2 Administrativas   3 Marketing   4 Financeiros
--   5 Pessoal        6 Cto               7 Utilities   8 Terceiros
--
-- * categories ganha parent_id (subcategoria), code ("1", "1.1"...),
--   sort_order e active. Só 2 níveis. A subcategoria herda o tipo e o
--   grupo da DRE da categoria (pode ter grupo próprio: "Impostos" vai para
--   Deduções, "Tarifas Bancárias" para Despesas financeiras).
-- * Lançamentos apontam para a subcategoria (category_id); o texto
--   "subcategory" é preenchido com o nome dela.
-- * Empresas existentes recebem o plano; as categorias de despesa padrão
--   antigas são migradas (Aluguel -> Cto/Aluguel, Salários -> Pessoal/
--   Salário, Juros e tarifas -> Financeiros/Tarifas Bancárias, Impostos
--   sobre vendas e IRPJ/CSLL -> Financeiros/Impostos; Marketing vira a
--   categoria Marketing). Materiais e Mão de obra (custos de obra) e as
--   receitas continuam.
-- * rpc_dre devolve também a subcategoria; rpc_cash_flow_by_category é nova.
--
-- ADITIVA e re-executável. Não apaga lançamentos.
-- =====================================================================

alter table public.categories
  add column if not exists parent_id  uuid references public.categories (id) on delete cascade,
  add column if not exists code       text,
  add column if not exists sort_order integer not null default 0,
  add column if not exists active     boolean not null default true;

create index if not exists categories_parent_idx on public.categories (parent_id);

-- Subcategoria: mesma empresa e mesmo tipo da categoria; só 2 níveis;
-- grupo da DRE herdado quando não informado.
create or replace function public.categories_hierarchy()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare p public.categories;
begin
  if new.parent_id is null then
    return new;
  end if;
  select * into p from public.categories where id = new.parent_id;
  if p.id is null or p.company_id <> new.company_id then
    raise exception 'Categoria principal inválida para esta empresa' using errcode = '23503';
  end if;
  if p.parent_id is not null then
    raise exception 'Subcategoria não pode ter subcategorias' using errcode = '23514';
  end if;
  if new.id = new.parent_id then
    raise exception 'Categoria não pode ser subcategoria dela mesma' using errcode = '23514';
  end if;
  new.type := p.type;
  if tg_op = 'INSERT' and new.dre_group is null then
    new.dre_group := p.dre_group;
  end if;
  return new;
end;
$$;

-- dre_group continua NOT NULL; na inserção de subcategoria sem grupo o
-- default abaixo é trocado pelo da categoria (a coluna aceita null só
-- até o trigger rodar).
alter table public.categories alter column dre_group drop not null;

drop trigger if exists categories_hierarchy on public.categories;
create trigger categories_hierarchy
  before insert or update of parent_id, type, dre_group, company_id on public.categories
  for each row execute function public.categories_hierarchy();

create or replace function public.categories_require_group()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.dre_group is null then
    raise exception 'Informe o grupo da DRE' using errcode = '23502';
  end if;
  return new;
end;
$$;

-- roda depois de categories_hierarchy (ordem alfabética dos triggers)
drop trigger if exists categories_require_group on public.categories;
create trigger categories_require_group
  before insert or update on public.categories
  for each row execute function public.categories_require_group();

-- Categoria com subcategorias: o tipo muda junto (o grupo da DRE das
-- subcategorias que seguiam o da categoria também acompanha).
create or replace function public.categories_cascade_parent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.parent_id is null and (new.type is distinct from old.type or new.dre_group is distinct from old.dre_group) then
    update public.categories
       set type = new.type,
           dre_group = case when dre_group = old.dre_group then new.dre_group else dre_group end
     where parent_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists categories_cascade_parent on public.categories;
create trigger categories_cascade_parent
  after update of type, dre_group on public.categories
  for each row execute function public.categories_cascade_parent();

-- Nomes únicos por nível (ignora maiúsculas/acentos não — só caixa)
create unique index if not exists categories_unique_name
  on public.categories (company_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

-- ---------------------------------------------------------------------
-- Plano de contas padrão
-- ---------------------------------------------------------------------
create or replace function public.apply_category_plan(p_company_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  s record;
  v_parent uuid;
  v_child uuid;
  v_old uuid;
begin
  -- categorias (grupo da DRE de cada uma)
  for g in
    select * from (values
      ('1', 'Operacionais',    'despesas_operacionais'),
      ('2', 'Administrativas', 'despesas_operacionais'),
      ('3', 'Marketing',       'despesas_operacionais'),
      ('4', 'Financeiros',     'despesas_financeiras'),
      ('5', 'Pessoal',         'despesas_operacionais'),
      ('6', 'Cto',             'despesas_operacionais'),
      ('7', 'Utilities',       'despesas_operacionais'),
      ('8', 'Terceiros',       'despesas_operacionais')
    ) as t(code, name, grp)
  loop
    select id into v_parent from public.categories
     where company_id = p_company_id and parent_id is null and lower(name) = lower(g.name);
    if v_parent is null then
      insert into public.categories (company_id, name, type, dre_group, code, sort_order)
      values (p_company_id, g.name, 'despesa', g.grp::public.dre_group, g.code, g.code::int)
      returning id into v_parent;
    else
      update public.categories
         set code = g.code, sort_order = g.code::int, active = true, type = 'despesa', dre_group = g.grp::public.dre_group
       where id = v_parent;
    end if;
  end loop;

  -- subcategorias (grupo da DRE próprio quando diferente da categoria)
  for s in
    select * from (values
      ('1', '1.1', 'Manutenção',               null),
      ('1', '1.2', 'Limpeza e Descartáveis',   null),
      ('1', '1.3', 'Papelaria',                null),
      ('1', '1.4', 'Insumos de Cozinha',       null),
      ('1', '1.5', 'Aluguel de Impressora',    null),
      ('1', '1.6', 'Rastreamento Veículo',     null),
      ('2', '2.1', 'Pro Labore',               null),
      ('2', '2.2', 'Certificação',             null),
      ('2', '2.3', 'Domínio',                  null),
      ('2', '2.4', 'Anuidade Crea',            null),
      ('3', '3.1', 'Publicidade e Propaganda', null),
      ('4', '4.1', 'Tarifas Bancárias',        null),
      ('4', '4.2', 'Impostos',                 'deducoes'),
      ('5', '5.1', 'Salário',                  null),
      ('5', '5.2', '13º Terceiro',             null),
      ('5', '5.3', 'Ajuda de Custo',           null),
      ('5', '5.4', 'FGTS',                     null),
      ('5', '5.5', 'INSS',                     null),
      ('5', '5.6', 'Rescisão',                 null),
      ('6', '6.1', 'Aluguel',                  null),
      ('7', '7.1', 'Internet',                 null),
      ('7', '7.2', 'Plano Celular',            null),
      ('8', '8.1', 'Contabilidade',            null),
      ('8', '8.2', 'Assessoria de Advocacia',  null),
      ('8', '8.3', 'Prestador de Serviço',     null)
    ) as t(parent_code, code, name, grp)
  loop
    select id into v_parent from public.categories
     where company_id = p_company_id and parent_id is null and code = s.parent_code;
    select id into v_child from public.categories
     where company_id = p_company_id and parent_id = v_parent and lower(name) = lower(s.name);
    if v_child is null then
      insert into public.categories (company_id, parent_id, name, type, dre_group, code, sort_order)
      select p_company_id, v_parent, s.name, 'despesa',
             coalesce(s.grp::public.dre_group, p.dre_group), s.code, (split_part(s.code, '.', 2))::int
        from public.categories p where p.id = v_parent;
    else
      update public.categories c
         set code = s.code, sort_order = (split_part(s.code, '.', 2))::int, active = true,
             dre_group = coalesce(s.grp::public.dre_group, p.dre_group)
        from public.categories p
       where c.id = v_child and p.id = v_parent;
    end if;
  end loop;

  -- categorias de despesa padrão antigas -> plano novo (lançamentos remapeados)
  for s in
    select * from (values
      ('Aluguel',               '6.1'),
      ('Salários',              '5.1'),
      ('Juros e tarifas',       '4.1'),
      ('Impostos sobre vendas', '4.2'),
      ('IRPJ/CSLL',             '4.2')
    ) as t(old_name, new_code)
  loop
    select id into v_old from public.categories
     where company_id = p_company_id and parent_id is null and name = s.old_name
       and not exists (select 1 from public.categories ch where ch.parent_id = categories.id);
    continue when v_old is null;
    select id into v_child from public.categories
     where company_id = p_company_id and parent_id is not null and code = s.new_code;
    update public.accounts_payable    set category_id = v_child where category_id = v_old;
    update public.accounts_receivable set category_id = v_child where category_id = v_old;
    update public.cash_transactions   set category_id = v_child where category_id = v_old;
    delete from public.categories where id = v_old;
  end loop;

  -- Custos de obra e receitas: só a ordem (sem código)
  update public.categories set sort_order = 100
   where company_id = p_company_id and parent_id is null and code is null;
end;
$$;

revoke all on function public.apply_category_plan(uuid) from public, anon, authenticated;
grant execute on function public.apply_category_plan(uuid) to service_role;

-- Empresas novas: receitas + custos de obra + plano de contas
create or replace function public.create_default_categories()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.categories (company_id, name, type, dre_group, sort_order)
  values
    (new.id, 'Vendas',      'receita', 'receita_bruta',        100),
    (new.id, 'Serviços',    'receita', 'receita_bruta',        100),
    (new.id, 'Materiais',   'despesa', 'custos',               100),
    (new.id, 'Mão de obra', 'despesa', 'custos',               100),
    (new.id, 'Rendimentos', 'receita', 'receitas_financeiras', 100);
  perform public.apply_category_plan(new.id);
  return new;
end;
$$;

-- Subcategoria escolhida => texto "subcategory" do lançamento
create or replace function public.fill_subcategory_from_category()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_name text;
begin
  if new.category_id is not null then
    select name into v_name from public.categories where id = new.category_id and parent_id is not null;
    if v_name is not null then
      new.subcategory := v_name;
    elsif tg_op = 'UPDATE' and new.category_id is distinct from old.category_id
          and exists (select 1 from public.categories where id = old.category_id and parent_id is not null)
          and new.subcategory is not distinct from old.subcategory then
      new.subcategory := null;  -- saiu de uma subcategoria do plano
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists accounts_payable_fill_subcategory on public.accounts_payable;
create trigger accounts_payable_fill_subcategory
  before insert or update of category_id, subcategory on public.accounts_payable
  for each row execute function public.fill_subcategory_from_category();
drop trigger if exists accounts_receivable_fill_subcategory on public.accounts_receivable;
create trigger accounts_receivable_fill_subcategory
  before insert or update of category_id, subcategory on public.accounts_receivable
  for each row execute function public.fill_subcategory_from_category();
drop trigger if exists cash_transactions_fill_subcategory on public.cash_transactions;
create trigger cash_transactions_fill_subcategory
  before insert or update of category_id, subcategory on public.cash_transactions
  for each row execute function public.fill_subcategory_from_category();

-- aplica o plano em todas as empresas (lançamentos das categorias antigas
-- são remapeados antes; o texto da subcategoria é preenchido abaixo)
do $$
declare c record;
begin
  for c in select id from public.companies loop
    perform public.apply_category_plan(c.id);
  end loop;
end $$;

update public.accounts_payable a set subcategory = c.name
  from public.categories c where c.id = a.category_id and c.parent_id is not null and a.subcategory is distinct from c.name;
update public.accounts_receivable a set subcategory = c.name
  from public.categories c where c.id = a.category_id and c.parent_id is not null and a.subcategory is distinct from c.name;
update public.cash_transactions a set subcategory = c.name
  from public.categories c where c.id = a.category_id and c.parent_id is not null and a.subcategory is distinct from c.name;

-- ---------------------------------------------------------------------
-- DRE: categoria principal + subcategoria
-- ---------------------------------------------------------------------
drop function if exists public.rpc_dre(date, date, uuid, uuid);

create or replace function public.rpc_dre(
  p_start date, p_end date, p_company_id uuid default null, p_business_unit_id uuid default null)
returns table (month date, dre_group public.dre_group, category_name text, total numeric,
               subcategory_name text, category_order text)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  base as (
    select date_trunc('month', r.competence_date)::date as month,
           coalesce(c.dre_group, 'receita_bruta'::public.dre_group) as dre_group,
           r.category_id, r.amount as total
      from public.accounts_receivable r
      join cid on r.company_id = cid.id
      left join public.categories c on c.id = r.category_id
     where r.competence_date between p_start and p_end
       and (p_business_unit_id is null or r.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', p.competence_date)::date,
           coalesce(c.dre_group, 'despesas_operacionais'::public.dre_group),
           p.category_id, p.amount
      from public.accounts_payable p
      join cid on p.company_id = cid.id
      left join public.categories c on c.id = p.category_id
     where p.competence_date between p_start and p_end
       and (p_business_unit_id is null or p.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', t.transaction_date)::date,
           coalesce(c.dre_group, case when t.type = 'entrada' then 'receita_bruta'::public.dre_group
                                      else 'despesas_operacionais'::public.dre_group end),
           t.category_id, t.amount
      from public.cash_transactions t
      join cid on t.company_id = cid.id
      left join public.categories c on c.id = t.category_id
     where t.transaction_date between p_start and p_end
       and (p_business_unit_id is null or t.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
  ),
  named as (
    select b.month, b.dre_group, b.total,
           coalesce(pc.name, c.name, 'Sem categoria') as category_name,
           case when pc.id is not null then c.name end as subcategory_name,
           lpad(coalesce(coalesce(pc.sort_order, c.sort_order), 999)::text, 4, '0') || ' ' ||
             coalesce(pc.name, c.name, 'zzz') as category_order
      from base b
      left join public.categories c  on c.id = b.category_id
      left join public.categories pc on pc.id = c.parent_id
  )
  select n.month, n.dre_group, n.category_name, sum(n.total)::numeric(14,2) as total,
         n.subcategory_name, n.category_order
    from named n
   group by n.month, n.dre_group, n.category_name, n.subcategory_name, n.category_order
   order by n.month, n.dre_group, n.category_order, n.subcategory_name nulls first;
$$;

-- ---------------------------------------------------------------------
-- Fluxo de caixa realizado por categoria / subcategoria
-- ---------------------------------------------------------------------
create or replace function public.rpc_cash_flow_by_category(
  p_start date, p_end date, p_company_id uuid default null, p_business_unit_id uuid default null)
returns table (month date, tipo text, category_name text, subcategory_name text, category_order text, total numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  mov as (
    select date_trunc('month', r.received_date)::date as month, 'entrada'::text as tipo,
           r.category_id, coalesce(r.received_amount, r.amount) as total
      from public.accounts_receivable r, cid
     where r.company_id = cid.id and r.received_date is not null
       and r.received_date between p_start and p_end
       and (p_business_unit_id is null or r.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', p.paid_date)::date, 'saida', p.category_id, coalesce(p.paid_amount, p.amount)
      from public.accounts_payable p, cid
     where p.company_id = cid.id and p.paid_date is not null
       and p.paid_date between p_start and p_end
       and (p_business_unit_id is null or p.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', t.transaction_date)::date, t.type::text, t.category_id, t.amount
      from public.cash_transactions t, cid
     where t.company_id = cid.id
       and t.transaction_date between p_start and p_end
       and (p_business_unit_id is null or t.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
  )
  select m.month, m.tipo,
         coalesce(pc.name, c.name, 'Sem categoria') as category_name,
         case when pc.id is not null then c.name end as subcategory_name,
         lpad(coalesce(coalesce(pc.sort_order, c.sort_order), 999)::text, 4, '0') || ' ' ||
           coalesce(pc.name, c.name, 'zzz') as category_order,
         sum(m.total)::numeric(14,2) as total
    from mov m
    left join public.categories c  on c.id = m.category_id
    left join public.categories pc on pc.id = c.parent_id
   group by 1, 2, 3, 4, 5
   order by 1, 2, 5, 4 nulls first;
$$;

grant execute on function public.rpc_dre(date, date, uuid, uuid) to authenticated, service_role;
grant execute on function public.rpc_cash_flow_by_category(date, date, uuid, uuid) to authenticated, service_role;

-- Endurecimento (mesmo padrão de 0004/0005)
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           p.prorettype = 'pg_catalog.trigger'::regtype as is_trigger
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.is_trigger then
      execute format('revoke all on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;
grant execute on function public.rpc_dre(date, date, uuid, uuid) to authenticated, service_role;
grant execute on function public.rpc_cash_flow_by_category(date, date, uuid, uuid) to authenticated, service_role;

revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

notify pgrst, 'reload schema';

-- ===================== supabase/migrations/0008_parcelas_receber.sql =====================
-- =====================================================================
-- Prumo — 0008_parcelas_receber.sql
-- Contas a Receber:
-- * PARCELAS: cada parcela é uma conta a receber com o próprio vencimento
--   (entra no Fluxo de Caixa quando é recebida/vence), mas todas guardam a
--   MESMA competência — o valor total do projeto fica no mês de competência
--   da DRE. As parcelas de um mesmo lançamento compartilham installment_group.
-- * Subcategorias "Projeto" e "Vistoria" na categoria de receita "Serviços".
--
-- ADITIVA e re-executável. Não apaga lançamentos.
-- =====================================================================

alter table public.accounts_receivable
  add column if not exists installment_group  uuid,
  add column if not exists installment_number smallint,
  add column if not exists installment_count  smallint;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_receivable_installment_chk') then
    alter table public.accounts_receivable
      add constraint accounts_receivable_installment_chk check (
        (installment_group is null and installment_number is null and installment_count is null)
        or (installment_group is not null and installment_count between 1 and 120
            and installment_number between 1 and installment_count)
      );
  end if;
end $$;

create index if not exists accounts_receivable_installment_group_idx
  on public.accounts_receivable (installment_group) where installment_group is not null;

-- a view usa ar.* (colunas fixadas na criação): recria para incluir as novas
drop view if exists public.accounts_receivable_view;
create view public.accounts_receivable_view
with (security_invoker = on) as
select
  ar.*,
  c.name      as category_name,
  c.dre_group as dre_group,
  case
    when ar.received_date is not null then 'recebido'
    when ar.due_date < public.today_br() then 'vencido'
    else 'pendente'
  end::text   as status,
  bu.name     as business_unit_name,
  cc.name     as cost_center_name,
  cc.kind     as cost_center_kind,
  cl.name     as client_name,
  pt.name     as party_name,
  ba.name     as bank_account_name,
  (ar.received_date is null and ar.due_date = public.today_br()) as vence_hoje,
  case when ar.received_date is null and ar.due_date < public.today_br()
       then public.today_br() - ar.due_date else 0 end::int as dias_atraso
from public.accounts_receivable ar
left join public.categories c      on c.id  = ar.category_id
left join public.business_units bu on bu.id = ar.business_unit_id
left join public.cost_centers cc   on cc.id = ar.cost_center_id
left join public.clients cl        on cl.id = ar.client_id
left join public.parties pt        on pt.id = ar.party_id
left join public.bank_accounts ba  on ba.id = ar.bank_account_id;

grant select on public.accounts_receivable_view to authenticated;
grant all on public.accounts_receivable_view to service_role;
revoke all on public.accounts_receivable_view from anon;

-- ---------------------------------------------------------------------
-- Subcategorias de receita: Serviços › Projeto, Serviços › Vistoria
-- ---------------------------------------------------------------------
create or replace function public.apply_receita_subcategories(p_company_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent uuid;
  v_sub    record;
begin
  select id into v_parent
    from public.categories
   where company_id = p_company_id and parent_id is null and type = 'receita'
     and lower(name) = lower('Serviços')
   order by created_at
   limit 1;
  if v_parent is null then
    insert into public.categories (company_id, name, type, dre_group, sort_order)
    values (p_company_id, 'Serviços', 'receita', 'receita_bruta', 100)
    returning id into v_parent;
  end if;

  for v_sub in select * from (values ('Projeto', 1), ('Vistoria', 2)) as s(name, ord) loop
    if not exists (
      select 1 from public.categories
       where company_id = p_company_id and parent_id = v_parent and lower(name) = lower(v_sub.name)
    ) then
      insert into public.categories (company_id, parent_id, name, type, sort_order)
      values (p_company_id, v_parent, v_sub.name, 'receita', v_sub.ord);
    end if;
  end loop;
end;
$$;

create or replace function public.create_default_categories()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.categories (company_id, name, type, dre_group, sort_order)
  values
    (new.id, 'Vendas',      'receita', 'receita_bruta',        100),
    (new.id, 'Serviços',    'receita', 'receita_bruta',        100),
    (new.id, 'Materiais',   'despesa', 'custos',               100),
    (new.id, 'Mão de obra', 'despesa', 'custos',               100),
    (new.id, 'Rendimentos', 'receita', 'receitas_financeiras', 100);
  perform public.apply_category_plan(new.id);
  perform public.apply_receita_subcategories(new.id);
  return new;
end;
$$;

do $$
declare c record;
begin
  for c in select id from public.companies loop
    perform public.apply_receita_subcategories(c.id);
  end loop;
end $$;

-- Endurecimento (mesmo padrão das anteriores)
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           p.prorettype = 'pg_catalog.trigger'::regtype as is_trigger
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.is_trigger then
      execute format('revoke all on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;
revoke execute on function public.apply_receita_subcategories(uuid) from authenticated;
grant execute on function public.apply_receita_subcategories(uuid) to service_role;

revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

notify pgrst, 'reload schema';

-- ===================== supabase/migrations/0009_caixa_obra_parcelas.sql =====================
-- =====================================================================
-- Prumo — 0009_caixa_obra_parcelas.sql
-- Caixa da Obra: entrada parcelada vai para o Contas a Receber.
-- * accounts_receivable.client_cash_category: quando preenchida (ex.:
--   "CRÉDITO"), a conta a receber é uma parcela da Caixa da Obra do cliente
--   (client_id). Ao ser RECEBIDA, entra no caixa da obra como entrada; ao
--   estornar/excluir, sai do caixa.
-- * client_cash_entries.receivable_id liga a entrada à conta a receber.
--   Como no orçamento, a entrada gerada só muda pelo Contas a Receber.
--
-- ADITIVA e re-executável. Não apaga lançamentos.
-- =====================================================================

alter table public.accounts_receivable
  add column if not exists client_cash_category text;

alter table public.client_cash_entries
  add column if not exists receivable_id uuid;

do $$
begin
  -- excluir a conta a receber exclui a entrada gerada no caixa
  if not exists (select 1 from pg_constraint where conname = 'client_cash_entries_receivable_id_fkey') then
    alter table public.client_cash_entries
      add constraint client_cash_entries_receivable_id_fkey
      foreign key (receivable_id) references public.accounts_receivable (id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'client_cash_entries_receivable_uniq') then
    alter table public.client_cash_entries
      add constraint client_cash_entries_receivable_uniq unique (receivable_id);
  end if;
end $$;

-- conta a receber -> caixa da obra
create or replace function public.sync_receivable_client_cash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform set_config('app.budget_sync', 'on', true);

  if tg_op = 'DELETE' then
    delete from public.client_cash_entries where receivable_id = old.id;
    perform set_config('app.budget_sync', 'off', true);
    return old;
  end if;

  if new.client_cash_category is not null and new.client_id is not null and new.received_date is not null then
    insert into public.client_cash_entries
      (company_id, client_id, entry_date, category, description, type, amount, receivable_id, created_by,
       supplier, subcategory, payment_method, bank_account_id, notes)
    values
      (new.company_id, new.client_id, new.received_date, new.client_cash_category,
       new.description, 'entrada', coalesce(nullif(new.received_amount, 0), new.amount), new.id, new.created_by,
       new.customer, new.subcategory, new.payment_method, new.bank_account_id, new.notes)
    on conflict (receivable_id) do update
      set company_id      = excluded.company_id,
          client_id       = excluded.client_id,
          entry_date      = excluded.entry_date,
          category        = excluded.category,
          description     = excluded.description,
          type            = 'entrada',
          amount          = excluded.amount,
          supplier        = excluded.supplier,
          subcategory     = excluded.subcategory,
          payment_method  = excluded.payment_method,
          bank_account_id = excluded.bank_account_id,
          notes           = excluded.notes;
  else
    delete from public.client_cash_entries where receivable_id = new.id;
  end if;

  perform set_config('app.budget_sync', 'off', true);
  return new;
end;
$$;

drop trigger if exists accounts_receivable_sync_client_cash on public.accounts_receivable;
create trigger accounts_receivable_sync_client_cash
  after insert or update or delete on public.accounts_receivable
  for each row execute function public.sync_receivable_client_cash();

-- entradas geradas (orçamento ou contas a receber) só mudam pela origem
create or replace function public.protect_budget_cash_entries()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('app.budget_sync', true), 'off') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' then
    if new.budget_item_id is not null then
      raise exception 'Lançamentos vinculados ao orçamento são gerados automaticamente'
        using errcode = '42501';
    end if;
    if new.receivable_id is not null then
      raise exception 'Lançamentos vinculados ao Contas a Receber são gerados automaticamente'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.budget_item_id is not null or new.budget_item_id is not null
       or old.receivable_id is not null or new.receivable_id is not null then
      if (new.party_id is null or new.party_id is not distinct from old.party_id)
         and (new.bank_account_id is null or new.bank_account_id is not distinct from old.bank_account_id)
         and (new.receivable_id is null or new.receivable_id is not distinct from old.receivable_id)
         and (to_jsonb(new) - 'party_id' - 'bank_account_id' - 'receivable_id')
             = (to_jsonb(old) - 'party_id' - 'bank_account_id' - 'receivable_id')
         and (to_jsonb(new) <> to_jsonb(old)) then
        return new;  -- cadastro/conta/conta a receber excluídos (FK on delete set null)
      end if;
      if old.receivable_id is not null or new.receivable_id is not null then
        raise exception 'Lançamento gerado pelo Contas a Receber não pode ser editado; altere a conta a receber'
          using errcode = '42501';
      end if;
      raise exception 'Lançamento gerado pelo orçamento não pode ser editado; altere o item do orçamento'
        using errcode = '42501';
    end if;
    return new;
  end if;

  -- DELETE
  if old.budget_item_id is not null then
    if exists (select 1 from public.budget_items b where b.id = old.budget_item_id)
       and exists (select 1 from public.clients c where c.id = old.client_id)
       and exists (select 1 from public.companies co where co.id = old.company_id) then
      raise exception 'Lançamento gerado pelo orçamento não pode ser excluído; altere o item do orçamento'
        using errcode = '42501';
    end if;
  end if;
  if old.receivable_id is not null then
    if exists (select 1 from public.accounts_receivable r where r.id = old.receivable_id)
       and exists (select 1 from public.clients c where c.id = old.client_id)
       and exists (select 1 from public.companies co where co.id = old.company_id) then
      raise exception 'Lançamento gerado pelo Contas a Receber não pode ser excluído; estorne ou exclua a conta a receber'
        using errcode = '42501';
    end if;
  end if;
  return old;
end;
$$;

-- view: acrescenta receivable_id no fim (create or replace mantém as colunas anteriores)
create or replace view public.client_cash_view
with (security_invoker = on) as
select
  e.id, e.company_id, e.client_id, e.entry_date, e.category, e.description,
  e.type, e.amount, e.budget_item_id, e.created_by, e.created_at,
  case when e.type = 'entrada' then e.amount else 0 end::numeric(14,2) as entrada,
  case when e.type = 'saida'   then e.amount else 0 end::numeric(14,2) as saida,
  case when e.type = 'entrada' then e.amount else -e.amount end::numeric(14,2) as valor,
  sum(case when e.type = 'entrada' then e.amount else -e.amount end)
    over (partition by e.client_id order by e.entry_date, e.created_at, e.id
          rows between unbounded preceding and current row)::numeric(14,2) as caixa,
  e.party_id, e.supplier, e.subcategory, e.payment_method, e.notes,
  p.name as party_name,
  e.bank_account_id,
  ba.name as bank_account_name,
  ba.bank_name as bank_name,
  e.receivable_id
from public.client_cash_entries e
left join public.parties p        on p.id  = e.party_id
left join public.bank_accounts ba on ba.id = e.bank_account_id;

-- accounts_receivable_view usa ar.*: recria para incluir client_cash_category
drop view if exists public.accounts_receivable_view;
create view public.accounts_receivable_view
with (security_invoker = on) as
select
  ar.*,
  c.name      as category_name,
  c.dre_group as dre_group,
  case
    when ar.received_date is not null then 'recebido'
    when ar.due_date < public.today_br() then 'vencido'
    else 'pendente'
  end::text   as status,
  bu.name     as business_unit_name,
  cc.name     as cost_center_name,
  cc.kind     as cost_center_kind,
  cl.name     as client_name,
  pt.name     as party_name,
  ba.name     as bank_account_name,
  (ar.received_date is null and ar.due_date = public.today_br()) as vence_hoje,
  case when ar.received_date is null and ar.due_date < public.today_br()
       then public.today_br() - ar.due_date else 0 end::int as dias_atraso
from public.accounts_receivable ar
left join public.categories c      on c.id  = ar.category_id
left join public.business_units bu on bu.id = ar.business_unit_id
left join public.cost_centers cc   on cc.id = ar.cost_center_id
left join public.clients cl        on cl.id = ar.client_id
left join public.parties pt        on pt.id = ar.party_id
left join public.bank_accounts ba  on ba.id = ar.bank_account_id;

grant select on public.accounts_receivable_view, public.client_cash_view to authenticated;
grant all on public.accounts_receivable_view, public.client_cash_view to service_role;
revoke all on public.accounts_receivable_view, public.client_cash_view from anon;

-- Endurecimento (mesmo padrão das anteriores)
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           p.prorettype = 'pg_catalog.trigger'::regtype as is_trigger
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.is_trigger then
      execute format('revoke all on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;

revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

notify pgrst, 'reload schema';

-- ===================== supabase/migrations/0010_avaliacao_fornecedores.sql =====================
-- =====================================================================
-- Prumo — 0010_avaliacao_fornecedores.sql
-- Avaliação (1 a 5 estrelas) dos cadastros (fornecedores, prestadores,
-- colaboradores), para o ranking de compras.
-- ADITIVA e re-executável. Não apaga dados.
-- =====================================================================

alter table public.parties
  add column if not exists rating smallint;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'parties_rating_chk') then
    alter table public.parties
      add constraint parties_rating_chk check (rating is null or rating between 1 and 5);
  end if;
end $$;

notify pgrst, 'reload schema';

-- ===================== supabase/migrations/0011_tipo_cliente.sql =====================
-- =====================================================================
-- Prumo — 0011_tipo_cliente.sql
-- Tipo do cliente: PROJETO (J1 Arquitetura, sem caixa) ou OBRA
-- (J1 Engenharia, entra direto na Caixa da Obra).
-- * clients.kind ('projeto' | 'obra'); clientes existentes ficam como 'obra'
--   (já estão na Caixa da Obra).
-- * clients_view ganha a coluna kind (no fim).
-- ADITIVA e re-executável. Não apaga dados.
-- =====================================================================

alter table public.clients
  add column if not exists kind text not null default 'obra';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_kind_chk') then
    alter table public.clients
      add constraint clients_kind_chk check (kind in ('projeto', 'obra'));
  end if;
end $$;

create index if not exists clients_kind_idx on public.clients (company_id, kind);

create or replace view public.clients_view
with (security_invoker = on) as
select
  c.id, c.company_id, c.name, c.document, c.email, c.phone, c.address,
  c.notes, c.active, c.created_at,
  coalesce(ce.total_entradas, 0)::numeric(14,2) as total_entradas,
  coalesce(ce.total_saidas, 0)::numeric(14,2)   as total_saidas,
  (coalesce(ce.total_entradas, 0) - coalesce(ce.total_saidas, 0))::numeric(14,2) as saldo,
  coalesce(bi.total_orcado, 0)::numeric(14,2)   as total_orcado,
  coalesce(bi.total_comprado, 0)::numeric(14,2) as total_comprado,
  c.status, c.obra_name, c.start_date, c.end_date, c.cash_number, c.business_unit_id,
  bu.name as business_unit_name,
  coalesce(j1.total, 0)::numeric(14,2) as custos_j1,
  (coalesce(ce.total_saidas, 0) + coalesce(j1.total, 0))::numeric(14,2) as custo_total_obra,
  c.kind
from public.clients c
left join public.business_units bu on bu.id = c.business_unit_id
left join lateral (
  select sum(e.amount) filter (where e.type = 'entrada') as total_entradas,
         sum(e.amount) filter (where e.type = 'saida')   as total_saidas
    from public.client_cash_entries e
   where e.client_id = c.id
) ce on true
left join lateral (
  select sum(b.total) filter (where b.status <> 'cancelado') as total_orcado,
         sum(b.total) filter (where b.status = 'comprado')   as total_comprado
    from public.budget_items b
   where b.client_id = c.id
) bi on true
left join lateral (
  select sum(v.amount) as total
    from (
      select p.amount
        from public.accounts_payable p
        join public.cost_centers cc on cc.id = p.cost_center_id
       where cc.client_id = c.id and cc.kind = 'obra'
      union all
      select t.amount
        from public.cash_transactions t
        join public.cost_centers cc on cc.id = t.cost_center_id
       where cc.client_id = c.id and cc.kind = 'obra' and t.type = 'saida'
    ) v
) j1 on true;

grant select on public.clients_view to authenticated;
grant all on public.clients_view to service_role;
revoke all on public.clients_view from anon;

notify pgrst, 'reload schema';

-- ===================== supabase/migrations/0012_saidas_para_orcamento.sql =====================
-- =====================================================================
-- Prumo — 0012_saidas_para_orcamento.sql
-- Move as SAÍDAS lançadas direto no caixa de uma obra (ex.: planilha
-- importada antes da mudança) para o Orçamento como itens COMPRADOS.
-- Cada saída vira um item comprado com os mesmos dados; o item gera a
-- saída no caixa (mesmo valor e data) e a saída antiga é apagada.
-- Tudo numa transação: ou move todas, ou nenhuma.
-- Saídas geradas pelo Orçamento ou pelo Contas a Receber não são tocadas.
-- Respeita o RLS (security invoker): só obras da empresa do usuário.
-- ADITIVA e re-executável. Não apaga dados.
-- =====================================================================

create or replace function public.mover_saidas_caixa_para_orcamento(p_client_id uuid)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select e.*
      from public.client_cash_entries e
     where e.client_id = p_client_id
       and e.type = 'saida'
       and e.budget_item_id is null
       and e.receivable_id is null
     order by e.entry_date, e.created_at
       for update
  loop
    insert into public.budget_items
      (company_id, client_id, item_date, description, category, subcategory, supplier, party_id,
       payment_method, bank_account_id, notes, quantity, unit_price, status)
    values
      (r.company_id, r.client_id, r.entry_date,
       coalesce(nullif(btrim(regexp_replace(coalesce(r.description, ''), '^or[çc]amento:\s*', '', 'i')), ''),
                nullif(btrim(coalesce(r.subcategory, '')), ''), r.category),
       r.category, r.subcategory, r.supplier, r.party_id,
       r.payment_method, r.bank_account_id, r.notes, 1, r.amount, 'comprado');
    delete from public.client_cash_entries where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Endurecimento (mesmo padrão das anteriores)
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           p.prorettype = 'pg_catalog.trigger'::regtype as is_trigger
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.is_trigger then
      execute format('revoke all on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;

revoke truncate, references, trigger on all tables in schema public from anon, authenticated;


grant execute on function public.mover_saidas_caixa_para_orcamento(uuid) to authenticated;

notify pgrst, 'reload schema';
