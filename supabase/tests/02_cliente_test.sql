-- =====================================================================
-- Testes do módulo Cliente (0003_cliente.sql) — Backend agente B
-- Roda dentro de uma transação e faz rollback no final (independente).
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- Setup (como postgres): 2 empresas, 1 usuário em cada, 1 admin
-- ---------------------------------------------------------------------
insert into public.companies (id, name) values
  ('c2000000-0000-0000-0000-00000000000a', 'Empresa A (teste cliente)'),
  ('c2000000-0000-0000-0000-00000000000b', 'Empresa B (teste cliente)');

insert into auth.users (id, email, raw_app_meta_data) values
  ('a2000000-0000-0000-0000-00000000000a', 'ua.cli@teste.local',
   '{"company_id":"c2000000-0000-0000-0000-00000000000a","role":"company_user"}'),
  ('a2000000-0000-0000-0000-00000000000b', 'ub.cli@teste.local',
   '{"company_id":"c2000000-0000-0000-0000-00000000000b","role":"company_admin"}'),
  ('a2000000-0000-0000-0000-0000000000ad', 'admin.cli@teste.local', '{}');
update public.profiles set role = 'admin' where id = 'a2000000-0000-0000-0000-0000000000ad';

-- ---------------------------------------------------------------------
-- Usuário A: clientes, caixa, orçamento e sincronização
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-00000000000a","role":"authenticated"}';

do $$
declare
  v_client uuid := 'd2000000-0000-0000-0000-0000000000a1';
  v_item   uuid := 'e2000000-0000-0000-0000-0000000000a1';
  v_entry  uuid;
  v_n      int;
  v_amount numeric;
  v_saldo  numeric;
  v_ok     boolean;
begin
  -- defaults company_id / created_by
  insert into public.clients (id, name, address) values (v_client, 'Obra Residencial A', 'Rua 1');
  assert (select company_id from public.clients where id = v_client) = 'c2000000-0000-0000-0000-00000000000a',
    'clients.company_id default deveria ser a empresa do usuário';

  insert into public.client_cash_entries (client_id, entry_date, category, description, type, amount)
  values (v_client, '2025-01-05', 'Aporte', 'Aporte inicial', 'entrada', 10000)
  returning id into v_entry;
  assert (select created_by from public.client_cash_entries where id = v_entry) = 'a2000000-0000-0000-0000-00000000000a',
    'created_by default deveria ser auth.uid()';

  -- item comprado gera saída e abate saldo
  insert into public.budget_items (id, client_id, item_date, description, category, quantity, unit_price, status)
  values (v_item, v_client, '2025-01-10', 'Cimento CP-II', 'Material', 10, 50, 'comprado');

  select count(*), max(amount) into v_n, v_amount
    from public.client_cash_entries where budget_item_id = v_item;
  assert v_n = 1 and v_amount = 500, format('item comprado deveria gerar 1 saída de 500 (n=%s, amount=%s)', v_n, v_amount);
  assert (select type = 'saida' and description = 'Orçamento: Cimento CP-II' and category = 'Material'
                 and entry_date = '2025-01-10'
            from public.client_cash_entries where budget_item_id = v_item),
    'saída gerada com dados incorretos';
  select saldo into v_saldo from public.clients_view where id = v_client;
  assert v_saldo = 9500, format('saldo deveria ser 9500, veio %s', v_saldo);

  -- mudar quantidade atualiza a saída (continua uma só)
  update public.budget_items set quantity = 20 where id = v_item;
  select count(*), max(amount) into v_n, v_amount
    from public.client_cash_entries where budget_item_id = v_item;
  assert v_n = 1 and v_amount = 1000, format('após qty=20 esperado 1 saída de 1000 (n=%s, amount=%s)', v_n, v_amount);
  assert (select saldo from public.clients_view where id = v_client) = 9000, 'saldo deveria ser 9000';

  -- usuário não consegue editar/excluir/criar saída vinculada ao orçamento
  v_ok := false;
  begin
    update public.client_cash_entries set amount = 1 where budget_item_id = v_item;
  exception when insufficient_privilege then v_ok := true;
  end;
  assert v_ok, 'update manual de saída do orçamento deveria ser bloqueado';

  v_ok := false;
  begin
    update public.client_cash_entries set budget_item_id = null where budget_item_id = v_item;
  exception when insufficient_privilege then v_ok := true;
  end;
  assert v_ok, 'desvincular saída do orçamento deveria ser bloqueado';

  v_ok := false;
  begin
    delete from public.client_cash_entries where budget_item_id = v_item;
  exception when insufficient_privilege then v_ok := true;
  end;
  assert v_ok, 'delete manual de saída do orçamento deveria ser bloqueado';

  v_ok := false;
  begin
    insert into public.client_cash_entries (client_id, category, type, amount, budget_item_id)
    values (v_client, 'X', 'saida', 1, v_item);
  exception when insufficient_privilege or unique_violation then v_ok := true;
  end;
  assert v_ok, 'insert manual com budget_item_id deveria ser bloqueado';

  -- lançamento manual comum pode ser editado e excluído
  update public.client_cash_entries set amount = 10000 where id = v_entry;
  get diagnostics v_n = row_count;
  assert v_n = 1, 'lançamento manual deveria ser editável';

  -- mudar para orçado remove a saída
  update public.budget_items set status = 'orcado' where id = v_item;
  assert not exists (select 1 from public.client_cash_entries where budget_item_id = v_item),
    'status orcado deveria remover a saída';
  assert (select total_orcado = 1000 and total_comprado = 0 and saldo = 10000
            from public.clients_view where id = v_client), 'clients_view após orcado incorreta';

  -- cancelado também não gera saída e sai do total_orcado
  update public.budget_items set status = 'cancelado' where id = v_item;
  assert not exists (select 1 from public.client_cash_entries where budget_item_id = v_item),
    'status cancelado não deveria ter saída';
  assert (select total_orcado from public.clients_view where id = v_client) = 0, 'cancelado não entra no total_orcado';

  -- voltar a comprado recria
  update public.budget_items set status = 'comprado' where id = v_item;
  assert (select count(*) from public.client_cash_entries where budget_item_id = v_item) = 1,
    'voltar para comprado deveria recriar a saída';
  assert (select total_comprado from public.clients_view where id = v_client) = 1000, 'total_comprado deveria ser 1000';

  -- total 0 (preço zero) remove a saída
  update public.budget_items set unit_price = 0 where id = v_item;
  assert not exists (select 1 from public.client_cash_entries where budget_item_id = v_item),
    'total 0 não deveria gerar saída';
  update public.budget_items set unit_price = 50 where id = v_item;

  -- delete do item remove a saída
  delete from public.budget_items where id = v_item;
  get diagnostics v_n = row_count;
  assert v_n = 1, 'delete do item deveria funcionar';
  assert not exists (select 1 from public.client_cash_entries where budget_item_id = v_item),
    'delete do item deveria remover a saída';
  assert (select saldo from public.clients_view where id = v_client) = 10000, 'saldo deveria voltar a 10000';
