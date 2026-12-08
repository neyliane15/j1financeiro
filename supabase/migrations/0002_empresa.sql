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
