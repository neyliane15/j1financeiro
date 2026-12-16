-- =====================================================================
-- Prumo — ATUALIZAÇÃO "Caixa da Obra: entradas em parcelas" (conteúdo de supabase/migrations/0009_caixa_obra_parcelas.sql)
--
-- Rode UMA vez no SQL Editor do Supabase (banco que já tem a atualização
-- "Parcelas no Contas a Receber"). Cole TUDO e clique em Run. Não apaga
-- lançamentos. Pode rodar de novo sem problema.
-- =====================================================================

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
