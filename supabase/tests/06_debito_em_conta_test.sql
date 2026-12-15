-- =====================================================================
-- Testes de 0006_debito_em_conta.sql: conta bancária na caixinha e no
-- orçamento ("Débito em conta"). Transação com rollback.
-- =====================================================================
\set ON_ERROR_STOP 1
begin;

insert into public.companies (id, name) values
  ('60000000-0000-0000-0000-00000000000a', 'D Empresa A'),
  ('60000000-0000-0000-0000-00000000000b', 'D Empresa B');

insert into public.bank_accounts (id, company_id, name, bank_name) values
  ('64000000-0000-0000-0000-0000000000a1', '60000000-0000-0000-0000-00000000000a', 'Conta Itaú', 'Itaú'),
  ('64000000-0000-0000-0000-0000000000a2', '60000000-0000-0000-0000-00000000000a', 'Conta Inter', 'Inter'),
  ('64000000-0000-0000-0000-0000000000b1', '60000000-0000-0000-0000-00000000000b', 'Conta B', 'BB');

insert into public.clients (id, company_id, name) values
  ('65000000-0000-0000-0000-0000000000a1', '60000000-0000-0000-0000-00000000000a', 'Cliente D');

-- 1) item comprado com débito em conta gera a saída com a mesma conta
insert into public.budget_items (id, company_id, client_id, description, category, unit_price, status, payment_method, bank_account_id)
values ('66000000-0000-0000-0000-0000000000a1', '60000000-0000-0000-0000-00000000000a',
        '65000000-0000-0000-0000-0000000000a1', 'Cimento', 'MATERIAL', 100, 'comprado', 'Débito em conta',
        '64000000-0000-0000-0000-0000000000a1');

do $$
declare r record;
begin
  select * into r from public.client_cash_view where budget_item_id = '66000000-0000-0000-0000-0000000000a1';
  if r.bank_account_id is distinct from '64000000-0000-0000-0000-0000000000a1'::uuid
     or r.bank_account_name <> 'Conta Itaú' or r.bank_name <> 'Itaú' or r.payment_method <> 'Débito em conta' then
    raise exception 'saída do orçamento sem a conta bancária: %', row_to_json(r);
  end if;

  -- trocar a conta no item atualiza a saída
  update public.budget_items set bank_account_id = '64000000-0000-0000-0000-0000000000a2'
   where id = '66000000-0000-0000-0000-0000000000a1';
  if (select bank_account_id from public.client_cash_entries where budget_item_id = '66000000-0000-0000-0000-0000000000a1')
     is distinct from '64000000-0000-0000-0000-0000000000a2'::uuid then
    raise exception 'troca de conta não propagou para a caixinha';
  end if;
end $$;

-- 2) lançamento manual na caixinha com conta
insert into public.client_cash_entries (company_id, client_id, category, type, amount, payment_method, bank_account_id)
values ('60000000-0000-0000-0000-00000000000a', '65000000-0000-0000-0000-0000000000a1', 'MÃO DE OBRA', 'saida', 50,
        'Débito em conta', '64000000-0000-0000-0000-0000000000a1');

-- 3) conta de outra empresa é recusada (caixinha e orçamento)
do $$
begin
  begin
    insert into public.client_cash_entries (company_id, client_id, category, type, amount, bank_account_id)
    values ('60000000-0000-0000-0000-00000000000a', '65000000-0000-0000-0000-0000000000a1', 'X', 'saida', 1,
            '64000000-0000-0000-0000-0000000000b1');
    raise exception 'FALHOU: aceitou conta de outra empresa na caixinha';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.budget_items (company_id, client_id, description, category, unit_price, bank_account_id)
    values ('60000000-0000-0000-0000-00000000000a', '65000000-0000-0000-0000-0000000000a1', 'x', 'X', 1,
            '64000000-0000-0000-0000-0000000000b1');
    raise exception 'FALHOU: aceitou conta de outra empresa no orçamento';
  exception when foreign_key_violation then null;
  end;
end $$;

-- 4) saída gerada pelo orçamento continua protegida contra edição manual
do $$
begin
  begin
    update public.client_cash_entries set bank_account_id = '64000000-0000-0000-0000-0000000000a1'
     where budget_item_id = '66000000-0000-0000-0000-0000000000a1';
    raise exception 'FALHOU: editou a conta de uma saída gerada pelo orçamento';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 5) excluir a conta bancária limpa a referência (on delete set null),
--    inclusive nas saídas geradas pelo orçamento
delete from public.bank_accounts where id in ('64000000-0000-0000-0000-0000000000a1', '64000000-0000-0000-0000-0000000000a2');

do $$
begin
  if exists (select 1 from public.client_cash_entries where client_id = '65000000-0000-0000-0000-0000000000a1' and bank_account_id is not null)
     or exists (select 1 from public.budget_items where client_id = '65000000-0000-0000-0000-0000000000a1' and bank_account_id is not null) then
    raise exception 'conta excluída continuou referenciada';
  end if;
  if (select count(*) from public.client_cash_entries where client_id = '65000000-0000-0000-0000-0000000000a1') <> 2 then
    raise exception 'lançamentos da caixinha sumiram ao excluir a conta';
  end if;
end $$;

-- 6) colunas novas no fim da view (frontend lê por nome)
do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'client_cash_view'
         and column_name in ('bank_account_id', 'bank_account_name', 'bank_name')) <> 3 then
    raise exception 'client_cash_view sem as colunas de banco';
  end if;
end $$;

\echo '06_debito_em_conta_test: OK'
rollback;