end $$;

-- ---------------------------------------------------------------------
-- Coluna caixa acumulada (client_cash_view)
-- ---------------------------------------------------------------------
do $$
declare
  v_client uuid := 'd2000000-0000-0000-0000-0000000000a2';
  v_caixas numeric[];
  v_valores numeric[];
begin
  insert into public.clients (id, name) values (v_client, 'Obra Comercial A2');
  insert into public.client_cash_entries (client_id, entry_date, category, type, amount) values
    (v_client, '2025-03-01', 'Aporte',   'entrada', 5000),
    (v_client, '2025-03-10', 'Mão de obra', 'saida',  1200),
    (v_client, '2025-03-05', 'Material',  'saida',    800.50),
    (v_client, '2025-03-20', 'Aporte',   'entrada', 2000);
  insert into public.budget_items (client_id, item_date, description, quantity, unit_price, status)
  values (v_client, '2025-03-15', 'Areia', 3, 100, 'comprado'),
         (v_client, '2025-03-16', 'Brita', 3, 100, 'orcado');

  select array_agg(caixa order by entry_date, created_at, id),
         array_agg(valor order by entry_date, created_at, id)
    into v_caixas, v_valores
    from public.client_cash_view where client_id = v_client;

  -- ordem: 03-01 +5000, 03-05 -800.50, 03-10 -1200, 03-15 -300 (orçamento), 03-20 +2000
  assert v_valores = array[5000, -800.50, -1200, -300, 2000]::numeric[],
    format('valores incorretos: %s', v_valores);
  assert v_caixas = array[5000, 4199.50, 2999.50, 2699.50, 4699.50]::numeric[],
    format('caixa acumulado incorreto: %s', v_caixas);
  assert (select sum(entrada) = 7000 and sum(saida) = 2300.50
            from public.client_cash_view where client_id = v_client), 'entrada/saida incorretas';
  assert (select total_entradas = 7000 and total_saidas = 2300.50 and saldo = 4699.50
                 and total_orcado = 600 and total_comprado = 300
            from public.clients_view where id = v_client), 'clients_view incorreta';
end $$;

-- ---------------------------------------------------------------------
-- Usuário B: isolamento
-- ---------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-00000000000b","role":"authenticated"}';

do $$
declare
  v_n  int;
  v_ok boolean;
