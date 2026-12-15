-- =====================================================================
-- Testes da V2 (0005_v2.sql) — Backend agente B. Ver docs/CONTRATO_V2.md.
-- Unidades de negócio, centros de custo, cadastros (parties), status da
-- obra, caixinha no formato da planilha, contas bancárias, transferências,
-- extrato/conciliação, filtros por unidade nas RPCs e alertas do dashboard.
-- Tudo numa transação com rollback. Rodar via supabase/tests/run.sh.
--
-- Empresas:  A = 50..0a (unidades, obras, relatórios, dashboard)
--            B = 50..0b (contraparte para isolamento / outra empresa)
--            C = 50..0c (bancos e conciliação)
-- =====================================================================
\set ON_ERROR_STOP 1
begin;

-- ---------------------------------------------------------------------
-- 0) Estrutura: tabelas, colunas, assinaturas e views
-- ---------------------------------------------------------------------
do $$
declare r record; v_missing text;
begin
  select string_agg(x.t || '.' || x.c, ', ') into v_missing
    from (values
      ('business_units','id'), ('business_units','company_id'), ('business_units','name'),
      ('business_units','description'), ('business_units','color'), ('business_units','active'),
      ('cost_centers','kind'), ('cost_centers','client_id'), ('cost_centers','business_unit_id'), ('cost_centers','active'),
      ('bank_accounts','business_unit_id'), ('bank_accounts','bank_name'), ('bank_accounts','agency'),
      ('bank_accounts','account_number'), ('bank_accounts','pix_key'), ('bank_accounts','initial_balance'),
      ('bank_accounts','initial_balance_date'), ('bank_accounts','active'),
      ('bank_transfers','from_account_id'), ('bank_transfers','to_account_id'), ('bank_transfers','transfer_date'),
      ('bank_transfers','amount'), ('bank_transfers','description'), ('bank_transfers','created_by'),
      ('bank_statement_lines','bank_account_id'), ('bank_statement_lines','line_date'),
      ('bank_statement_lines','description'), ('bank_statement_lines','amount'), ('bank_statement_lines','fitid'),
      ('bank_statement_lines','document'), ('bank_statement_lines','balance'), ('bank_statement_lines','import_batch'),
      ('bank_statement_lines','status'), ('bank_statement_lines','matched_kind'), ('bank_statement_lines','matched_id'),
      ('bank_statement_lines','reconciled_at'), ('bank_statement_lines','reconciled_by'),
      ('parties','type'), ('parties','name'), ('parties','document'), ('parties','email'), ('parties','phone'),
      ('parties','pix_key'), ('parties','bank_name'), ('parties','agency'), ('parties','account_number'),
      ('parties','role'), ('parties','notes'), ('parties','active'),
      ('accounts_payable','business_unit_id'), ('accounts_payable','cost_center_id'),
      ('accounts_payable','bank_account_id'), ('accounts_payable','party_id'), ('accounts_payable','client_id'),
      ('accounts_receivable','business_unit_id'), ('accounts_receivable','cost_center_id'),
      ('accounts_receivable','bank_account_id'), ('accounts_receivable','party_id'),
      ('cash_transactions','business_unit_id'), ('cash_transactions','cost_center_id'),
      ('cash_transactions','bank_account_id'), ('cash_transactions','party_id'), ('cash_transactions','supplier'),
      ('cash_transactions','subcategory'), ('accounts_payable','subcategory'), ('accounts_receivable','subcategory'),
      ('accounts_payable_view','subcategory'), ('accounts_receivable_view','subcategory'),
      ('clients','business_unit_id'), ('clients','status'), ('clients','obra_name'), ('clients','start_date'),
      ('clients','end_date'), ('clients','cash_number'),
      ('client_cash_entries','party_id'), ('client_cash_entries','supplier'), ('client_cash_entries','subcategory'),
      ('client_cash_entries','payment_method'), ('client_cash_entries','notes'),
      ('budget_items','party_id'), ('budget_items','subcategory'), ('budget_items','payment_method'),
      -- views
      ('clients_view','status'), ('clients_view','obra_name'), ('clients_view','start_date'), ('clients_view','end_date'),
      ('clients_view','cash_number'), ('clients_view','business_unit_id'), ('clients_view','custos_j1'),
      ('clients_view','custo_total_obra'), ('clients_view','saldo'), ('clients_view','total_orcado'),
      ('client_cash_view','supplier'), ('client_cash_view','subcategory'), ('client_cash_view','payment_method'),
      ('client_cash_view','notes'), ('client_cash_view','party_id'), ('client_cash_view','entrada'),
      ('client_cash_view','saida'), ('client_cash_view','valor'), ('client_cash_view','caixa'),
      ('accounts_payable_view','business_unit_id'), ('accounts_payable_view','status'),
      ('obra_costs_view','client_id'), ('obra_costs_view','company_id'), ('obra_costs_view','total_caixinha_saidas'),
      ('obra_costs_view','total_custos_j1'), ('obra_costs_view','custos_j1_pagos'),
      ('obra_costs_view','custo_total_obra'), ('obra_costs_view','total_aportes'),
      ('bank_account_balances_view','bank_account_id'), ('bank_account_balances_view','company_id'),
      ('bank_account_balances_view','name'), ('bank_account_balances_view','bank_name'),
      ('bank_account_balances_view','business_unit_id'), ('bank_account_balances_view','saldo_sistema'),
      ('bank_account_balances_view','saldo_extrato'), ('bank_account_balances_view','diferenca'),
      ('bank_account_balances_view','linhas_pendentes'), ('bank_account_balances_view','ultima_importacao')
    ) as x(t, c)
   where not exists (select 1 from information_schema.columns ic
                      where ic.table_schema = 'public' and ic.table_name = x.t and ic.column_name = x.c);
  assert v_missing is null, 'colunas ausentes: ' || coalesce(v_missing, '');

  -- novas assinaturas existem; antigas foram removidas (sem overload ambíguo)
  for r in select unnest(array[
      'public.rpc_cash_flow(date,date,uuid,uuid)', 'public.rpc_cash_flow_projection(date,date,uuid,uuid)',
      'public.rpc_dre(date,date,uuid,uuid)', 'public.rpc_dre_summary(date,date,uuid,uuid)',
      'public.rpc_dre_vs_cash(date,date,uuid,uuid)', 'public.rpc_company_dashboard(uuid,uuid)',
      'public.rpc_reconciliation_suggestions(uuid)']) as f
  loop
    assert to_regprocedure(r.f) is not null, 'função ausente: ' || r.f;
    assert has_function_privilege('authenticated', r.f, 'execute'), 'authenticated sem execute em ' || r.f;
    assert not has_function_privilege('anon', r.f, 'execute'), 'anon executa ' || r.f;
  end loop;
  for r in select unnest(array[
      'public.rpc_cash_flow(date,date,uuid)', 'public.rpc_cash_flow_projection(date,date,uuid)',
      'public.rpc_dre(date,date,uuid)', 'public.rpc_dre_summary(date,date,uuid)',
      'public.rpc_dre_vs_cash(date,date,uuid)', 'public.rpc_company_dashboard(uuid)']) as f
  loop
    assert to_regprocedure(r.f) is null, 'assinatura antiga ainda existe (overload ambíguo): ' || r.f;
  end loop;

  -- views novas com security_invoker; tabelas novas com RLS
  for r in select unnest(array['obra_costs_view', 'bank_account_balances_view', 'clients_view', 'client_cash_view',
                               'accounts_payable_view', 'accounts_receivable_view']) as v
  loop
    assert (select coalesce(c.reloptions @> array['security_invoker=on']
                            or c.reloptions @> array['security_invoker=true'], false)
              from pg_class c where c.oid = ('public.' || r.v)::regclass),
           'view sem security_invoker: ' || r.v;
  end loop;
  for r in select unnest(array['business_units', 'cost_centers', 'bank_accounts', 'bank_transfers',
                               'bank_statement_lines', 'parties']) as t
  loop
    assert (select c.relrowsecurity from pg_class c where c.oid = ('public.' || r.t)::regclass),
           'tabela sem RLS: ' || r.t;
    assert not has_table_privilege('anon', ('public.' || r.t)::regclass,
                                   'select,insert,update,delete,truncate,references,trigger'),
           'anon com privilégio em ' || r.t;
    assert not has_table_privilege('authenticated', ('public.' || r.t)::regclass, 'truncate'),
           'authenticated com TRUNCATE em ' || r.t;
    assert has_table_privilege('authenticated', ('public.' || r.t)::regclass, 'select,insert,update,delete'),
           'authenticated sem CRUD em ' || r.t;
  end loop;
  for r in select unnest(array['obra_costs_view', 'bank_account_balances_view']) as v loop
    assert not has_table_privilege('anon', ('public.' || r.v)::regclass, 'select'), 'anon lê ' || r.v;
    assert has_table_privilege('authenticated', ('public.' || r.v)::regclass, 'select'), 'authenticated sem select em ' || r.v;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Setup (como postgres)
-- ---------------------------------------------------------------------
insert into public.companies (id, name) values
  ('50000000-0000-0000-0000-00000000000a', 'V2 Empresa A'),
  ('50000000-0000-0000-0000-00000000000b', 'V2 Empresa B'),
  ('50000000-0000-0000-0000-00000000000c', 'V2 Empresa C');

insert into auth.users (id, email, raw_app_meta_data) values
  ('51000000-0000-0000-0000-0000000000a1', 'ua.v2@teste.local',
   '{"company_id":"50000000-0000-0000-0000-00000000000a","role":"company_admin"}'),
  ('51000000-0000-0000-0000-0000000000b1', 'ub.v2@teste.local',
   '{"company_id":"50000000-0000-0000-0000-00000000000b","role":"company_user"}'),
  ('51000000-0000-0000-0000-0000000000c1', 'uc.v2@teste.local',
   '{"company_id":"50000000-0000-0000-0000-00000000000c","role":"company_user"}'),
  ('51000000-0000-0000-0000-0000000000ad', 'admin.v2@teste.local', '{}');
update public.profiles set role = 'admin' where id = '51000000-0000-0000-0000-0000000000ad';

-- Centros de custo de empresa criados automaticamente (trigger em companies)
do $$
declare v_c uuid;
begin
  foreach v_c in array array['50000000-0000-0000-0000-00000000000a', '50000000-0000-0000-0000-00000000000b',
                              '50000000-0000-0000-0000-00000000000c']::uuid[] loop
    assert (select count(*) from public.cost_centers
             where company_id = v_c and kind = 'empresa' and client_id is null
               and name in ('Administrativo', 'Comercial')) = 2,
           'centros Administrativo/Comercial não criados para ' || v_c;
  end loop;
end $$;

