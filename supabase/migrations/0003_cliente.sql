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