begin
  assert (select count(*) from public.clients) = 0, 'B não deveria ver clientes de A';
  assert (select count(*) from public.clients_view) = 0, 'B não deveria ver clients_view de A';
  assert (select count(*) from public.budget_items) = 0, 'B não deveria ver orçamento de A';
  assert (select count(*) from public.client_cash_entries) = 0, 'B não deveria ver caixa de A';
  assert (select count(*) from public.client_cash_view) = 0, 'B não deveria ver client_cash_view de A';

  update public.clients set name = 'hack' where id = 'd2000000-0000-0000-0000-0000000000a1';
  get diagnostics v_n = row_count;
  assert v_n = 0, 'B não deveria alterar cliente de A';
  delete from public.client_cash_entries where client_id = 'd2000000-0000-0000-0000-0000000000a1';
  get diagnostics v_n = row_count;
  assert v_n = 0, 'B não deveria excluir caixa de A';

  -- B não consegue lançar no cliente de A (company_id default = B)
  v_ok := false;
  begin
    insert into public.client_cash_entries (client_id, category, type, amount)
    values ('d2000000-0000-0000-0000-0000000000a1', 'X', 'entrada', 1);
  exception when foreign_key_violation then v_ok := true;
  end;
  assert v_ok, 'B não deveria lançar caixa em cliente de A';

  v_ok := false;
  begin
    insert into public.budget_items (client_id, description, unit_price)
    values ('d2000000-0000-0000-0000-0000000000a1', 'X', 1);
  exception when foreign_key_violation then v_ok := true;
  end;
  assert v_ok, 'B não deveria criar orçamento em cliente de A';

  -- B forçando company_id de A => RLS bloqueia
  v_ok := false;
  begin
    insert into public.clients (company_id, name) values ('c2000000-0000-0000-0000-00000000000a', 'X');
  exception when insufficient_privilege then v_ok := true;
  end;
  assert v_ok, 'B não deveria criar cliente na empresa A';

  -- recebível de B apontando cliente de A => bloqueado
  v_ok := false;
  begin
    insert into public.accounts_receivable (description, amount, due_date, client_id)
    values ('X', 1, public.today_br(), 'd2000000-0000-0000-0000-0000000000a1');
  exception when foreign_key_violation then v_ok := true;
  end;
  assert v_ok, 'B não deveria vincular recebível a cliente de A';

  -- B tem seus próprios dados
  insert into public.clients (id, name) values ('d2000000-0000-0000-0000-0000000000b1', 'Obra B');
  insert into public.budget_items (client_id, description, quantity, unit_price)
  values ('d2000000-0000-0000-0000-0000000000b1', 'Tijolo', 1000, 1.25);
  assert (select saldo from public.clients_view where id = 'd2000000-0000-0000-0000-0000000000b1') = -1250,
    'saldo de B deveria ser -1250';
  assert (select count(*) from public.clients) = 1, 'B deveria ver só o próprio cliente';
end $$;

-- ---------------------------------------------------------------------
-- Admin vê tudo
-- ---------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-0000000000ad","role":"authenticated"}';
do $$
begin
  assert (select count(*) from public.clients
           where company_id in ('c2000000-0000-0000-0000-00000000000a', 'c2000000-0000-0000-0000-00000000000b')) = 3,
    'admin deveria ver clientes das duas empresas';
end $$;

-- ---------------------------------------------------------------------
-- Usuário A: mover item para outro cliente e excluir cliente (cascade)
-- ---------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"a2000000-0000-0000-0000-00000000000a","role":"authenticated"}';
do $$
declare
  v_item uuid;
begin
  insert into public.budget_items (client_id, description, quantity, unit_price)
  values ('d2000000-0000-0000-0000-0000000000a1', 'Telhas', 2, 75)
  returning id into v_item;
  update public.budget_items set client_id = 'd2000000-0000-0000-0000-0000000000a2' where id = v_item;
  assert (select client_id from public.client_cash_entries where budget_item_id = v_item)
         = 'd2000000-0000-0000-0000-0000000000a2', 'saída deveria acompanhar o cliente do item';

  -- excluir cliente remove orçamento e caixa (inclusive saídas do orçamento)
  delete from public.clients where id = 'd2000000-0000-0000-0000-0000000000a2';
  assert not exists (select 1 from public.client_cash_entries where client_id = 'd2000000-0000-0000-0000-0000000000a2'),
    'cascade de cliente deveria remover caixa';
  assert not exists (select 1 from public.budget_items where client_id = 'd2000000-0000-0000-0000-0000000000a2'),
    'cascade de cliente deveria remover orçamento';
end $$;

reset role;
rollback;

\echo 02_cliente_test: OK
