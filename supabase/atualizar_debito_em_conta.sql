-- =====================================================================
-- Prumo — ATUALIZAÇÃO "Débito em conta" (conteúdo de supabase/migrations/0006_debito_em_conta.sql)
--
-- Rode UMA vez no SQL Editor do Supabase (banco que já tem a Versão 2).
-- Cole TUDO e clique em Run. Não apaga dados: só adiciona a coluna da conta
-- bancária na caixa da obra e no orçamento. Pode rodar de novo sem problema.
-- =====================================================================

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
