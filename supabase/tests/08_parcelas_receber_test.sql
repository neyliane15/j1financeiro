-- =====================================================================
-- Testes de 0008_parcelas_receber.sql: parcelas de contas a receber
-- (DRE pela competência com o total; fluxo de caixa pelas parcelas) e
-- subcategorias Projeto/Vistoria.
-- =====================================================================
\set ON_ERROR_STOP 1
begin;

insert into public.companies (id, name) values ('80000000-0000-0000-0000-00000000000a', 'Parcelas A');
insert into auth.users (id, email, raw_app_meta_data) values
  ('81000000-0000-0000-0000-00000000000a', 'parcelas.a@teste.local',
   '{"company_id":"80000000-0000-0000-0000-00000000000a","role":"company_user"}');

do $$
declare v_txt text;
begin
  select string_agg(c.name, ', ' order by c.sort_order) into v_txt
    from public.categories c join public.categories p on p.id = c.parent_id
   where c.company_id = '80000000-0000-0000-0000-00000000000a' and p.name = 'Serviços';
  assert v_txt = 'Projeto, Vistoria', format('serviços: %s', v_txt);
  assert (select bool_and(type = 'receita' and dre_group = 'receita_bruta') from public.categories
           where company_id = '80000000-0000-0000-0000-00000000000a' and name in ('Projeto', 'Vistoria'));
  -- idempotente
  perform public.apply_receita_subcategories('80000000-0000-0000-0000-00000000000a');
  assert (select count(*) from public.categories
           where company_id = '80000000-0000-0000-0000-00000000000a' and name in ('Projeto', 'Vistoria')) = 2;
end $$;

-- projeto de 9.000 em 3 parcelas (competência jan; vencimentos jan/fev/mar; 1ª recebida)
insert into public.accounts_receivable
  (company_id, description, amount, competence_date, due_date, received_date, category_id,
   installment_group, installment_number, installment_count) values
  ('80000000-0000-0000-0000-00000000000a', 'Projeto casa (1/3)', 3000, '2026-01-10', '2026-01-10', '2026-01-10',
     (select id from public.categories where company_id = '80000000-0000-0000-0000-00000000000a' and name = 'Projeto'),
     '82000000-0000-0000-0000-000000000001', 1, 3),
  ('80000000-0000-0000-0000-00000000000a', 'Projeto casa (2/3)', 3000, '2026-01-10', '2026-02-10', null,
     (select id from public.categories where company_id = '80000000-0000-0000-0000-00000000000a' and name = 'Projeto'),
     '82000000-0000-0000-0000-000000000001', 2, 3),
  ('80000000-0000-0000-0000-00000000000a', 'Projeto casa (3/3)', 3000, '2026-01-10', '2026-03-10', null,
     (select id from public.categories where company_id = '80000000-0000-0000-0000-00000000000a' and name = 'Projeto'),
     '82000000-0000-0000-0000-000000000001', 3, 3);

-- parcela inválida é recusada
do $$
begin
  begin
    insert into public.accounts_receivable (company_id, description, amount, due_date, installment_group, installment_number, installment_count)
    values ('80000000-0000-0000-0000-00000000000a', 'x', 1, '2026-01-01', gen_random_uuid(), 4, 3);
    raise exception 'parcela 4/3 deveria falhar';
  exception when check_violation then null;
  end;
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub":"81000000-0000-0000-0000-00000000000a","role":"authenticated"}';
do $$
declare v_got text;
begin
  -- view expõe as colunas
  assert (select string_agg(installment_number || '/' || installment_count, ',' order by installment_number)
            from public.accounts_receivable_view) = '1/3,2/3,3/3';
  -- DRE: valor total no mês de competência, com a subcategoria
  select string_agg(format('%s|%s|%s|%s', month, category_name, subcategory_name, total), ';' order by month)
    into v_got from public.rpc_dre('2026-01-01', '2026-03-31', '80000000-0000-0000-0000-00000000000a');
  assert v_got = '2026-01-01|Serviços|Projeto|9000.00', format('rpc_dre: %s', v_got);
  -- fluxo realizado: só a parcela recebida, no mês do recebimento
  select string_agg(format('%s|%s', month, entradas), ';' order by month)
    into v_got from public.rpc_cash_flow('2026-01-01', '2026-03-31', '80000000-0000-0000-0000-00000000000a');
  assert v_got = '2026-01-01|3000.00;2026-02-01|0.00;2026-03-01|0.00', format('rpc_cash_flow: %s', v_got);
end $$;

rollback;
