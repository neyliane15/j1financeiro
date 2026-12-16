-- =====================================================================
-- Testes de 0007_plano_de_contas.sql: categorias/subcategorias, migração
-- das categorias antigas, DRE e fluxo de caixa por categoria.
-- =====================================================================
\set ON_ERROR_STOP 1
begin;

insert into public.companies (id, name) values ('70000000-0000-0000-0000-00000000000a', 'Plano A');
insert into auth.users (id, email, raw_app_meta_data) values
  ('71000000-0000-0000-0000-00000000000a', 'plano.a@teste.local',
   '{"company_id":"70000000-0000-0000-0000-00000000000a","role":"company_user"}');

do $$
declare v_txt text;
begin
  -- estrutura: 8 categorias numeradas com as subcategorias na ordem
  select string_agg(code || ' ' || name, ', ' order by sort_order) into v_txt
    from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and parent_id is null and code is not null;
  assert v_txt = '1 Operacionais, 2 Administrativas, 3 Marketing, 4 Financeiros, 5 Pessoal, 6 Cto, 7 Utilities, 8 Terceiros',
    format('categorias: %s', v_txt);
  select string_agg(c.code || ' ' || c.name, ', ' order by c.sort_order) into v_txt
    from public.categories c join public.categories p on p.id = c.parent_id
   where c.company_id = '70000000-0000-0000-0000-00000000000a' and p.name = 'Pessoal';
  assert v_txt = '5.1 Salário, 5.2 13º Terceiro, 5.3 Ajuda de Custo, 5.4 FGTS, 5.5 INSS, 5.6 Rescisão', format('pessoal: %s', v_txt);
  assert (select count(*) from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and parent_id is not null and type = 'despesa') = 25;
  assert (select dre_group from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and code = '4.2') = 'deducoes';
  assert (select dre_group from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and code = '4.1') = 'despesas_financeiras';
  assert (select dre_group from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and code = '8.3') = 'despesas_operacionais';
  -- custos de obra e receitas continuam
  assert (select count(*) from public.categories where company_id = '70000000-0000-0000-0000-00000000000a'
           and parent_id is null and name in ('Materiais', 'Mão de obra', 'Vendas', 'Serviços', 'Rendimentos')) = 5;
end $$;

-- subcategoria nova herda tipo e grupo; neto é recusado; outra empresa é recusada
do $$
declare v_parent uuid; v_child uuid;
begin
  select id into v_parent from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and code = '7';
  insert into public.categories (company_id, parent_id, name, type) values
    ('70000000-0000-0000-0000-00000000000a', v_parent, 'Energia', 'receita') returning id into v_child;
  assert (select type::text || dre_group::text from public.categories where id = v_child) = 'despesadespesas_operacionais';
  begin
    insert into public.categories (company_id, parent_id, name, type) values ('70000000-0000-0000-0000-00000000000a', v_child, 'x', 'despesa');
    raise exception 'FALHOU: aceitou 3º nível';
  exception when check_violation then null;
  end;
  insert into public.companies (id, name) values ('70000000-0000-0000-0000-00000000000b', 'Plano B');
  begin
    insert into public.categories (company_id, parent_id, name, type) values ('70000000-0000-0000-0000-00000000000b', v_parent, 'x', 'despesa');
    raise exception 'FALHOU: aceitou categoria de outra empresa';
  exception when foreign_key_violation then null;
  end;
  -- mudar o grupo da categoria leva junto as subcategorias que seguiam o dela (Impostos fica)
  update public.categories set dre_group = 'custos' where company_id = '70000000-0000-0000-0000-00000000000a' and code = '4';
  assert (select dre_group from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and code = '4.1') = 'custos';
  assert (select dre_group from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and code = '4.2') = 'deducoes';
  update public.categories set dre_group = 'despesas_financeiras' where company_id = '70000000-0000-0000-0000-00000000000a' and code = '4';
end $$;

