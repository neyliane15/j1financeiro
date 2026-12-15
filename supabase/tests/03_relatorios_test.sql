-- =====================================================================
-- Testes dos relatórios (0004_relatorios.sql) — Backend agente B
-- Dados com datas fixas em 2025 (exceto dashboard); transação com rollback.
-- =====================================================================
begin;

insert into public.companies (id, name) values
  ('c3000000-0000-0000-0000-00000000000a', 'Empresa A (teste rel)'),
  ('c3000000-0000-0000-0000-00000000000b', 'Empresa B (teste rel)');

insert into auth.users (id, email, raw_app_meta_data) values
  ('a3000000-0000-0000-0000-00000000000a', 'ua.rel@teste.local',
   '{"company_id":"c3000000-0000-0000-0000-00000000000a","role":"company_user"}'),
  ('a3000000-0000-0000-0000-00000000000b', 'ub.rel@teste.local',
   '{"company_id":"c3000000-0000-0000-0000-00000000000b","role":"company_user"}'),
  ('a3000000-0000-0000-0000-0000000000ad', 'admin.rel@teste.local', '{}');
update public.profiles set role = 'admin' where id = 'a3000000-0000-0000-0000-0000000000ad';

-- ---------------------------------------------------------------------
-- Dados (como postgres) — empresa A
-- ---------------------------------------------------------------------
-- categorias de despesa "soltas" (sem subcategorias), como as do plano antigo:
-- os relatórios continuam valendo para qualquer categoria da empresa
insert into public.categories (company_id, name, type, dre_group) values
  ('c3000000-0000-0000-0000-00000000000a', 'Impostos sobre vendas', 'despesa', 'deducoes'),
  ('c3000000-0000-0000-0000-00000000000a', 'Salários',              'despesa', 'despesas_operacionais'),
  ('c3000000-0000-0000-0000-00000000000a', 'Aluguel',               'despesa', 'despesas_operacionais'),
  ('c3000000-0000-0000-0000-00000000000a', 'Juros e tarifas',       'despesa', 'despesas_financeiras'),
  ('c3000000-0000-0000-0000-00000000000a', 'IRPJ/CSLL',             'despesa', 'impostos');

create temp table cat as
  select name, id from public.categories
   where company_id = 'c3000000-0000-0000-0000-00000000000a' and parent_id is null;

insert into public.accounts_receivable
  (company_id, description, category_id, amount, competence_date, due_date, received_date, received_amount)
values
  ('c3000000-0000-0000-0000-00000000000a', 'R1', (select id from cat where name = 'Vendas'),      10000, '2025-01-10', '2025-01-20', '2025-02-05', null),
  ('c3000000-0000-0000-0000-00000000000a', 'R2', (select id from cat where name = 'Serviços'),     5000, '2025-02-01', '2025-02-28', '2025-02-28', 4800),
  ('c3000000-0000-0000-0000-00000000000a', 'R3', (select id from cat where name = 'Vendas'),       3000, '2025-03-05', '2025-03-30', null, null),
  ('c3000000-0000-0000-0000-00000000000a', 'R4', (select id from cat where name = 'Rendimentos'),   200, '2025-03-01', '2025-03-01', '2025-03-01', null);

insert into public.accounts_payable
  (company_id, description, category_id, amount, competence_date, due_date, paid_date)
values
  ('c3000000-0000-0000-0000-00000000000a', 'P1', (select id from cat where name = 'Impostos sobre vendas'), 1000, '2025-01-15', '2025-01-25', '2025-01-25'),
  ('c3000000-0000-0000-0000-00000000000a', 'P2', (select id from cat where name = 'Materiais'),             4000, '2025-01-20', '2025-02-10', '2025-02-10'),
  ('c3000000-0000-0000-0000-00000000000a', 'P3', (select id from cat where name = 'Salários'),              1500, '2025-02-05', '2025-02-05', '2025-02-05'),
  ('c3000000-0000-0000-0000-00000000000a', 'P4', (select id from cat where name = 'Juros e tarifas'),        300, '2025-02-15', '2025-03-10', null),
  ('c3000000-0000-0000-0000-00000000000a', 'P5', (select id from cat where name = 'IRPJ/CSLL'),              700, '2025-03-20', '2025-03-20', '2025-03-20');

insert into public.cash_transactions (company_id, transaction_date, description, category_id, type, amount) values
  ('c3000000-0000-0000-0000-00000000000a', '2025-03-15', 'CT1', (select id from cat where name = 'Vendas'),  'entrada', 500),
  ('c3000000-0000-0000-0000-00000000000a', '2025-01-31', 'CT2', (select id from cat where name = 'Aluguel'), 'saida',   250);

