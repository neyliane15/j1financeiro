-- =====================================================================
-- Prumo — ATUALIZAÇÃO "Parcelas no Contas a Receber" (conteúdo de supabase/migrations/0008_parcelas_receber.sql)
--
-- Rode UMA vez no SQL Editor do Supabase (banco que já tem a atualização
-- "Plano de contas"). Cole TUDO e clique em Run. Não apaga lançamentos:
-- adiciona as colunas de parcela no Contas a Receber e as subcategorias
-- Projeto e Vistoria (em Serviços). Pode rodar de novo sem problema.
-- =====================================================================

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
