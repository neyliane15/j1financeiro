-- Prumo — instalação completa do banco (migrations 0001 a 0004 em ordem).
-- Cole TUDO no SQL Editor de um projeto Supabase NOVO e clique em Run. Rode apenas UMA vez.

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
