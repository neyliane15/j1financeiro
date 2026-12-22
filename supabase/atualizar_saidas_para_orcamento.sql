-- =====================================================================
-- Prumo — ATUALIZAÇÃO "Mover saídas do caixa para o Orçamento" (conteúdo de supabase/migrations/0012_saidas_para_orcamento.sql)
--
-- Rode UMA vez no SQL Editor do Supabase (banco que já tem a atualização
-- "Tipo do cliente"). Cole TUDO e clique em Run. Não apaga dados.
-- Pode rodar de novo sem problema.
-- =====================================================================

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