-- Unidades
insert into public.business_units (id, company_id, name, description) values
  ('52000000-0000-0000-0000-0000000000a1', '50000000-0000-0000-0000-00000000000a', 'J1 Engenharia', 'Projetos'),
  ('52000000-0000-0000-0000-0000000000a2', '50000000-0000-0000-0000-00000000000a', 'J1 Arquitetura', 'Obras'),
  ('52000000-0000-0000-0000-0000000000b1', '50000000-0000-0000-0000-00000000000b', 'Unidade B', null),
  ('52000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-00000000000c', 'Unidade C', null);

-- Cadastros
insert into public.parties (id, company_id, type, name, role) values
  ('53000000-0000-0000-0000-0000000000a1', '50000000-0000-0000-0000-00000000000a', 'fornecedor', 'SILFERRO', null),
  ('53000000-0000-0000-0000-0000000000a2', '50000000-0000-0000-0000-00000000000a', 'colaborador', 'JOÃO PEDREIRO', 'Pedreiro'),
  ('53000000-0000-0000-0000-0000000000a3', '50000000-0000-0000-0000-00000000000a', 'fornecedor', 'CAZZAMAR', null),
  ('53000000-0000-0000-0000-0000000000b1', '50000000-0000-0000-0000-00000000000b', 'fornecedor', 'Fornecedor B', null),
  ('53000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-00000000000c', 'prestador', 'Prestador C', 'Eletricista');

-- Contas bancárias
insert into public.bank_accounts (id, company_id, business_unit_id, name, bank_name, initial_balance, initial_balance_date) values
  ('54000000-0000-0000-0000-0000000000a1', '50000000-0000-0000-0000-00000000000a', '52000000-0000-0000-0000-0000000000a1', 'Itaú PJ', 'Itaú', 0, '2025-01-01'),
  ('54000000-0000-0000-0000-0000000000a2', '50000000-0000-0000-0000-00000000000a', null, 'Inter PJ', 'Inter', 0, '2025-01-01'),
  ('54000000-0000-0000-0000-0000000000b1', '50000000-0000-0000-0000-00000000000b', null, 'Banco B1', 'BB', 0, '2025-01-01'),
  ('54000000-0000-0000-0000-0000000000b2', '50000000-0000-0000-0000-00000000000b', null, 'Banco B2', 'BB', 0, '2025-01-01'),
  ('54000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-00000000000c', '52000000-0000-0000-0000-0000000000c1', 'Itaú C', 'Itaú', 1000, '2025-01-01'),
  ('54000000-0000-0000-0000-0000000000c2', '50000000-0000-0000-0000-00000000000c', null, 'Inter C', 'Inter', 500, '2025-01-01');

-- Clientes / obras
insert into public.clients (id, company_id, name, obra_name, start_date, cash_number, business_unit_id) values
  ('55000000-0000-0000-0000-0000000000a1', '50000000-0000-0000-0000-00000000000a', 'Cliente Um', 'Camboinhas', '2025-11-17', '001', '52000000-0000-0000-0000-0000000000a2'),
  ('55000000-0000-0000-0000-0000000000a2', '50000000-0000-0000-0000-00000000000a', 'Cliente Dois', null, null, null, null),
  ('55000000-0000-0000-0000-0000000000b1', '50000000-0000-0000-0000-00000000000b', 'Cliente B', null, null, null, null),
  ('55000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-00000000000c', 'Cliente C', null, null, null, null);

-- Transferências e extrato de A e B (para os testes de isolamento)
insert into public.bank_transfers (id, company_id, from_account_id, to_account_id, transfer_date, amount, description) values
  ('59000000-0000-0000-0000-0000000000a1', '50000000-0000-0000-0000-00000000000a',
   '54000000-0000-0000-0000-0000000000a1', '54000000-0000-0000-0000-0000000000a2', '2025-03-01', 10, 'Transf A'),
  ('59000000-0000-0000-0000-0000000000b1', '50000000-0000-0000-0000-00000000000b',
   '54000000-0000-0000-0000-0000000000b1', '54000000-0000-0000-0000-0000000000b2', '2025-03-01', 10, 'Transf B');
insert into public.bank_statement_lines (id, company_id, bank_account_id, line_date, description, amount) values
  ('5b000000-0000-0000-0000-0000000000a1', '50000000-0000-0000-0000-00000000000a',
   '54000000-0000-0000-0000-0000000000a1', '2025-03-01', 'TED ENVIADA', -10),
  ('5b000000-0000-0000-0000-0000000000b1', '50000000-0000-0000-0000-00000000000b',
   '54000000-0000-0000-0000-0000000000b1', '2025-03-01', 'TED ENVIADA', -10);

-- Payable de B pago em 2025-01-10 (R$ 300) — não pode aparecer nas sugestões de C
insert into public.accounts_payable (id, company_id, description, amount, due_date, paid_date, bank_account_id) values
  ('56000000-0000-0000-0000-0000000000b1', '50000000-0000-0000-0000-00000000000b', 'Pagamento B', 300,
   '2025-01-10', '2025-01-10', '54000000-0000-0000-0000-0000000000b1');

-- centros de custo de B (gerados automaticamente) para os testes de outra empresa
do $$ begin
  perform set_config('test.cc_b', (select id::text from public.cost_centers
    where company_id = '50000000-0000-0000-0000-00000000000b' and name = 'Administrativo'), true);
  perform set_config('test.cc_b_obra', (select id::text from public.cost_centers
    where company_id = '50000000-0000-0000-0000-00000000000b' and client_id = '55000000-0000-0000-0000-0000000000b1'), true);
  assert current_setting('test.cc_b_obra', true) is not null and current_setting('test.cc_b_obra', true) <> '',
         'centro de obra do Cliente B não foi criado';
end $$;

-- ---------------------------------------------------------------------
-- 1) Isolamento RLS entre empresas em TODAS as tabelas/views novas
-- ---------------------------------------------------------------------
set local role authenticated;

-- usuário A
set local request.jwt.claims = '{"sub":"51000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
do $$
declare t text; v_tot bigint; v_outros bigint;
begin
  foreach t in array array['business_units', 'cost_centers', 'parties', 'bank_accounts', 'bank_transfers',
                           'bank_statement_lines', 'bank_account_balances_view', 'obra_costs_view'] loop
    execute format('select count(*), count(*) filter (where company_id is distinct from public.current_company_id()) from public.%I', t)
      into v_tot, v_outros;
    assert v_outros = 0, format('A vê %s linhas de outra empresa em %s', v_outros, t);
    -- (obra_costs_view pode omitir obras sem movimento)
    assert v_tot > 0 or t = 'obra_costs_view', format('A deveria ver as próprias linhas em %s', t);
  end loop;
  assert (select count(*) from public.business_units) = 2, 'A vê exatamente 2 unidades';
  assert (select count(*) from public.bank_accounts) = 2, 'A vê exatamente 2 contas';
end $$;

-- usuário C
set local request.jwt.claims = '{"sub":"51000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
do $$
declare t text; v_tot bigint; v_outros bigint;
begin
  foreach t in array array['business_units', 'cost_centers', 'parties', 'bank_accounts',
                           'bank_account_balances_view', 'obra_costs_view'] loop
    execute format('select count(*), count(*) filter (where company_id is distinct from public.current_company_id()) from public.%I', t)
      into v_tot, v_outros;
    assert v_outros = 0, format('C vê %s linhas de outra empresa em %s', v_outros, t);
    assert v_tot > 0 or t = 'obra_costs_view', format('C deveria ver as próprias linhas em %s', t);
  end loop;
  assert (select count(*) from public.bank_transfers) = 0, 'C não vê transferências de A/B';
  assert (select count(*) from public.bank_statement_lines) = 0, 'C não vê extrato de A/B';
end $$;

-- usuário B: vê só o seu, e não consegue ler/alterar/apagar/inserir em A
set local request.jwt.claims = '{"sub":"51000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
do $$
declare t text; s text; v_tot bigint; v_outros bigint; n bigint; ok boolean;
begin
  foreach t in array array['business_units', 'cost_centers', 'parties', 'bank_accounts', 'bank_transfers',
                           'bank_statement_lines', 'bank_account_balances_view', 'obra_costs_view'] loop
    execute format('select count(*), count(*) filter (where company_id is distinct from public.current_company_id()) from public.%I', t)
      into v_tot, v_outros;
    assert v_outros = 0, format('B vê %s linhas de outra empresa em %s', v_outros, t);
    assert v_tot > 0 or t = 'obra_costs_view', format('B deveria ver as próprias linhas em %s', t);
  end loop;

  foreach t in array array['business_units', 'cost_centers', 'parties', 'bank_accounts', 'bank_transfers',
                           'bank_statement_lines'] loop
    execute format('update public.%I set company_id = company_id where company_id = %L', t,
                   '50000000-0000-0000-0000-00000000000a');
    get diagnostics n = row_count;
    assert n = 0, format('B alterou %s linhas de A em %s', n, t);
    execute format('delete from public.%I where company_id = %L', t, '50000000-0000-0000-0000-00000000000a');
    get diagnostics n = row_count;
    assert n = 0, format('B apagou %s linhas de A em %s', n, t);
  end loop;

  -- inserts com company_id de A: bloqueados
  foreach s in array array[
    $q$insert into public.business_units (company_id, name) values ('50000000-0000-0000-0000-00000000000a', 'hack')$q$,
    $q$insert into public.cost_centers (company_id, name, kind) values ('50000000-0000-0000-0000-00000000000a', 'hack', 'empresa')$q$,
    $q$insert into public.parties (company_id, type, name) values ('50000000-0000-0000-0000-00000000000a', 'fornecedor', 'hack')$q$,
    $q$insert into public.bank_accounts (company_id, name) values ('50000000-0000-0000-0000-00000000000a', 'hack')$q$,
    $q$insert into public.bank_transfers (company_id, from_account_id, to_account_id, amount)
       values ('50000000-0000-0000-0000-00000000000a', '54000000-0000-0000-0000-0000000000a1', '54000000-0000-0000-0000-0000000000a2', 1)$q$,
    $q$insert into public.bank_statement_lines (company_id, bank_account_id, line_date, description, amount)
       values ('50000000-0000-0000-0000-00000000000a', '54000000-0000-0000-0000-0000000000a1', '2025-01-01', 'hack', 1)$q$
  ] loop
    ok := false;
    begin execute s; exception when others then ok := true; end;
    assert ok, 'B não deveria inserir em A: ' || s;
  end loop;

  -- controle positivo: B insere na própria empresa (defaults) — desfeito no fim do bloco
  begin
    insert into public.business_units (name) values ('Nova B');
    insert into public.cost_centers (name, kind) values ('Centro B', 'empresa');
    insert into public.parties (type, name) values ('colaborador', 'Colab B');
    insert into public.bank_accounts (name) values ('Conta B3');
    insert into public.bank_transfers (from_account_id, to_account_id, amount)
      values ('54000000-0000-0000-0000-0000000000b1', '54000000-0000-0000-0000-0000000000b2', 5);
    insert into public.bank_statement_lines (bank_account_id, line_date, description, amount)
      values ('54000000-0000-0000-0000-0000000000b1', '2025-01-02', 'linha B', 5);
    assert (select company_id from public.business_units where name = 'Nova B') = '50000000-0000-0000-0000-00000000000b',
           'default company_id em business_units';
    assert (select created_by from public.bank_transfers where amount = 5) = auth.uid(), 'default created_by em bank_transfers';
    assert (select transfer_date from public.bank_transfers where amount = 5) = public.today_br(), 'default transfer_date';
    assert (select status from public.bank_statement_lines where description = 'linha B') = 'pendente', 'status default pendente';
    assert (select initial_balance_date from public.bank_accounts where name = 'Conta B3') = public.today_br(),
           'default initial_balance_date';
    raise exception using errcode = 'P0001', message = '__rollback__';
  exception when others then
    if sqlerrm <> '__rollback__' then raise; end if;
  end;

  -- sugestões de conciliação de conta de outra empresa: nada (ou erro)
  begin
    select count(*) into n from public.rpc_reconciliation_suggestions('54000000-0000-0000-0000-0000000000c1');
  exception when others then n := 0;
  end;
  assert n = 0, 'B não pode ver sugestões da conta de C';
