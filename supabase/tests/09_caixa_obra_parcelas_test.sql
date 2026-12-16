-- =====================================================================
-- Testes de 0009_caixa_obra_parcelas.sql: parcelas da Caixa da Obra no
-- Contas a Receber entram no caixa quando recebidas. Transação com rollback.
-- =====================================================================
\set ON_ERROR_STOP 1
begin;

insert into public.companies (id, name) values ('90000000-0000-0000-0000-00000000000a', 'Caixa Parcelas A');
insert into public.clients (id, company_id, name) values
  ('91000000-0000-0000-0000-0000000000a1', '90000000-0000-0000-0000-00000000000a', 'Cliente P');

insert into public.accounts_receivable
  (id, company_id, client_id, customer, description, amount, competence_date, due_date,
   client_cash_category, installment_group, installment_number, installment_count) values
  ('92000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-00000000000a', '91000000-0000-0000-0000-0000000000a1',
   'Cliente P', 'Aporte (1/2)', 5000, '2026-01-05', '2026-01-05', 'CRÉDITO', '93000000-0000-0000-0000-000000000001', 1, 2),
  ('92000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-00000000000a', '91000000-0000-0000-0000-0000000000a1',
   'Cliente P', 'Aporte (2/2)', 5000, '2026-01-05', '2026-02-05', 'CRÉDITO', '93000000-0000-0000-0000-000000000001', 2, 2),
  -- conta a receber comum vinculada à obra: não mexe no caixa
  ('92000000-0000-0000-0000-000000000003', '90000000-0000-0000-0000-00000000000a', '91000000-0000-0000-0000-0000000000a1',
   'Cliente P', 'Projeto', 900, '2026-01-05', '2026-01-05', null, null, null, null);

do $$
declare r record;
begin
  -- em aberto: nada no caixa
  assert (select count(*) from public.client_cash_entries where client_id = '91000000-0000-0000-0000-0000000000a1') = 0;

  -- recebe a 1ª parcela (valor recebido diferente) e a conta comum
  update public.accounts_receivable set received_date = '2026-01-06', received_amount = 4900
   where id = '92000000-0000-0000-0000-000000000001';
  update public.accounts_receivable set received_date = '2026-01-06'
   where id = '92000000-0000-0000-0000-000000000003';
  select * into r from public.client_cash_view where receivable_id = '92000000-0000-0000-0000-000000000001';
  assert r.type = 'entrada' and r.amount = 4900 and r.entry_date = '2026-01-06' and r.category = 'CRÉDITO'
         and r.description = 'Aporte (1/2)' and r.supplier = 'Cliente P', format('entrada: %s', row_to_json(r));
  assert (select count(*) from public.client_cash_entries where client_id = '91000000-0000-0000-0000-0000000000a1') = 1,
    'só a parcela da caixa entra no caixa';
  assert (select saldo from public.clients_view where id = '91000000-0000-0000-0000-0000000000a1') = 4900;

  -- entrada gerada não pode ser editada nem excluída direto
  begin
    update public.client_cash_entries set amount = 1 where receivable_id = '92000000-0000-0000-0000-000000000001';
    raise exception 'edição direta deveria falhar';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.client_cash_entries where receivable_id = '92000000-0000-0000-0000-000000000001';
    raise exception 'exclusão direta deveria falhar';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.client_cash_entries (company_id, client_id, category, type, amount, receivable_id)
    values ('90000000-0000-0000-0000-00000000000a', '91000000-0000-0000-0000-0000000000a1', 'X', 'entrada', 1,
            '92000000-0000-0000-0000-000000000002');
    raise exception 'inserção manual vinculada deveria falhar';
  exception when insufficient_privilege then null;
  end;

  -- estorno tira do caixa; receber de novo devolve
  update public.accounts_receivable set received_date = null, received_amount = null
   where id = '92000000-0000-0000-0000-000000000001';
  assert (select count(*) from public.client_cash_entries where receivable_id = '92000000-0000-0000-0000-000000000001') = 0;
  update public.accounts_receivable set received_date = '2026-01-07'
   where id = '92000000-0000-0000-0000-000000000001';
  assert (select amount from public.client_cash_entries where receivable_id = '92000000-0000-0000-0000-000000000001') = 5000;

  -- excluir a conta a receber remove a entrada
  delete from public.accounts_receivable where id = '92000000-0000-0000-0000-000000000001';
  assert (select count(*) from public.client_cash_entries where client_id = '91000000-0000-0000-0000-0000000000a1') = 0;

  -- excluir o cliente com parcela recebida funciona
  update public.accounts_receivable set received_date = '2026-02-05' where id = '92000000-0000-0000-0000-000000000002';
  assert (select count(*) from public.client_cash_entries where client_id = '91000000-0000-0000-0000-0000000000a1') = 1;
  delete from public.clients where id = '91000000-0000-0000-0000-0000000000a1';
  assert (select client_id from public.accounts_receivable where id = '92000000-0000-0000-0000-000000000002') is null;
end $$;

rollback;