-- lançamentos: subcategory preenchida; DRE e fluxo por categoria
insert into public.accounts_payable (company_id, description, amount, competence_date, due_date, paid_date, category_id) values
  ('70000000-0000-0000-0000-00000000000a', 'Conta de luz?', 100, '2026-01-10', '2026-01-10', '2026-01-10',
     (select id from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and code = '7.1')),
  ('70000000-0000-0000-0000-00000000000a', 'Celular',       50,  '2026-01-12', '2026-01-12', '2026-01-12',
     (select id from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and code = '7.2')),
  ('70000000-0000-0000-0000-00000000000a', 'DAS',           300, '2026-01-20', '2026-02-20', null,
     (select id from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and code = '4.2'));
insert into public.accounts_receivable (company_id, description, amount, competence_date, due_date, received_date, category_id) values
  ('70000000-0000-0000-0000-00000000000a', 'Projeto', 2000, '2026-01-05', '2026-01-15', '2026-01-15',
     (select id from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and name = 'Serviços'));

-- relatórios como usuário da empresa (RPCs liberadas para authenticated)
set local role authenticated;
set local request.jwt.claims = '{"sub":"71000000-0000-0000-0000-00000000000a","role":"authenticated"}';
do $$
declare v_got text;
begin
  assert (select subcategory from public.accounts_payable where description = 'Celular') = 'Plano Celular';
  select string_agg(format('%s|%s|%s', dre_group, category_name, coalesce(subcategory_name, '-')) || '|' || total, ';'
                    order by dre_group, category_order, subcategory_name)
    into v_got from public.rpc_dre('2026-01-01', '2026-01-31', '70000000-0000-0000-0000-00000000000a');
  assert v_got = 'receita_bruta|Serviços|-|2000.00;deducoes|Financeiros|Impostos|300.00;'
              || 'despesas_operacionais|Utilities|Internet|100.00;despesas_operacionais|Utilities|Plano Celular|50.00',
    format('rpc_dre: %s', v_got);
  -- resumo continua batendo
  assert (select deducoes from public.rpc_dre_summary('2026-01-01', '2026-01-31', '70000000-0000-0000-0000-00000000000a')) = 300;
  select string_agg(format('%s|%s|%s|%s', tipo, category_name, coalesce(subcategory_name, '-'), total), ';'
                    order by tipo, category_order, subcategory_name)
    into v_got from public.rpc_cash_flow_by_category('2026-01-01', '2026-02-28', '70000000-0000-0000-0000-00000000000a');
  assert v_got = 'entrada|Serviços|-|2000.00;saida|Utilities|Internet|100.00;saida|Utilities|Plano Celular|50.00',
    format('rpc_cash_flow_by_category: %s', v_got);
end $$;

reset role;

-- migração das categorias antigas: lançamentos remapeados e categoria antiga removida
do $$
declare v_old uuid;
begin
  insert into public.categories (company_id, name, type, dre_group)
  values ('70000000-0000-0000-0000-00000000000a', 'Salários', 'despesa', 'despesas_operacionais') returning id into v_old;
  insert into public.accounts_payable (company_id, description, amount, due_date, category_id)
  values ('70000000-0000-0000-0000-00000000000a', 'Folha antiga', 900, '2026-01-05', v_old);
  perform public.apply_category_plan('70000000-0000-0000-0000-00000000000a');
  assert not exists (select 1 from public.categories where id = v_old), 'Salários antiga deveria sair';
  assert (select c.code || ' ' || a.subcategory from public.accounts_payable a join public.categories c on c.id = a.category_id
           where a.description = 'Folha antiga') = '5.1 Salário';
  -- idempotente
  perform public.apply_category_plan('70000000-0000-0000-0000-00000000000a');
  assert (select count(*) from public.categories where company_id = '70000000-0000-0000-0000-00000000000a' and parent_id is not null and type = 'despesa') = 26;
end $$;

\echo '07_plano_de_contas_test: OK'
rollback;