-- dashboard: conta a pagar pendente com vencimento no último dia do mês corrente
insert into public.accounts_payable (company_id, description, amount, competence_date, due_date)
values ('c3000000-0000-0000-0000-00000000000a', 'P-mes', 123.45, '2024-06-01',
        (date_trunc('month', public.today_br()) + interval '1 month - 1 day')::date);
insert into public.clients (company_id, name, active) values
  ('c3000000-0000-0000-0000-00000000000a', 'Obra ativa', true),
  ('c3000000-0000-0000-0000-00000000000a', 'Obra inativa', false);

-- empresa B
insert into public.accounts_receivable
  (company_id, description, amount, competence_date, due_date, received_date)
values ('c3000000-0000-0000-0000-00000000000b', 'RB', 99999, '2025-01-10', '2025-01-10', '2025-01-10');

drop table cat;

-- ---------------------------------------------------------------------
-- Usuário A
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"a3000000-0000-0000-0000-00000000000a","role":"authenticated"}';

do $$
declare
  v_got  text;
  v_exp  text;
  v_dash json;
begin
  -- Fluxo de caixa (regime de caixa), abril sem movimento aparece com 0
  select string_agg(format('%s|%s|%s|%s|%s', month, entradas, saidas, saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow('2025-01-01', '2025-04-30');
  v_exp := '2025-01-01|0.00|1250.00|-1250.00|-1250.00;'
        || '2025-02-01|14800.00|5500.00|9300.00|8050.00;'
        || '2025-03-01|700.00|700.00|0.00|8050.00;'
        || '2025-04-01|0.00|0.00|0.00|8050.00';
  assert v_got = v_exp, format('rpc_cash_flow: esperado %s, veio %s', v_exp, v_got);

  -- p_company_id de outra empresa é ignorado para usuário comum
  select string_agg(format('%s|%s|%s|%s|%s', month, entradas, saidas, saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow('2025-01-01', '2025-04-30', 'c3000000-0000-0000-0000-00000000000b');
  assert v_got = v_exp, format('usuário A com p_company_id de B não deveria ver B: %s', v_got);

  -- Projeção: março ganha R3 (3000) a receber e P4 (300) a pagar
  select string_agg(format('%s|%s|%s|%s|%s|%s|%s', month, entradas, saidas, entradas_previstas, saidas_previstas,
                           saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow_projection('2025-01-01', '2025-04-30');
  v_exp := '2025-01-01|0.00|1250.00|0.00|0.00|-1250.00|-1250.00;'
        || '2025-02-01|14800.00|5500.00|0.00|0.00|9300.00|8050.00;'
        || '2025-03-01|700.00|700.00|3000.00|300.00|2700.00|10750.00;'
        || '2025-04-01|0.00|0.00|0.00|0.00|0.00|10750.00';
  assert v_got = v_exp, format('rpc_cash_flow_projection: esperado %s, veio %s', v_exp, v_got);

  -- DRE detalhada
  select string_agg(format('%s|%s|%s|%s', month, dre_group, category_name, total), ';'
                    order by month, dre_group, category_name)
    into v_got from public.rpc_dre('2025-01-01', '2025-01-31');
  v_exp := '2025-01-01|receita_bruta|Vendas|10000.00;'
        || '2025-01-01|deducoes|Impostos sobre vendas|1000.00;'
        || '2025-01-01|custos|Materiais|4000.00;'
        || '2025-01-01|despesas_operacionais|Aluguel|250.00';
  assert v_got = v_exp, format('rpc_dre: esperado %s, veio %s', v_exp, v_got);

  -- DRE resumo
  select string_agg(format('%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s', month, receita_bruta, deducoes, receita_liquida,
                           custos, lucro_bruto, despesas_operacionais, resultado_operacional,
                           resultado_financeiro, impostos, resultado_liquido), ';' order by month)
    into v_got from public.rpc_dre_summary('2025-01-01', '2025-04-30');
  v_exp := '2025-01-01|10000.00|1000.00|9000.00|4000.00|5000.00|250.00|4750.00|0.00|0.00|4750.00;'
        || '2025-02-01|5000.00|0.00|5000.00|0.00|5000.00|1500.00|3500.00|-300.00|0.00|3200.00;'
        || '2025-03-01|3500.00|0.00|3500.00|0.00|3500.00|0.00|3500.00|200.00|700.00|3000.00;'
        || '2025-04-01|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00|0.00';
  assert v_got = v_exp, format('rpc_dre_summary: esperado %s, veio %s', v_exp, v_got);

  -- DRE x Caixa
  select string_agg(format('%s|%s|%s|%s', month, resultado_dre, saldo_caixa, diferenca), ';' order by month)
    into v_got from public.rpc_dre_vs_cash('2025-01-01', '2025-04-30');
  v_exp := '2025-01-01|4750.00|-1250.00|6000.00;'
        || '2025-02-01|3200.00|9300.00|-6100.00;'
        || '2025-03-01|3000.00|0.00|3000.00;'
        || '2025-04-01|0.00|0.00|0.00';
  assert v_got = v_exp, format('rpc_dre_vs_cash: esperado %s, veio %s', v_exp, v_got);

  -- Dashboard
  v_dash := public.rpc_company_dashboard();
  assert (v_dash->>'a_pagar_mes')::numeric = 123.45, format('a_pagar_mes: %s', v_dash);
  assert (v_dash->>'a_receber_mes')::numeric = 0, format('a_receber_mes: %s', v_dash);
  assert (v_dash->>'vencidos_pagar')::numeric = 300, format('vencidos_pagar: %s', v_dash);
  assert (v_dash->>'vencidos_receber')::numeric = 3000, format('vencidos_receber: %s', v_dash);
  assert (v_dash->>'saldo_caixa_total')::numeric = 8050, format('saldo_caixa_total: %s', v_dash);
  assert (v_dash->>'total_clientes')::int = 1, format('total_clientes: %s', v_dash);
  assert public.rpc_company_dashboard('c3000000-0000-0000-0000-00000000000b')::text = v_dash::text,
    'dashboard: usuário A com p_company_id de B não deveria ver B';
end $$;

-- ---------------------------------------------------------------------
-- Usuário B: vê apenas os próprios dados, mesmo passando p_company_id de A
-- ---------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"a3000000-0000-0000-0000-00000000000b","role":"authenticated"}';
do $$
begin
  assert (select sum(entradas) from public.rpc_cash_flow('2025-01-01', '2025-04-30')) = 99999, 'B: fluxo próprio';
  assert (select sum(entradas) from public.rpc_cash_flow('2025-01-01', '2025-04-30',
                                                         'c3000000-0000-0000-0000-00000000000a')) = 99999,
    'B com p_company_id de A não deveria ver A';
  assert (select sum(resultado_liquido) from public.rpc_dre_summary('2025-01-01', '2025-04-30',
                                                                    'c3000000-0000-0000-0000-00000000000a')) = 99999,
    'B: DRE com p_company_id de A não deveria ver A';
  assert (select count(*) from public.rpc_dre('2025-01-01', '2025-04-30', 'c3000000-0000-0000-0000-00000000000a')) = 1,
    'B: rpc_dre deveria ter só a própria linha';
  assert (select sum(saldo_caixa) from public.rpc_dre_vs_cash('2025-01-01', '2025-04-30',
                                                              'c3000000-0000-0000-0000-00000000000a')) = 99999,
    'B: dre_vs_cash';
  assert (public.rpc_company_dashboard('c3000000-0000-0000-0000-00000000000a')->>'saldo_caixa_total')::numeric = 99999,
    'B: dashboard com p_company_id de A não deveria ver A';
end $$;

-- ---------------------------------------------------------------------
-- Admin: p_company_id é respeitado
-- ---------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"a3000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
do $$
begin
  assert (select sum(saidas) from public.rpc_cash_flow('2025-01-01', '2025-04-30',
                                                       'c3000000-0000-0000-0000-00000000000a')) = 7450,
    'admin deveria ver fluxo de A';
  assert (select sum(entradas) from public.rpc_cash_flow('2025-01-01', '2025-04-30',
                                                         'c3000000-0000-0000-0000-00000000000b')) = 99999,
    'admin deveria ver fluxo de B';
  assert (select sum(resultado_liquido) from public.rpc_dre_summary('2025-01-01', '2025-04-30',
                                                                    'c3000000-0000-0000-0000-00000000000a')) = 10950,
    'admin deveria ver DRE de A';
  -- admin sem empresa e sem p_company_id: tudo zero (meses gerados)
  assert (select count(*) = 4 and sum(abs(saldo)) = 0 from public.rpc_cash_flow('2025-01-01', '2025-04-30')),
    'admin sem p_company_id não deveria somar dados';
  assert (public.rpc_company_dashboard('c3000000-0000-0000-0000-00000000000a')->>'total_clientes')::int = 1,
    'admin dashboard de A';
end $$;

reset role;
rollback;

\echo 03_relatorios_test: OK
