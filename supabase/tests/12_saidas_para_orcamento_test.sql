-- Testes de 0012_saidas_para_orcamento.sql (transação com rollback)
\set ON_ERROR_STOP 1
begin;
insert into public.companies (id, name) values ('c0000000-0000-0000-0000-00000000000c', 'Mover C');
insert into public.clients (id, company_id, name) values
  ('c1000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000c', 'Obra C');
insert into public.client_cash_entries (company_id, client_id, entry_date, type, amount, category, subcategory, description, supplier, payment_method) values
  ('c0000000-0000-0000-0000-00000000000c', 'c1000000-0000-0000-0000-000000000001', '2026-10-16', 'entrada', 5000, 'CRÉDITO', 'CAIXA', 'CAIXA DE OBRA', 'J1', 'PIX'),
  ('c0000000-0000-0000-0000-00000000000c', 'c1000000-0000-0000-0000-000000000001', '2026-10-08', 'saida', 60, 'IMPLANTAÇÃO', 'COPIAS', 'CHAVES', 'CHAVEIRO', 'PIX'),
  ('c0000000-0000-0000-0000-00000000000c', 'c1000000-0000-0000-0000-000000000001', '2026-10-28', 'saida', 141.98, 'MATERIAL', 'BRUTO', 'Orçamento: ARGAMASSA', 'DEPÓSITO', 'PIX'),
  ('c0000000-0000-0000-0000-00000000000c', 'c1000000-0000-0000-0000-000000000001', '2026-10-29', 'saida', 10, 'MATERIAL', 'DIVERSOS', null, null, null);
-- item já comprado (a saída gerada não pode ser movida de novo)
insert into public.budget_items (company_id, client_id, item_date, description, category, unit_price, status) values
  ('c0000000-0000-0000-0000-00000000000c', 'c1000000-0000-0000-0000-000000000001', '2026-11-01', 'TIJOLO', 'MATERIAL', 2790, 'comprado');

do $$
declare n integer;
begin
  n := public.mover_saidas_caixa_para_orcamento('c1000000-0000-0000-0000-000000000001');
  assert n = 3, format('3 saídas movidas (veio %s)', n);
  -- caixa: entrada intacta + 4 saídas, todas geradas pelo Orçamento
  assert (select count(*) from public.client_cash_entries where client_id = 'c1000000-0000-0000-0000-000000000001' and type = 'saida' and budget_item_id is null) = 0;
  assert (select count(*) from public.client_cash_entries where client_id = 'c1000000-0000-0000-0000-000000000001' and type = 'saida') = 4;
  assert (select sum(amount) from public.client_cash_entries where client_id = 'c1000000-0000-0000-0000-000000000001' and type = 'saida') = 3001.98;
  assert (select count(*) from public.client_cash_entries where client_id = 'c1000000-0000-0000-0000-000000000001' and type = 'entrada') = 1;
  -- orçamento: comprados com os dados da saída
  assert (select count(*) from public.budget_items where client_id = 'c1000000-0000-0000-0000-000000000001' and status = 'comprado') = 4;
  assert exists (select 1 from public.budget_items where description = 'CHAVES' and category = 'IMPLANTAÇÃO' and subcategory = 'COPIAS'
                   and supplier = 'CHAVEIRO' and payment_method = 'PIX' and total = 60 and item_date = '2026-10-08');
  assert exists (select 1 from public.budget_items where description = 'ARGAMASSA' and total = 141.98), 'sem "Orçamento:" repetido';
  assert exists (select 1 from public.budget_items where description = 'DIVERSOS' and total = 10), 'sem descrição: usa a subcategoria';
  -- rodar de novo não faz nada
  assert public.mover_saidas_caixa_para_orcamento('c1000000-0000-0000-0000-000000000001') = 0;
end $$;
rollback;