end $$;

-- admin vê tudo
set local request.jwt.claims = '{"sub":"51000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
do $$
declare t text; n bigint;
begin
  foreach t in array array['business_units', 'cost_centers', 'parties', 'bank_accounts', 'bank_account_balances_view'] loop
    execute format('select count(distinct company_id) from public.%I where company_id in (%L, %L, %L)', t,
                   '50000000-0000-0000-0000-00000000000a', '50000000-0000-0000-0000-00000000000b',
                   '50000000-0000-0000-0000-00000000000c') into n;
    assert n = 3, format('admin deveria ver as 3 empresas em %s (viu %s)', t, n);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 2) Validação de mesma empresa (usuário A referenciando ids de B)
-- ---------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"51000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
do $$
declare s text; ok boolean; v_err text;
begin
  foreach s in array array[
    -- unidade de B
    $q$insert into public.accounts_payable (description, amount, due_date, business_unit_id) values ('x', 1, '2099-01-01', '52000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.accounts_receivable (description, amount, due_date, business_unit_id) values ('x', 1, '2099-01-01', '52000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.cash_transactions (description, type, amount, business_unit_id) values ('x', 'saida', 1, '52000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.clients (name, business_unit_id) values ('x', '52000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.bank_accounts (name, business_unit_id) values ('x', '52000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.cost_centers (name, kind, business_unit_id) values ('x', 'empresa', '52000000-0000-0000-0000-0000000000b1')$q$,
    -- centro de custo de B
    $q$insert into public.accounts_payable (description, amount, due_date, cost_center_id) values ('x', 1, '2099-01-01', current_setting('test.cc_b')::uuid)$q$,
    $q$insert into public.accounts_payable (description, amount, due_date, cost_center_id) values ('x', 1, '2099-01-01', current_setting('test.cc_b_obra')::uuid)$q$,
    $q$insert into public.accounts_receivable (description, amount, due_date, cost_center_id) values ('x', 1, '2099-01-01', current_setting('test.cc_b')::uuid)$q$,
    $q$insert into public.cash_transactions (description, type, amount, cost_center_id) values ('x', 'saida', 1, current_setting('test.cc_b')::uuid)$q$,
    -- cadastro de B
    $q$insert into public.accounts_payable (description, amount, due_date, party_id) values ('x', 1, '2099-01-01', '53000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.accounts_receivable (description, amount, due_date, party_id) values ('x', 1, '2099-01-01', '53000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.cash_transactions (description, type, amount, party_id) values ('x', 'saida', 1, '53000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.client_cash_entries (client_id, category, type, amount, party_id) values ('55000000-0000-0000-0000-0000000000a2', 'MATERIAL', 'saida', 1, '53000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.budget_items (client_id, description, unit_price, status, party_id) values ('55000000-0000-0000-0000-0000000000a2', 'x', 1, 'orcado', '53000000-0000-0000-0000-0000000000b1')$q$,
    -- conta bancária de B
    $q$insert into public.accounts_payable (description, amount, due_date, bank_account_id) values ('x', 1, '2099-01-01', '54000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.accounts_receivable (description, amount, due_date, bank_account_id) values ('x', 1, '2099-01-01', '54000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.cash_transactions (description, type, amount, bank_account_id) values ('x', 'saida', 1, '54000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.bank_transfers (from_account_id, to_account_id, amount) values ('54000000-0000-0000-0000-0000000000a1', '54000000-0000-0000-0000-0000000000b1', 1)$q$,
    $q$insert into public.bank_transfers (from_account_id, to_account_id, amount) values ('54000000-0000-0000-0000-0000000000b1', '54000000-0000-0000-0000-0000000000a1', 1)$q$,
    $q$insert into public.bank_statement_lines (bank_account_id, line_date, description, amount) values ('54000000-0000-0000-0000-0000000000b1', '2025-01-01', 'x', 1)$q$,
    -- cliente (obra) de B
    $q$insert into public.accounts_payable (description, amount, due_date, client_id) values ('x', 1, '2099-01-01', '55000000-0000-0000-0000-0000000000b1')$q$,
    $q$insert into public.cost_centers (name, kind, client_id) values ('x', 'obra', '55000000-0000-0000-0000-0000000000b1')$q$,
    -- update trocando para referência de B
    $q$update public.clients set business_unit_id = '52000000-0000-0000-0000-0000000000b1' where id = '55000000-0000-0000-0000-0000000000a2'$q$,
    $q$update public.bank_accounts set business_unit_id = '52000000-0000-0000-0000-0000000000b1' where id = '54000000-0000-0000-0000-0000000000a2'$q$
  ] loop
    ok := false;
    begin execute s; exception when others then ok := true; v_err := sqlerrm; end;
    assert ok, 'deveria falhar (referência de outra empresa): ' || s;
  end loop;

  -- mesmos comandos com ids de A funcionam (controle positivo, desfeito no fim)
  begin
    insert into public.accounts_payable (description, amount, due_date, business_unit_id, cost_center_id, party_id, bank_account_id, client_id)
      values ('ok', 1, '2099-01-01', '52000000-0000-0000-0000-0000000000a1',
              (select id from public.cost_centers where name = 'Administrativo'),
              '53000000-0000-0000-0000-0000000000a1', '54000000-0000-0000-0000-0000000000a1',
              '55000000-0000-0000-0000-0000000000a2');
    insert into public.accounts_receivable (description, amount, due_date, business_unit_id, cost_center_id, party_id, bank_account_id)
      values ('ok', 1, '2099-01-01', '52000000-0000-0000-0000-0000000000a1',
              (select id from public.cost_centers where name = 'Comercial'),
              '53000000-0000-0000-0000-0000000000a1', '54000000-0000-0000-0000-0000000000a1');
    insert into public.cash_transactions (description, type, amount, business_unit_id, cost_center_id, bank_account_id)
      values ('ok', 'saida', 1, '52000000-0000-0000-0000-0000000000a1',
              (select id from public.cost_centers where name = 'Administrativo'), '54000000-0000-0000-0000-0000000000a1');
    insert into public.clients (name, business_unit_id) values ('ok', '52000000-0000-0000-0000-0000000000a2');
    insert into public.bank_accounts (name, business_unit_id) values ('ok', '52000000-0000-0000-0000-0000000000a2');
    insert into public.cost_centers (name, kind, business_unit_id) values ('ok', 'empresa', '52000000-0000-0000-0000-0000000000a1');
    insert into public.client_cash_entries (client_id, category, type, amount, party_id)
      values ('55000000-0000-0000-0000-0000000000a2', 'MATERIAL', 'saida', 1, '53000000-0000-0000-0000-0000000000a1');
    insert into public.budget_items (client_id, description, unit_price, status, party_id)
      values ('55000000-0000-0000-0000-0000000000a2', 'ok', 1, 'orcado', '53000000-0000-0000-0000-0000000000a1');
    insert into public.bank_transfers (from_account_id, to_account_id, amount)
      values ('54000000-0000-0000-0000-0000000000a1', '54000000-0000-0000-0000-0000000000a2', 1);
    insert into public.bank_statement_lines (bank_account_id, line_date, description, amount)
      values ('54000000-0000-0000-0000-0000000000a2', '2025-01-01', 'ok', 1);
    update public.clients set business_unit_id = '52000000-0000-0000-0000-0000000000a1' where id = '55000000-0000-0000-0000-0000000000a2';
    raise exception using errcode = 'P0001', message = '__rollback__';
  exception when others then
    if sqlerrm <> '__rollback__' then raise; end if;
  end;

  -- restrições básicas
  foreach s in array array[
    $q$insert into public.business_units (name) values ('J1 Engenharia')$q$,                       -- unique(company_id, name)
    $q$insert into public.cost_centers (name, kind) values ('Administrativo', 'empresa')$q$,       -- unique(company_id, name)
    $q$insert into public.cost_centers (name, kind) values ('Outro', 'projeto')$q$,                -- kind inválido
    $q$insert into public.parties (type, name) values ('cliente', 'x')$q$,                         -- type inválido
    $q$insert into public.clients (name, status) values ('x', 'pausado')$q$,                       -- status inválido
    $q$insert into public.bank_transfers (from_account_id, to_account_id, amount) values ('54000000-0000-0000-0000-0000000000a1', '54000000-0000-0000-0000-0000000000a1', 1)$q$,
    $q$insert into public.bank_transfers (from_account_id, to_account_id, amount) values ('54000000-0000-0000-0000-0000000000a1', '54000000-0000-0000-0000-0000000000a2', 0)$q$,
    $q$insert into public.bank_statement_lines (bank_account_id, line_date, description, amount) values ('54000000-0000-0000-0000-0000000000a1', '2025-01-01', 'zero', 0)$q$,
    $q$insert into public.bank_statement_lines (bank_account_id, line_date, description, amount, status) values ('54000000-0000-0000-0000-0000000000a1', '2025-01-01', 'x', 1, 'outro')$q$
  ] loop
    ok := false;
    begin execute s; exception when others then ok := true; end;
    assert ok, 'deveria falhar (restrição): ' || s;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 3) Centros de custo de obra, status da obra, cadastros e caixinha
-- ---------------------------------------------------------------------
do $$
declare v_cc1 uuid; v_cc2 uuid; v_id uuid; v_cli uuid; r record;
begin
  -- centro de obra criado por cliente: 'Obra – ' || coalesce(obra_name, name)
  select * into r from public.cost_centers where client_id = '55000000-0000-0000-0000-0000000000a1';
  assert r.id is not null, 'centro de obra do Cliente Um não criado';
  assert r.kind = 'obra' and r.name = 'Obra – Camboinhas', format('centro de obra Cliente Um: %s/%s', r.kind, r.name);
  v_cc1 := r.id;
  select * into r from public.cost_centers where client_id = '55000000-0000-0000-0000-0000000000a2';
  assert r.kind = 'obra' and r.name = 'Obra – Cliente Dois', format('centro de obra Cliente Dois: %s', r.name);
  v_cc2 := r.id;
  assert (select count(*) from public.cost_centers where kind = 'obra') = 2, 'A deveria ter 2 centros de obra';

  -- cliente criado pelo usuário (defaults) também ganha centro
  insert into public.clients (name, obra_name) values ('Cliente Três', 'Itaipu') returning id into v_cli;
  assert exists (select 1 from public.cost_centers where client_id = v_cli and kind = 'obra' and name = 'Obra – Itaipu'),
         'centro de obra para cliente novo';

  -- renomear mantém o centro em sincronia
  update public.clients set name = 'Cliente Dois Renomeado' where id = '55000000-0000-0000-0000-0000000000a2';
  assert (select name from public.cost_centers where id = v_cc2) = 'Obra – Cliente Dois Renomeado',
         format('centro não acompanhou o nome: %s', (select name from public.cost_centers where id = v_cc2));
  update public.clients set obra_name = 'Itaipu II' where id = v_cli;
  assert exists (select 1 from public.cost_centers where client_id = v_cli and name = 'Obra – Itaipu II'),
         'centro não acompanhou obra_name';
  assert (select count(*) from public.cost_centers where client_id = v_cli) = 1, 'renomear não deve duplicar centro';

  -- ---------------- status ↔ active / end_date ----------------
  select * into r from public.clients where id = v_cli;
  assert r.status = 'ativo' and r.active and r.end_date is null, 'cliente novo: ativo';
  update public.clients set status = 'em_andamento' where id = v_cli;
  select * into r from public.clients where id = v_cli;
  assert r.active, 'em_andamento => active';
  update public.clients set status = 'concluido' where id = v_cli;
  select * into r from public.clients where id = v_cli;
  assert not r.active, 'concluido => não active';
  assert r.end_date = public.today_br(), format('end_date ao concluir: %s', r.end_date);
  update public.clients set status = 'ativo' where id = v_cli;
  assert (select active from public.clients where id = v_cli), 'reaberto => active';
  update public.clients set status = 'concluido', end_date = '2025-06-30' where id = v_cli;
  assert (select end_date from public.clients where id = v_cli) = '2025-06-30', 'end_date informado é mantido';
  update public.clients set status = 'inativo' where id = v_cli;
  assert not (select active from public.clients where id = v_cli), 'inativo => não active';
  insert into public.clients (name, status) values ('Já inativo', 'inativo') returning id into v_id;
  assert not (select active from public.clients where id = v_id), 'insert inativo => não active';
  assert (select status from public.clients_view where id = v_id) = 'inativo', 'clients_view expõe status';
  delete from public.clients where id = v_id;
  -- total_clientes do dashboard continua contando só os "active"
  -- (Cliente Um e Cliente Dois ativos; Cliente Três inativo)
  assert (public.rpc_company_dashboard() ->> 'total_clientes')::int = 2,
         format('total_clientes: %s', public.rpc_company_dashboard() ->> 'total_clientes');

  -- ---------------- party_id preenche o texto vazio ----------------
  insert into public.accounts_payable (description, amount, due_date, party_id)
    values ('P party', 10, '2099-01-01', '53000000-0000-0000-0000-0000000000a1') returning id into v_id;
  assert (select supplier from public.accounts_payable where id = v_id) = 'SILFERRO', 'payable: supplier do cadastro';
  insert into public.accounts_payable (description, amount, due_date, party_id, supplier)
    values ('P party vazio', 10, '2099-01-01', '53000000-0000-0000-0000-0000000000a1', '') returning id into v_id;
  assert (select supplier from public.accounts_payable where id = v_id) = 'SILFERRO', 'payable: supplier vazio => cadastro';
  insert into public.accounts_payable (description, amount, due_date, party_id, supplier)
    values ('P party texto', 10, '2099-01-01', '53000000-0000-0000-0000-0000000000a1', 'Texto livre') returning id into v_id;
  assert (select supplier from public.accounts_payable where id = v_id) = 'Texto livre', 'payable: texto informado é mantido';
  insert into public.accounts_payable (description, amount, due_date) values ('P sem party', 10, '2099-01-01')
    returning id into v_id;
  update public.accounts_payable set party_id = '53000000-0000-0000-0000-0000000000a2' where id = v_id;
  assert (select supplier from public.accounts_payable where id = v_id) = 'JOÃO PEDREIRO', 'payable: party no update';
  insert into public.accounts_receivable (description, amount, due_date, party_id)
    values ('R party', 10, '2099-01-01', '53000000-0000-0000-0000-0000000000a1') returning id into v_id;
  assert (select customer from public.accounts_receivable where id = v_id) = 'SILFERRO', 'receivable: customer do cadastro';
  -- avulsos (cash_transactions): party_id -> supplier; subcategory nas três tabelas
  insert into public.cash_transactions (description, type, amount, party_id, subcategory)
    values ('T party', 'saida', 10, '53000000-0000-0000-0000-0000000000a1', 'FERRO') returning id into v_id;
  assert (select supplier from public.cash_transactions where id = v_id) = 'SILFERRO', 'avulso: supplier do cadastro';
  assert (select subcategory from public.cash_transactions where id = v_id) = 'FERRO', 'avulso: subcategory';
  insert into public.cash_transactions (description, type, amount, party_id, supplier)
    values ('T party texto', 'saida', 10, '53000000-0000-0000-0000-0000000000a1', 'Outro nome') returning id into v_id;
  assert (select supplier from public.cash_transactions where id = v_id) = 'Outro nome', 'avulso: texto informado é mantido';
  update public.cash_transactions set supplier = null, party_id = '53000000-0000-0000-0000-0000000000a2' where id = v_id;
  assert (select supplier from public.cash_transactions where id = v_id) = 'JOÃO PEDREIRO', 'avulso: party no update';
  insert into public.cash_transactions (description, type, amount, supplier) values ('T texto', 'entrada', 10, 'Livre')
    returning id into v_id;
  assert (select supplier from public.cash_transactions where id = v_id) = 'Livre' and
         (select party_id from public.cash_transactions where id = v_id) is null, 'avulso: só texto livre';
  delete from public.cash_transactions where description in ('T party', 'T party texto', 'T texto');
  insert into public.accounts_payable (description, amount, due_date, subcategory)
    values ('P sub', 10, '2099-01-01', 'MÃO DE OBRA') returning id into v_id;
  assert (select subcategory from public.accounts_payable_view where id = v_id) = 'MÃO DE OBRA', 'payable_view: subcategory';
  insert into public.accounts_receivable (description, amount, due_date, subcategory)
    values ('R sub', 10, '2099-01-01', 'CAIXA') returning id into v_id;
  assert (select subcategory from public.accounts_receivable_view where id = v_id) = 'CAIXA', 'receivable_view: subcategory';
  delete from public.accounts_payable where description = 'P sub';
  delete from public.accounts_receivable where description = 'R sub';
  insert into public.client_cash_entries (client_id, entry_date, category, type, amount, party_id)
    values ('55000000-0000-0000-0000-0000000000a2', '2025-12-01', 'MATERIAL', 'saida', 10, '53000000-0000-0000-0000-0000000000a1')
    returning id into v_id;
  assert (select supplier from public.client_cash_entries where id = v_id) = 'SILFERRO', 'caixinha: supplier do cadastro';
  delete from public.client_cash_entries where id = v_id;
  insert into public.budget_items (client_id, description, unit_price, status, party_id)
    values ('55000000-0000-0000-0000-0000000000a2', 'Item party', 5, 'orcado', '53000000-0000-0000-0000-0000000000a3')
    returning id into v_id;
  assert (select supplier from public.budget_items where id = v_id) = 'CAZZAMAR', 'orçamento: supplier do cadastro';
  delete from public.budget_items where id = v_id;
end $$;

-- ---------------- caixinha do Cliente Um + custos J1 na obra ----------------
do $$
declare v_cc1 uuid; v_item uuid; v_id uuid; r record;
begin
  select id into v_cc1 from public.cost_centers where client_id = '55000000-0000-0000-0000-0000000000a1';

  insert into public.client_cash_entries
    (client_id, entry_date, category, subcategory, description, payment_method, type, amount, supplier, notes)
  values
    ('55000000-0000-0000-0000-0000000000a1', '2025-11-17', 'CRÉDITO', 'CAIXA', 'CAIXA DE OBRA', 'PIX', 'entrada', 45000, 'J1 ENGENHARIA', null),
    ('55000000-0000-0000-0000-0000000000a1', '2025-11-18', 'MATERIAL', 'FERRO', 'FERRO / ARAME / PREGOS', 'PIX', 'saida', 15804.80, 'SILFERRO', 'obs');

  -- orçamento comprado copia supplier/subcategory/payment_method para a saída do caixa
  insert into public.budget_items (client_id, item_date, description, category, subcategory, payment_method,
                                   supplier, quantity, unit_price, status)
    values ('55000000-0000-0000-0000-0000000000a1', '2025-11-19', 'Cimento', 'MATERIAL', 'BRUTO', 'PIX',
            'CAZZAMAR', 10, 100, 'comprado')
    returning id into v_item;
  select * into r from public.client_cash_entries where budget_item_id = v_item;
  assert r.id is not null and r.type = 'saida' and r.amount = 1000, 'saída do orçamento gerada';
  assert r.supplier = 'CAZZAMAR', format('saída do orçamento: supplier %s', r.supplier);
  assert r.subcategory = 'BRUTO', format('saída do orçamento: subcategory %s', r.subcategory);
  assert r.payment_method = 'PIX', format('saída do orçamento: payment_method %s', r.payment_method);
  update public.budget_items set subcategory = 'DIVERSOS', payment_method = 'Boleto', supplier = 'CAZZAMAR LTDA'
   where id = v_item;
  select * into r from public.client_cash_entries where budget_item_id = v_item;
  assert r.subcategory = 'DIVERSOS' and r.payment_method = 'Boleto' and r.supplier = 'CAZZAMAR LTDA',
         'update do orçamento sincroniza supplier/subcategory/payment_method';
  -- item com party_id e sem supplier: a saída também recebe o nome do cadastro
  insert into public.budget_items (client_id, item_date, description, category, quantity, unit_price, status, party_id)
    values ('55000000-0000-0000-0000-0000000000a1', '2026-01-10', 'Item via cadastro', 'MATERIAL', 1, 50, 'orcado',
            '53000000-0000-0000-0000-0000000000a1')
    returning id into v_id;
  assert not exists (select 1 from public.client_cash_entries where budget_item_id = v_id), 'orçado não gera saída';
  update public.budget_items set status = 'comprado' where id = v_id;
  assert (select supplier from public.client_cash_entries where budget_item_id = v_id) = 'SILFERRO',
         'saída do orçamento com supplier vindo do cadastro';
  delete from public.budget_items where id = v_id;

  -- client_cash_view expõe as colunas novas
  select * into r from public.client_cash_view
   where client_id = '55000000-0000-0000-0000-0000000000a1' and description = 'FERRO / ARAME / PREGOS';
  assert r.supplier = 'SILFERRO' and r.subcategory = 'FERRO' and r.payment_method = 'PIX' and r.notes = 'obs'
     and r.saida = 15804.80 and r.entrada = 0 and r.valor = -15804.80 and r.caixa = 29195.20,
         format('client_cash_view: %s', row_to_json(r));

  -- custos J1 alocados na obra (centro de custo da obra): client_id preenchido
  insert into public.accounts_payable (description, amount, due_date, paid_date, cost_center_id, party_id)
    values ('Mão de obra própria', 3000, '2024-12-01', '2024-12-01', v_cc1, '53000000-0000-0000-0000-0000000000a2')
    returning id into v_id;
  assert (select client_id from public.accounts_payable where id = v_id) = '55000000-0000-0000-0000-0000000000a1',
         'payable com centro de obra deveria preencher client_id';
  insert into public.accounts_payable (description, amount, due_date, cost_center_id)
    values ('Terceirizado elétrica', 2000, '2099-01-01', v_cc1) returning id into v_id;
  assert (select client_id from public.accounts_payable where id = v_id) = '55000000-0000-0000-0000-0000000000a1',
         'payable pendente com centro de obra: client_id';
  -- custo administrativo NÃO entra no custo da obra
  insert into public.accounts_payable (description, amount, due_date, cost_center_id)
    values ('Contador', 999, '2099-01-01', (select id from public.cost_centers where name = 'Administrativo'))
    returning id into v_id;
  assert (select client_id from public.accounts_payable where id = v_id) is null, 'centro de empresa não define client_id';

  -- obra_costs_view: caixinha (saídas 15804.80 + 1000) + custos J1 (3000 + 2000)
  select * into r from public.obra_costs_view where client_id = '55000000-0000-0000-0000-0000000000a1';
  assert r.company_id = '50000000-0000-0000-0000-00000000000a', 'obra_costs_view.company_id';
  assert r.total_caixinha_saidas = 16804.80, format('total_caixinha_saidas: %s', r.total_caixinha_saidas);
  assert r.total_aportes = 45000, format('total_aportes: %s', r.total_aportes);
  assert r.total_custos_j1 = 5000, format('total_custos_j1: %s', r.total_custos_j1);
  assert r.custos_j1_pagos = 3000, format('custos_j1_pagos: %s', r.custos_j1_pagos);
  assert r.custo_total_obra = 21804.80, format('custo_total_obra: %s', r.custo_total_obra);
  -- obra sem nada: zeros (ou ausente)
  select * into r from public.obra_costs_view where client_id = '55000000-0000-0000-0000-0000000000a2';
  assert coalesce(r.custo_total_obra, 0) = 0 and coalesce(r.total_custos_j1, 0) = 0, 'obra vazia: custo 0';

  -- clients_view: custos J1 NÃO abatem a caixinha, mas compõem o custo total
  select * into r from public.clients_view where id = '55000000-0000-0000-0000-0000000000a1';
  assert r.saldo = 28195.20, format('clients_view.saldo (caixinha): %s', r.saldo);
  assert r.custos_j1 = 5000, format('clients_view.custos_j1: %s', r.custos_j1);
  assert r.custo_total_obra = 21804.80, format('clients_view.custo_total_obra: %s', r.custo_total_obra);
  assert r.obra_name = 'Camboinhas' and r.cash_number = '001' and r.start_date = '2025-11-17'
     and r.business_unit_id = '52000000-0000-0000-0000-0000000000a2' and r.status = 'ativo',
         'clients_view: colunas da obra';

  -- lançamento avulso de SAÍDA com o centro da obra também é custo J1 (entrada não);
  -- nenhum deles mexe na caixinha
  insert into public.cash_transactions (description, type, amount, cost_center_id)
    values ('Diária pedreiro (avulso)', 'saida', 700, v_cc1), ('Sobra de material vendida', 'entrada', 50, v_cc1);
  select * into r from public.obra_costs_view where client_id = '55000000-0000-0000-0000-0000000000a1';
  assert r.total_custos_j1 = 5700 and r.custos_j1_pagos = 3700 and r.custo_total_obra = 22504.80
     and r.total_caixinha_saidas = 16804.80,
         format('obra_costs_view com avulso: %s', row_to_json(r));
  select * into r from public.clients_view where id = '55000000-0000-0000-0000-0000000000a1';
  assert r.saldo = 28195.20 and r.custos_j1 = 5700 and r.custo_total_obra = 22504.80,
         format('clients_view com avulso: %s', row_to_json(r));
  -- remove para não alterar os totais conferidos adiante
  delete from public.cash_transactions where cost_center_id = v_cc1;
end $$;

-- ---------------------------------------------------------------------
-- 4) RPCs filtradas por unidade (dados em 2025, valores calculados à mão)
--    ENG = J1 Engenharia (…a1)   ARQ = J1 Arquitetura (…a2)
-- ---------------------------------------------------------------------
do $$
declare
  eng constant uuid := '52000000-0000-0000-0000-0000000000a1';
  arq constant uuid := '52000000-0000-0000-0000-0000000000a2';
begin
  insert into public.accounts_receivable
    (description, category_id, amount, competence_date, due_date, received_date, received_amount, business_unit_id) values
    ('RE1', (select id from public.categories where name = 'Serviços'), 10000, '2025-01-10', '2025-01-15', '2025-01-15', null, eng),
    ('RA1', (select id from public.categories where name = 'Serviços'),  6000, '2025-01-20', '2025-02-05', '2025-02-05', null, arq),
    ('RN1', (select id from public.categories where name = 'Vendas'),    1000, '2025-02-01', '2025-02-01', '2025-02-01', null, null),
    ('RA2', (select id from public.categories where name = 'Serviços'),  2000, '2025-02-10', '2025-02-20', null, null, arq);
  insert into public.accounts_payable
    (description, category_id, amount, competence_date, due_date, paid_date, paid_amount, business_unit_id) values
    ('PE1', (select id from public.categories where name = 'Salários'),    3000, '2025-01-05', '2025-01-05', '2025-01-05', 2900, eng),
    ('PA1', (select id from public.categories where name = 'Materiais'),   4000, '2025-01-25', '2025-02-10', '2025-02-10', null, arq),
    ('PA2', (select id from public.categories where name = 'Mão de obra'), 1500, '2025-02-15', '2025-02-28', null, null, arq),
    ('PN1', (select id from public.categories where name = 'Aluguel'),      500, '2025-02-01', '2025-02-01', '2025-02-01', null, null);
  insert into public.cash_transactions (transaction_date, description, category_id, type, amount, business_unit_id) values
    ('2025-02-03', 'CE1', (select id from public.categories where name = 'Vendas'),    'entrada', 300, eng),
    ('2025-01-30', 'CA1', (select id from public.categories where name = 'Materiais'), 'saida',   200, arq);
end $$;

do $$
declare
  eng constant uuid := '52000000-0000-0000-0000-0000000000a1';
  arq constant uuid := '52000000-0000-0000-0000-0000000000a2';
  v_got text; v_exp text;
begin
  -- ---------------- rpc_cash_flow ----------------
  v_exp := '2025-01-01|10000.00|3100.00|6900.00|6900.00;2025-02-01|7300.00|4500.00|2800.00|9700.00';
  select string_agg(format('%s|%s|%s|%s|%s', month, entradas, saidas, saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow('2025-01-01', '2025-02-28');
  assert v_got = v_exp, format('cash_flow sem unidade: %s', v_got);
  select string_agg(format('%s|%s|%s|%s|%s', month, entradas, saidas, saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow('2025-01-01', '2025-02-28', null, null);
  assert v_got = v_exp, format('cash_flow Todas (null): %s', v_got);
  select string_agg(format('%s|%s|%s|%s|%s', month, entradas, saidas, saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow('2025-01-01', '2025-02-28', null, eng);
  v_exp := '2025-01-01|10000.00|2900.00|7100.00|7100.00;2025-02-01|300.00|0.00|300.00|7400.00';
  assert v_got = v_exp, format('cash_flow Engenharia: %s', v_got);
  select string_agg(format('%s|%s|%s|%s|%s', month, entradas, saidas, saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow('2025-01-01', '2025-02-28', p_business_unit_id => arq);
  v_exp := '2025-01-01|0.00|200.00|-200.00|-200.00;2025-02-01|6000.00|4000.00|2000.00|1800.00';
  assert v_got = v_exp, format('cash_flow Arquitetura: %s', v_got);
  -- "Sem unidade" (uuid zero): só registros sem business_unit_id (RN1, PN1)
  select string_agg(format('%s|%s|%s|%s|%s', month, entradas, saidas, saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow('2025-01-01', '2025-02-28', null, '00000000-0000-0000-0000-000000000000');
  v_exp := '2025-01-01|0.00|0.00|0.00|0.00;2025-02-01|1000.00|500.00|500.00|500.00';
  assert v_got = v_exp, format('cash_flow Sem unidade: %s', v_got);
  -- Todas = Engenharia + Arquitetura + Sem unidade
  assert (select sum(entradas - saidas) from public.rpc_cash_flow('2025-01-01', '2025-02-28')) =
         (select sum(entradas - saidas) from public.rpc_cash_flow('2025-01-01', '2025-02-28', null, eng))
       + (select sum(entradas - saidas) from public.rpc_cash_flow('2025-01-01', '2025-02-28', null, arq))
       + (select sum(entradas - saidas) from public.rpc_cash_flow('2025-01-01', '2025-02-28', null,
                                                                   '00000000-0000-0000-0000-000000000000')),
         'Todas = soma das unidades + sem unidade (fluxo)';
  assert (select sum(resultado_liquido) from public.rpc_dre_summary('2025-01-01', '2025-02-28')) =
         (select sum(resultado_liquido) from public.rpc_dre_summary('2025-01-01', '2025-02-28', null, eng))
       + (select sum(resultado_liquido) from public.rpc_dre_summary('2025-01-01', '2025-02-28', null, arq))
       + (select sum(resultado_liquido) from public.rpc_dre_summary('2025-01-01', '2025-02-28', null,
                                                                     '00000000-0000-0000-0000-000000000000')),
         'Todas = soma das unidades + sem unidade (DRE)';

  -- ---------------- rpc_cash_flow_projection ----------------
  select string_agg(format('%s|%s|%s|%s|%s|%s|%s', month, entradas, saidas, entradas_previstas, saidas_previstas,
                           saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow_projection('2025-01-01', '2025-02-28');
  v_exp := '2025-01-01|10000.00|3100.00|0.00|0.00|6900.00|6900.00;2025-02-01|7300.00|4500.00|2000.00|1500.00|3300.00|10200.00';
  assert v_got = v_exp, format('projection Todas: %s', v_got);
  select string_agg(format('%s|%s|%s|%s|%s|%s|%s', month, entradas, saidas, entradas_previstas, saidas_previstas,
                           saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow_projection('2025-01-01', '2025-02-28', null, eng);
  v_exp := '2025-01-01|10000.00|2900.00|0.00|0.00|7100.00|7100.00;2025-02-01|300.00|0.00|0.00|0.00|300.00|7400.00';
  assert v_got = v_exp, format('projection Engenharia: %s', v_got);
  select string_agg(format('%s|%s|%s|%s|%s|%s|%s', month, entradas, saidas, entradas_previstas, saidas_previstas,
                           saldo, saldo_acumulado), ';' order by month)
    into v_got from public.rpc_cash_flow_projection('2025-01-01', '2025-02-28', null, arq);
  v_exp := '2025-01-01|0.00|200.00|0.00|0.00|-200.00|-200.00;2025-02-01|6000.00|4000.00|2000.00|1500.00|2500.00|2300.00';
  assert v_got = v_exp, format('projection Arquitetura: %s', v_got);

  -- ---------------- rpc_dre ----------------
  select string_agg(format('%s|%s|%s|%s', month, dre_group, category_name, total), ';'
                    order by month, dre_group::text, category_name)
    into v_got from public.rpc_dre('2025-01-01', '2025-02-28');
  v_exp := '2025-01-01|custos|Materiais|4200.00;2025-01-01|despesas_operacionais|Salários|3000.00;'
        || '2025-01-01|receita_bruta|Serviços|16000.00;'
        || '2025-02-01|custos|Mão de obra|1500.00;2025-02-01|despesas_operacionais|Aluguel|500.00;'
        || '2025-02-01|receita_bruta|Serviços|2000.00;2025-02-01|receita_bruta|Vendas|1300.00';
  assert v_got = v_exp, format('dre Todas: %s', v_got);
  select string_agg(format('%s|%s|%s|%s', month, dre_group, category_name, total), ';'
                    order by month, dre_group::text, category_name)
    into v_got from public.rpc_dre('2025-01-01', '2025-02-28', null, eng);
  v_exp := '2025-01-01|despesas_operacionais|Salários|3000.00;2025-01-01|receita_bruta|Serviços|10000.00;'
        || '2025-02-01|receita_bruta|Vendas|300.00';
  assert v_got = v_exp, format('dre Engenharia: %s', v_got);
  select string_agg(format('%s|%s|%s|%s', month, dre_group, category_name, total), ';'
                    order by month, dre_group::text, category_name)
    into v_got from public.rpc_dre('2025-01-01', '2025-02-28', null, arq);
  v_exp := '2025-01-01|custos|Materiais|4200.00;2025-01-01|receita_bruta|Serviços|6000.00;'
        || '2025-02-01|custos|Mão de obra|1500.00;2025-02-01|receita_bruta|Serviços|2000.00';
  assert v_got = v_exp, format('dre Arquitetura: %s', v_got);

  -- ---------------- rpc_dre_summary ----------------
  select string_agg(format('%s|%s|%s|%s|%s|%s', month, receita_bruta, custos, lucro_bruto, despesas_operacionais,
                           resultado_liquido), ';' order by month)
    into v_got from public.rpc_dre_summary('2025-01-01', '2025-02-28');
  v_exp := '2025-01-01|16000.00|4200.00|11800.00|3000.00|8800.00;2025-02-01|3300.00|1500.00|1800.00|500.00|1300.00';
  assert v_got = v_exp, format('dre_summary Todas: %s', v_got);
  select string_agg(format('%s|%s|%s|%s|%s|%s', month, receita_bruta, custos, lucro_bruto, despesas_operacionais,
                           resultado_liquido), ';' order by month)
    into v_got from public.rpc_dre_summary('2025-01-01', '2025-02-28', null, eng);
  v_exp := '2025-01-01|10000.00|0.00|10000.00|3000.00|7000.00;2025-02-01|300.00|0.00|300.00|0.00|300.00';
  assert v_got = v_exp, format('dre_summary Engenharia: %s', v_got);
  select string_agg(format('%s|%s|%s|%s|%s|%s', month, receita_bruta, custos, lucro_bruto, despesas_operacionais,
                           resultado_liquido), ';' order by month)
    into v_got from public.rpc_dre_summary('2025-01-01', '2025-02-28', null, arq);
  v_exp := '2025-01-01|6000.00|4200.00|1800.00|0.00|1800.00;2025-02-01|2000.00|1500.00|500.00|0.00|500.00';
  assert v_got = v_exp, format('dre_summary Arquitetura: %s', v_got);

  -- ---------------- rpc_dre_vs_cash ----------------
  select string_agg(format('%s|%s|%s|%s', month, resultado_dre, saldo_caixa, diferenca), ';' order by month)
    into v_got from public.rpc_dre_vs_cash('2025-01-01', '2025-02-28');
  v_exp := '2025-01-01|8800.00|6900.00|1900.00;2025-02-01|1300.00|2800.00|-1500.00';
  assert v_got = v_exp, format('dre_vs_cash Todas: %s', v_got);
  select string_agg(format('%s|%s|%s|%s', month, resultado_dre, saldo_caixa, diferenca), ';' order by month)
    into v_got from public.rpc_dre_vs_cash('2025-01-01', '2025-02-28', null, eng);
  v_exp := '2025-01-01|7000.00|7100.00|-100.00;2025-02-01|300.00|300.00|0.00';
  assert v_got = v_exp, format('dre_vs_cash Engenharia: %s', v_got);
  select string_agg(format('%s|%s|%s|%s', month, resultado_dre, saldo_caixa, diferenca), ';' order by month)
    into v_got from public.rpc_dre_vs_cash('2025-01-01', '2025-02-28', null, arq);
  v_exp := '2025-01-01|1800.00|-200.00|2000.00;2025-02-01|500.00|2000.00|-1500.00';
  assert v_got = v_exp, format('dre_vs_cash Arquitetura: %s', v_got);

  -- unidade de outra empresa: não vaza nada de B nem de A
  assert (select sum(abs(entradas) + abs(saidas)) from public.rpc_cash_flow('2025-01-01', '2025-02-28', null,
          '52000000-0000-0000-0000-0000000000b1')) = 0, 'cash_flow com unidade de B: zero';
end $$;

-- ---------------------------------------------------------------------
-- 5) Dashboard: alertas do dia (today_br()) por unidade
-- ---------------------------------------------------------------------
do $$
declare
  eng constant uuid := '52000000-0000-0000-0000-0000000000a1';
  arq constant uuid := '52000000-0000-0000-0000-0000000000a2';
  hoje date := public.today_br();
begin
  insert into public.accounts_payable (description, amount, due_date, paid_date, business_unit_id) values
    ('D1 hoje ENG',   100, hoje,     null, eng),
    ('D2 hoje ARQ',   200, hoje,     null, arq),
    ('D3 hoje pago',   50, hoje,     hoje, eng),
    ('D4 atraso ARQ', 300, hoje - 3, null, arq),
    ('D5 amanhã ENG', 400, hoje + 1, null, eng),
    ('D6 +7 ARQ',     500, hoje + 7, null, arq),
    ('D7 +8 ENG',     600, hoje + 8, null, eng);
  insert into public.accounts_receivable (description, amount, due_date, business_unit_id) values
    ('DR1 hoje ENG',   1000, hoje,     eng),
    ('DR2 hoje ARQ',    700, hoje,     arq),
    ('DR3 atraso ENG',   50, hoje - 2, eng);
end $$;

do $$
declare
  eng constant uuid := '52000000-0000-0000-0000-0000000000a1';
  arq constant uuid := '52000000-0000-0000-0000-0000000000a2';
  d json; u uuid; v_exp_mes numeric;
begin
  -- Todas (sem parâmetro e com null explícito)
  foreach d in array array[public.rpc_company_dashboard(), public.rpc_company_dashboard(null, null)] loop
    assert (d->>'vence_hoje_pagar')::numeric = 300 and (d->>'qtd_vence_hoje_pagar')::int = 2, format('Todas vence_hoje_pagar: %s', d);
    assert (d->>'vence_hoje_receber')::numeric = 1700 and (d->>'qtd_vence_hoje_receber')::int = 2, format('Todas vence_hoje_receber: %s', d);
    assert (d->>'pendentes_7d_pagar')::numeric = 900 and (d->>'qtd_pendentes_7d_pagar')::int = 2, format('Todas pendentes_7d: %s', d);
    -- vencidos: D4 (300) + PA2 de 2025 (1500); receber: DR3 (50) + RA2 de 2025 (2000)
    assert (d->>'vencidos_pagar')::numeric = 1800 and (d->>'qtd_vencidos_pagar')::int = 2, format('Todas vencidos_pagar: %s', d);
    assert (d->>'vencidos_receber')::numeric = 2050 and (d->>'qtd_vencidos_receber')::int = 2, format('Todas vencidos_receber: %s', d);
    -- recebidos 17000 − pagos (2900+4000+500+50+3000 mão de obra da obra) + avulsos (300−200)
    assert (d->>'saldo_caixa_total')::numeric = 6650, format('Todas saldo_caixa_total: %s', d);
  end loop;

  d := public.rpc_company_dashboard(null, eng);
  assert (d->>'vence_hoje_pagar')::numeric = 100 and (d->>'qtd_vence_hoje_pagar')::int = 1, format('ENG vence_hoje_pagar: %s', d);
  assert (d->>'vence_hoje_receber')::numeric = 1000 and (d->>'qtd_vence_hoje_receber')::int = 1, format('ENG vence_hoje_receber: %s', d);
  assert (d->>'pendentes_7d_pagar')::numeric = 400 and (d->>'qtd_pendentes_7d_pagar')::int = 1, format('ENG pendentes_7d: %s', d);
  assert (d->>'vencidos_pagar')::numeric = 0 and (d->>'qtd_vencidos_pagar')::int = 0, format('ENG vencidos_pagar: %s', d);
  assert (d->>'vencidos_receber')::numeric = 50 and (d->>'qtd_vencidos_receber')::int = 1, format('ENG vencidos_receber: %s', d);
  assert (d->>'saldo_caixa_total')::numeric = 7350, format('ENG saldo_caixa_total: %s', d);

  d := public.rpc_company_dashboard(p_business_unit_id => arq);
  assert (d->>'vence_hoje_pagar')::numeric = 200 and (d->>'qtd_vence_hoje_pagar')::int = 1, format('ARQ vence_hoje_pagar: %s', d);
  assert (d->>'vence_hoje_receber')::numeric = 700 and (d->>'qtd_vence_hoje_receber')::int = 1, format('ARQ vence_hoje_receber: %s', d);
  assert (d->>'pendentes_7d_pagar')::numeric = 500 and (d->>'qtd_pendentes_7d_pagar')::int = 1, format('ARQ pendentes_7d: %s', d);
  assert (d->>'vencidos_pagar')::numeric = 1800 and (d->>'qtd_vencidos_pagar')::int = 2, format('ARQ vencidos_pagar: %s', d);
  assert (d->>'vencidos_receber')::numeric = 2000 and (d->>'qtd_vencidos_receber')::int = 1, format('ARQ vencidos_receber: %s', d);
  assert (d->>'saldo_caixa_total')::numeric = 1800, format('ARQ saldo_caixa_total: %s', d);

  -- a_pagar_mes respeita a unidade (o mês corrente depende da data de hoje)
  foreach u in array array[eng, arq] loop
    select coalesce(sum(amount), 0) into v_exp_mes from public.accounts_payable
     where business_unit_id = u and paid_date is null
       and date_trunc('month', due_date) = date_trunc('month', public.today_br());
    assert (public.rpc_company_dashboard(null, u)->>'a_pagar_mes')::numeric = v_exp_mes,
           format('a_pagar_mes unidade %s: esperado %s', u, v_exp_mes);
  end loop;
end $$;

-- admin escolhe empresa e unidade
set local request.jwt.claims = '{"sub":"51000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
do $$ begin
  assert (public.rpc_company_dashboard('50000000-0000-0000-0000-00000000000a', '52000000-0000-0000-0000-0000000000a1')
          ->>'vence_hoje_receber')::numeric = 1000, 'admin: dashboard de A / Engenharia';
  assert (select sum(entradas) from public.rpc_cash_flow('2025-01-01', '2025-02-28',
          '50000000-0000-0000-0000-00000000000a', '52000000-0000-0000-0000-0000000000a2')) = 6000,
         'admin: cash_flow de A / Arquitetura';
end $$;

-- ---------------------------------------------------------------------
-- 6) Bancos: saldos por conta e conciliação (empresa C)
--    BK1 = Itaú C (saldo inicial 1000 em 2025-01-01), BK2 = Inter C (500)
-- ---------------------------------------------------------------------
reset role;
insert into public.accounts_payable (id, company_id, description, supplier, amount, due_date, paid_date, paid_amount, bank_account_id) values
  -- antes da data do saldo inicial: ignorado no saldo
  ('56000000-0000-0000-0000-0000000000c0', '50000000-0000-0000-0000-00000000000c', 'PB0 antigo',     'Antigo',     999, '2024-12-20', '2024-12-20', null, '54000000-0000-0000-0000-0000000000c1'),
  ('56000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-00000000000c', 'PB1 boleto',     'SILFERRO',   300, '2025-01-10', '2025-01-10', null, '54000000-0000-0000-0000-0000000000c1'),
  ('56000000-0000-0000-0000-0000000000c2', '50000000-0000-0000-0000-00000000000c', 'PB2 pendente',   'X',         5000, '2025-01-15', null,         null, '54000000-0000-0000-0000-0000000000c1'),
  ('56000000-0000-0000-0000-0000000000c3', '50000000-0000-0000-0000-00000000000c', 'PB3 inter',      'Y',          100, '2025-01-11', '2025-01-11', null, '54000000-0000-0000-0000-0000000000c2'),
  -- saldo usa paid_amount (100), não amount (120)
  ('56000000-0000-0000-0000-0000000000c4', '50000000-0000-0000-0000-00000000000c', 'PB4 desconto',   'Z',          120, '2025-01-05', '2025-01-05', 100,  '54000000-0000-0000-0000-0000000000c1'),
  -- 300 pago 20 dias depois da linha L1: fora da janela de ±5 dias
  ('56000000-0000-0000-0000-0000000000c5', '50000000-0000-0000-0000-00000000000c', 'PB5 tarde',      'W',          300, '2025-01-30', '2025-01-30', null, '54000000-0000-0000-0000-0000000000c1'),
  -- 300 pago 3 dias depois, sem conta: candidato com score menor que PB1
  ('56000000-0000-0000-0000-0000000000c6', '50000000-0000-0000-0000-00000000000c', 'PB6 sem conta',  'V',          300, '2025-01-13', '2025-01-13', null, null),
  -- tarifa sem conta: ao conciliar com a linha L4, recebe a conta da linha
  ('56000000-0000-0000-0000-0000000000c7', '50000000-0000-0000-0000-00000000000c', 'PB7 tarifa',     'Banco',     45.90, '2025-01-25', '2025-01-25', null, null);
insert into public.accounts_receivable (id, company_id, description, customer, amount, due_date, received_date, received_amount, bank_account_id) values
  ('57000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-00000000000c', 'RB1 medição', 'Cliente C', 800, '2025-01-12', '2025-01-12', null, '54000000-0000-0000-0000-0000000000c1'),
  ('57000000-0000-0000-0000-0000000000c2', '50000000-0000-0000-0000-00000000000c', 'RB2 aberto',  'Cliente C', 777, '2025-01-12', null,         null, '54000000-0000-0000-0000-0000000000c1');
insert into public.cash_transactions (id, company_id, transaction_date, description, type, amount, bank_account_id) values
  ('58000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-00000000000c', '2025-01-15', 'CT entrada', 'entrada', 150, '54000000-0000-0000-0000-0000000000c1'),
  ('58000000-0000-0000-0000-0000000000c2', '50000000-0000-0000-0000-00000000000c', '2025-01-16', 'CT saída',   'saida',    50, '54000000-0000-0000-0000-0000000000c1');
insert into public.bank_transfers (id, company_id, from_account_id, to_account_id, transfer_date, amount, description) values
  ('59000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-00000000000c',
   '54000000-0000-0000-0000-0000000000c1', '54000000-0000-0000-0000-0000000000c2', '2025-01-20', 200, 'Itaú -> Inter'),
  ('59000000-0000-0000-0000-0000000000c2', '50000000-0000-0000-0000-00000000000c',
   '54000000-0000-0000-0000-0000000000c2', '54000000-0000-0000-0000-0000000000c1', '2025-01-22', 70, 'Inter -> Itaú');
insert into public.bank_statement_lines (id, company_id, bank_account_id, line_date, description, amount, fitid) values
  ('5b000000-0000-0000-0000-0000000000c1', '50000000-0000-0000-0000-00000000000c', '54000000-0000-0000-0000-0000000000c1', '2025-01-10', 'PAG BOLETO SILFERRO', -300,  'F1'),
  ('5b000000-0000-0000-0000-0000000000c2', '50000000-0000-0000-0000-00000000000c', '54000000-0000-0000-0000-0000000000c1', '2025-01-12', 'PIX RECEBIDO CLIENTE C', 800, 'F2'),
  ('5b000000-0000-0000-0000-0000000000c3', '50000000-0000-0000-0000-00000000000c', '54000000-0000-0000-0000-0000000000c1', '2025-01-20', 'TED ENVIADA INTER', -200,   'F3'),
  ('5b000000-0000-0000-0000-0000000000c4', '50000000-0000-0000-0000-00000000000c', '54000000-0000-0000-0000-0000000000c1', '2025-01-25', 'TARIFA PACOTE', -45.90,     'F4'),
  ('5b000000-0000-0000-0000-0000000000c5', '50000000-0000-0000-0000-00000000000c', '54000000-0000-0000-0000-0000000000c1', '2025-01-11', 'PAG FORNECEDOR', -300,      'F5');

set local role authenticated;
set local request.jwt.claims = '{"sub":"51000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
do $$
declare
  bk1 constant uuid := '54000000-0000-0000-0000-0000000000c1';
  bk2 constant uuid := '54000000-0000-0000-0000-0000000000c2';
  r record;
begin
  -- saldo_sistema BK1 = 1000 + 800 (RB1) + 150 (CT) − 300 (PB1) − 100 (PB4 paid_amount) − 300 (PB5)
  --                     − 50 (CT) − 200 (transf. enviada) + 70 (transf. recebida) = 1070
  -- saldo_extrato BK1 = 1000 + (−300 + 800 − 200 − 45.90 − 300) = 954.10
  select * into r from public.bank_account_balances_view where bank_account_id = bk1;
  assert r.company_id = '50000000-0000-0000-0000-00000000000c' and r.name = 'Itaú C' and r.bank_name = 'Itaú'
     and r.business_unit_id = '52000000-0000-0000-0000-0000000000c1', 'balances: identificação da conta';
  assert r.saldo_sistema = 1070, format('BK1 saldo_sistema: %s', r.saldo_sistema);
  assert r.saldo_extrato = 954.10, format('BK1 saldo_extrato: %s', r.saldo_extrato);
  assert abs(r.diferenca) = 115.90, format('BK1 diferenca: %s', r.diferenca);
  assert r.diferenca = r.saldo_sistema - r.saldo_extrato or r.diferenca = r.saldo_extrato - r.saldo_sistema,
         'BK1 diferenca coerente';
  assert r.linhas_pendentes = 5, format('BK1 linhas_pendentes: %s', r.linhas_pendentes);
  assert r.ultima_importacao is not null, 'BK1 ultima_importacao';
  -- BK2 = 500 + 200 − 70 − 100 (PB3) = 530; sem extrato
  select * into r from public.bank_account_balances_view where bank_account_id = bk2;
  assert r.saldo_sistema = 530, format('BK2 saldo_sistema: %s', r.saldo_sistema);
  assert r.saldo_extrato = 500, format('BK2 saldo_extrato: %s', r.saldo_extrato);
  assert r.diferenca = 30 or r.diferenca = -30, format('BK2 diferenca: %s', r.diferenca);
  assert r.linhas_pendentes = 0, format('BK2 linhas_pendentes: %s', r.linhas_pendentes);
end $$;

-- sugestões de conciliação
do $$
declare
  bk1 constant uuid := '54000000-0000-0000-0000-0000000000c1';
  l1 constant uuid := '5b000000-0000-0000-0000-0000000000c1';
  l2 constant uuid := '5b000000-0000-0000-0000-0000000000c2';
  l3 constant uuid := '5b000000-0000-0000-0000-0000000000c3';
  l4 constant uuid := '5b000000-0000-0000-0000-0000000000c4';
  l5 constant uuid := '5b000000-0000-0000-0000-0000000000c5';
  pb1 constant uuid := '56000000-0000-0000-0000-0000000000c1';
  r record; n int;
begin
  create temp table sug on commit drop as select * from public.rpc_reconciliation_suggestions(bk1);

  -- L1 (−300 em 10/01): melhor candidato é PB1 (mesma data, mesma conta, mesmo valor)
  select * into r from sug where line_id = l1 order by score desc limit 1;
  assert r.kind = 'payable' and r.record_id = pb1, format('L1: melhor sugestão %s/%s', r.kind, r.record_id);
  assert r.record_date = '2025-01-10' and abs(r.amount) = 300, format('L1: dados da sugestão %s', row_to_json(r));
  assert (select count(*) from sug where line_id = l1 and score = r.score) = 1, 'L1: empate no score máximo';
  assert not exists (select 1 from sug where record_id in ('56000000-0000-0000-0000-0000000000c5',  -- fora da janela
                                                          '56000000-0000-0000-0000-0000000000c0',  -- antigo
                                                          '56000000-0000-0000-0000-0000000000c2',  -- não pago
                                                          '56000000-0000-0000-0000-0000000000b1',  -- outra empresa
                                                          '57000000-0000-0000-0000-0000000000c2')), -- não recebido
         'sugestões com candidatos inválidos';
  assert not exists (select 1 from sug where line_id = l1 and kind in ('receivable')), 'débito não casa com recebimento';
  -- L2 (+800): recebimento RB1
  select * into r from sug where line_id = l2 order by score desc limit 1;
  assert r.kind = 'receivable' and r.record_id = '57000000-0000-0000-0000-0000000000c1', format('L2: %s/%s', r.kind, r.record_id);
  assert not exists (select 1 from sug where line_id = l2 and kind = 'payable'), 'crédito não casa com pagamento';
  -- L3 (−200): transferência enviada
  select * into r from sug where line_id = l3 order by score desc limit 1;
  assert r.kind = 'transfer' and r.record_id = '59000000-0000-0000-0000-0000000000c1', format('L3: %s/%s', r.kind, r.record_id);
  -- L4 (−45,90): tarifa sem conta
  assert exists (select 1 from sug where line_id = l4 and kind = 'payable' and record_id = '56000000-0000-0000-0000-0000000000c7'),
         'L4: tarifa PB7 deveria ser sugerida';
  -- L5 (−300 em 11/01) também casa com PB1 antes da conciliação
  assert exists (select 1 from sug where line_id = l5 and record_id = pb1), 'L5 deveria sugerir PB1 antes da conciliação';
  drop table sug;

  -- ---------------- conciliar ----------------
  update public.bank_statement_lines set status = 'conciliado', matched_kind = 'payable', matched_id = pb1 where id = l1;
  select * into r from public.bank_statement_lines where id = l1;
  assert r.status = 'conciliado' and r.matched_kind = 'payable' and r.matched_id = pb1, 'L1 conciliada';

  -- registro já conciliado não aparece de novo; linha conciliada também não
  select count(*) into n from public.rpc_reconciliation_suggestions(bk1) where record_id = pb1 or line_id = l1;
  assert n = 0, 'PB1/L1 não deveriam ser sugeridos após conciliação';
  assert exists (select 1 from public.rpc_reconciliation_suggestions(bk1) where line_id = l5),
         'L5 continua com outros candidatos (PB6)';
  assert (select linhas_pendentes from public.bank_account_balances_view where bank_account_id = bk1) = 4,
         'linhas_pendentes após conciliar';

  -- conciliar transferência e lançamento avulso
  update public.bank_statement_lines set status = 'conciliado', matched_kind = 'transfer',
         matched_id = '59000000-0000-0000-0000-0000000000c1' where id = l3;
  assert (select status from public.bank_statement_lines where id = l3) = 'conciliado', 'L3 conciliada com transferência';
  insert into public.bank_statement_lines (bank_account_id, line_date, description, amount)
    values (bk1, '2025-01-16', 'SAQUE', -50) returning id into r;
end $$;

do $$
declare
  bk1 constant uuid := '54000000-0000-0000-0000-0000000000c1';
  l1 constant uuid := '5b000000-0000-0000-0000-0000000000c1';
  l2 constant uuid := '5b000000-0000-0000-0000-0000000000c2';
  l4 constant uuid := '5b000000-0000-0000-0000-0000000000c4';
  l5 constant uuid := '5b000000-0000-0000-0000-0000000000c5';
  pb1 constant uuid := '56000000-0000-0000-0000-0000000000c1';
  v_saque uuid; s text; ok boolean; r record;
begin
  select id into v_saque from public.bank_statement_lines where description = 'SAQUE';
  assert (select company_id from public.bank_statement_lines where id = v_saque) = '50000000-0000-0000-0000-00000000000c',
         'linha inserida pelo usuário: company_id default';
  assert exists (select 1 from public.rpc_reconciliation_suggestions(bk1)
                  where line_id = v_saque and kind = 'cash_transaction' and record_id = '58000000-0000-0000-0000-0000000000c2'),
         'SAQUE deveria sugerir o lançamento avulso de saída';
  update public.bank_statement_lines set status = 'conciliado', matched_kind = 'cash_transaction',
         matched_id = '58000000-0000-0000-0000-0000000000c2' where id = v_saque;

  -- conciliação com registro sem conta preenche a conta da linha
  update public.bank_statement_lines set status = 'conciliado', matched_kind = 'payable',
         matched_id = '56000000-0000-0000-0000-0000000000c7' where id = l4;
  assert (select bank_account_id from public.accounts_payable where id = '56000000-0000-0000-0000-0000000000c7') = bk1,
         'conciliar deveria preencher a conta bancária do pagamento';
  assert (select saldo_sistema from public.bank_account_balances_view where bank_account_id = bk1) = 1024.10,
         format('saldo_sistema após conciliar tarifa: %s',
                (select saldo_sistema from public.bank_account_balances_view where bank_account_id = bk1));

  -- validações da conciliação
  foreach s in array array[
    -- conciliado sem registro casado
    format($q$update public.bank_statement_lines set status = 'conciliado' where id = %L$q$, l2),
    -- registro inexistente
    format($q$update public.bank_statement_lines set status = 'conciliado', matched_kind = 'receivable', matched_id = gen_random_uuid() where id = %L$q$, l2),
    -- tipo não confere com o registro (id de payable como receivable)
    format($q$update public.bank_statement_lines set status = 'conciliado', matched_kind = 'receivable', matched_id = %L where id = %L$q$, pb1, l2),
    -- registro de outra conta bancária (PB3 é do Inter)
    format($q$update public.bank_statement_lines set status = 'conciliado', matched_kind = 'payable', matched_id = '56000000-0000-0000-0000-0000000000c3' where id = %L$q$, l5),
    -- registro de outra empresa
    format($q$update public.bank_statement_lines set status = 'conciliado', matched_kind = 'payable', matched_id = '56000000-0000-0000-0000-0000000000b1' where id = %L$q$, l5),
    -- transferência que não envolve a conta da linha
    format($q$update public.bank_statement_lines set status = 'conciliado', matched_kind = 'transfer', matched_id = '59000000-0000-0000-0000-0000000000a1' where id = %L$q$, l5),
    -- matched_kind inválido
    format($q$update public.bank_statement_lines set status = 'conciliado', matched_kind = 'outro', matched_id = %L where id = %L$q$, pb1, l5),
    -- fitid duplicado na mesma conta
    format($q$insert into public.bank_statement_lines (bank_account_id, line_date, description, amount, fitid) values (%L, '2025-01-30', 'dup', 1, 'F1')$q$, bk1)
  ] loop
    ok := false;
    begin execute s; exception when others then ok := true; end;
    assert ok, 'deveria falhar (conciliação): ' || s;
  end loop;
  assert (select status from public.bank_statement_lines where id = l2) = 'pendente', 'L2 continua pendente';
  -- mesmo fitid em outra conta e fitid nulo repetido: permitidos
  insert into public.bank_statement_lines (bank_account_id, line_date, description, amount, fitid)
    values ('54000000-0000-0000-0000-0000000000c2', '2025-01-30', 'outro banco', 1, 'F1');
  insert into public.bank_statement_lines (bank_account_id, line_date, description, amount) values
    (bk1, '2025-01-30', 'sem fitid 1', 1), (bk1, '2025-01-30', 'sem fitid 2', 1);

  -- ---------------- desconciliar ----------------
  update public.bank_statement_lines set status = 'pendente' where id = l1;
  select * into r from public.bank_statement_lines where id = l1;
  assert r.status = 'pendente' and r.matched_kind is null and r.matched_id is null and r.reconciled_at is null,
         format('desconciliar deveria limpar: %s', row_to_json(r));
  assert exists (select 1 from public.rpc_reconciliation_suggestions(bk1) where line_id = l1 and record_id = pb1),
         'após desconciliar, PB1 volta a ser sugerido';

  -- ignorar: sai das sugestões e das pendências
  update public.bank_statement_lines set status = 'ignorado' where id = l5;
  assert not exists (select 1 from public.rpc_reconciliation_suggestions(bk1) where line_id = l5), 'ignorada não é sugerida';
  assert (select matched_id from public.bank_statement_lines where id = l5) is null, 'ignorada sem registro casado';
end $$;

reset role;

-- ---------------------------------------------------------------------
-- 7) anon sem acesso a nada novo
-- ---------------------------------------------------------------------
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
do $$
declare t text; ok boolean;
begin
  foreach t in array array['business_units', 'cost_centers', 'parties', 'bank_accounts', 'bank_transfers',
                           'bank_statement_lines', 'obra_costs_view', 'bank_account_balances_view'] loop
    ok := false;
    begin execute format('select 1 from public.%I limit 1', t); exception when insufficient_privilege then ok := true; end;
    assert ok, 'anon não pode ler ' || t;
  end loop;
  ok := false;
  begin perform * from public.rpc_reconciliation_suggestions('54000000-0000-0000-0000-0000000000c1');
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon não pode executar rpc_reconciliation_suggestions';
  ok := false;
  begin perform public.rpc_company_dashboard(null, null); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon não pode executar rpc_company_dashboard';
  ok := false;
  begin perform * from public.rpc_cash_flow('2025-01-01', '2025-01-31', null, null);
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon não pode executar rpc_cash_flow';
end $$;
reset role;

rollback;
\echo '05_v2_test: OK'
