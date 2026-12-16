-- Testes de 0001_core.sql e 0002_empresa.sql
-- Rodar via supabase/tests/run.sh. Tudo dentro de uma transação com rollback.
\set ON_ERROR_STOP 1
begin;

-- ---------------------------------------------------------------------
-- Setup (como postgres)
-- ---------------------------------------------------------------------
insert into public.companies (id, name) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Empresa A'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'Empresa B');

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-00000000ad01', 'admin@j1.test', '{"full_name":"Admin"}'),
  ('00000000-0000-0000-0000-0000000000a1', 'a1@j1.test',
     '{"full_name":"A1","company_id":"aaaaaaaa-0000-0000-0000-000000000001","role":"company_admin"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'a2@j1.test',
     '{"full_name":"A2","company_id":"aaaaaaaa-0000-0000-0000-000000000001"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'b1@j1.test',
     '{"full_name":"B1","company_id":"bbbbbbbb-0000-0000-0000-000000000001","role":"admin"}'),
  ('00000000-0000-0000-0000-0000000000c1', 'c1@j1.test',
     '{"company_id":"nao-e-uuid","role":"xpto"}');

-- bootstrap do admin (equivalente a bootstrap_admin.sql)
update public.profiles set role = 'admin', company_id = null
 where email = 'admin@j1.test';

do $$
declare r record;
begin
  -- profiles criados pelo trigger
  assert (select count(*) from public.profiles) = 5, 'deveria haver 5 profiles';
  select * into r from public.profiles where email = 'a1@j1.test';
  assert r.role = 'company_admin' and r.company_id = 'aaaaaaaa-0000-0000-0000-000000000001'
     and r.full_name = 'A1', 'profile a1 incorreto';
  select * into r from public.profiles where email = 'a2@j1.test';
  assert r.role = 'company_user', 'role default deve ser company_user';
  -- metadata role=admin NUNCA vira admin
  select * into r from public.profiles where email = 'b1@j1.test';
  assert r.role = 'company_user', 'metadata role=admin não pode promover';
  select * into r from public.profiles where email = 'c1@j1.test';
  assert r.role = 'company_user' and r.company_id is null, 'metadata inválida deve ser ignorada';

  -- categorias padrão
  assert (select count(*) from public.categories
           where company_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 40, 'A deveria ter 40 categorias (plano de contas + Projeto/Vistoria)';
  assert (select count(*) from public.categories
           where company_id = 'bbbbbbbb-0000-0000-0000-000000000001') = 40, 'B deveria ter 40 categorias (plano de contas + Projeto/Vistoria)';
  assert exists (select 1 from public.categories
                  where company_id = 'aaaaaaaa-0000-0000-0000-000000000001'
                    and name = 'Vendas' and type = 'receita' and dre_group = 'receita_bruta'),
         'categoria Vendas ausente';
  assert exists (select 1 from public.categories
                  where name = 'Impostos' and dre_group = 'deducoes' and parent_id is not null), 'subcategoria Impostos ausente';
end $$;

-- e-mail sincronizado
update auth.users set email = 'c1-novo@j1.test' where id = '00000000-0000-0000-0000-0000000000c1';
do $$ begin
  assert (select email from public.profiles where id = '00000000-0000-0000-0000-0000000000c1')
         = 'c1-novo@j1.test', 'email não sincronizou';
end $$;

-- dados da empresa B
insert into public.accounts_payable (company_id, description, amount, due_date, category_id)
select 'bbbbbbbb-0000-0000-0000-000000000001', 'Aluguel B', 1000, public.today_br() + 5, id
  from public.categories where company_id = 'bbbbbbbb-0000-0000-0000-000000000001' and name = 'Aluguel';
insert into public.accounts_receivable (company_id, description, amount, due_date)
values ('bbbbbbbb-0000-0000-0000-000000000001', 'Venda B', 500, public.today_br());
insert into public.cash_transactions (company_id, transaction_date, description, type, amount)
values ('bbbbbbbb-0000-0000-0000-000000000001', public.today_br(), 'Aporte B', 'entrada', 100);

-- ---------------------------------------------------------------------
-- Usuário A1 (company_admin da empresa A)
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';

do $$
declare v_cat uuid; v_id uuid; ok boolean; r record;
begin
  assert public.current_company_id() = 'aaaaaaaa-0000-0000-0000-000000000001', 'current_company_id A';
  assert not public.is_admin(), 'a1 não é admin';
  assert (select count(*) from public.companies) = 1, 'A1 deve ver só 1 empresa';
  assert (select count(*) from public.categories) = 40, 'A1 deve ver só 40 categorias';
  assert (select count(*) from public.accounts_payable) = 0, 'A1 não vê payables de B';
  assert (select count(*) from public.accounts_receivable) = 0, 'A1 não vê receivables de B';
  assert (select count(*) from public.cash_transactions) = 0, 'A1 não vê caixa de B';
  -- company_admin vê perfis da própria empresa (a1, a2) e não os de B
  assert (select count(*) from public.profiles) = 2, 'company_admin deve ver 2 perfis';

  -- insert com defaults (company_id, created_by)
  select id into v_cat from public.categories where name = 'Aluguel';
  insert into public.accounts_payable (description, amount, due_date, category_id)
  values ('Aluguel A', 2000, public.today_br() - 1, v_cat) returning id into v_id;
  select * into r from public.accounts_payable where id = v_id;
  assert r.company_id = 'aaaaaaaa-0000-0000-0000-000000000001', 'default company_id';
  assert r.created_by = '00000000-0000-0000-0000-0000000000a1', 'default created_by';
  assert r.competence_date = public.today_br(), 'default competence_date';
  assert r.paid_amount is null, 'paid_amount nulo sem paid_date';

  -- status vencido -> pago, paid_amount default = amount
  assert (select status from public.accounts_payable_view where id = v_id) = 'vencido', 'status vencido';
  assert (select category_name from public.accounts_payable_view where id = v_id) = 'Aluguel', 'category_name';
  assert (select dre_group from public.accounts_payable_view where id = v_id) = 'despesas_operacionais', 'dre_group';
  update public.accounts_payable set paid_date = public.today_br() where id = v_id;
  assert (select status from public.accounts_payable_view where id = v_id) = 'pago', 'status pago';
  assert (select paid_amount from public.accounts_payable where id = v_id) = 2000, 'paid_amount default';
  update public.accounts_payable set paid_date = null where id = v_id;
  assert (select paid_amount from public.accounts_payable where id = v_id) is null, 'paid_amount limpo';
  update public.accounts_payable set paid_date = public.today_br(), paid_amount = 1990 where id = v_id;
  assert (select paid_amount from public.accounts_payable where id = v_id) = 1990, 'paid_amount explícito';

  insert into public.accounts_payable (description, amount, due_date)
  values ('Futuro', 10, public.today_br() + 10) returning id into v_id;
  assert (select status from public.accounts_payable_view where id = v_id) = 'pendente', 'status pendente';

  -- receivables
  insert into public.accounts_receivable (description, amount, due_date)
  values ('Receb A', 300, public.today_br() - 3) returning id into v_id;
  assert (select status from public.accounts_receivable_view where id = v_id) = 'vencido', 'rec vencido';
  update public.accounts_receivable set received_date = public.today_br() where id = v_id;
  assert (select status from public.accounts_receivable_view where id = v_id) = 'recebido', 'rec recebido';
  assert (select received_amount from public.accounts_receivable where id = v_id) = 300, 'received_amount default';
  insert into public.accounts_receivable (description, amount, due_date)
  values ('Receb futuro', 300, public.today_br() + 3) returning id into v_id;
  assert (select status from public.accounts_receivable_view where id = v_id) = 'pendente', 'rec pendente';

  insert into public.cash_transactions (description, type, amount) values ('Caixa A', 'saida', 50);
  assert (select count(*) from public.cash_transactions) = 1, 'cash A';

  -- inserir na empresa B: bloqueado por RLS
  ok := false;
  begin
    insert into public.accounts_payable (company_id, description, amount, due_date)
    values ('bbbbbbbb-0000-0000-0000-000000000001', 'hack', 1, public.today_br());
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'A1 não pode inserir em B';

  -- empresas: não pode criar nem editar
  ok := false;
  begin
    insert into public.companies (name) values ('Hack');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'A1 não pode criar empresa';
  update public.companies set name = 'X' where id = 'aaaaaaaa-0000-0000-0000-000000000001';
  assert (select name from public.companies) = 'Empresa A', 'A1 não pode editar empresa';

  -- perfil: pode mudar full_name, não pode se promover / trocar empresa / ativar
  update public.profiles set full_name = 'A1 novo' where id = auth.uid();
  assert (select full_name from public.profiles where id = auth.uid()) = 'A1 novo', 'full_name';
  ok := false;
  begin
    update public.profiles set role = 'admin' where id = auth.uid();
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'usuário não pode se promover a admin';
  ok := false;
  begin
    update public.profiles set company_id = 'bbbbbbbb-0000-0000-0000-000000000001' where id = auth.uid();
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'usuário não pode trocar de empresa';
  -- company_admin não edita perfis de outros (RLS update: 0 linhas)
  update public.profiles set full_name = 'x' where id = '00000000-0000-0000-0000-0000000000a2';
  assert (select full_name from public.profiles where id = '00000000-0000-0000-0000-0000000000a2') = 'A2',
         'company_admin não edita outros perfis';
  -- não pode inserir perfil
  ok := false;
  begin
    insert into public.profiles (id, company_id) values ('00000000-0000-0000-0000-0000000000c1',
      'aaaaaaaa-0000-0000-0000-000000000001');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'A1 não pode inserir perfil';
end $$;

-- categoria de outra empresa (id de B informado literalmente)
reset role;
do $$ begin
  perform set_config('test.cat_b', (select id::text from public.categories
    where company_id = 'bbbbbbbb-0000-0000-0000-000000000001' and name = 'Vendas'), true);
end $$;
set local role authenticated;
do $$
declare ok boolean := false;
begin
  begin
    insert into public.accounts_receivable (description, amount, due_date, category_id)
    values ('cat B', 1, public.today_br(), current_setting('test.cat_b')::uuid);
  exception when foreign_key_violation then ok := true;
  end;
  assert ok, 'não pode usar categoria de outra empresa';
end $$;

-- ---------------------------------------------------------------------
-- Usuário A2 (company_user da empresa A)
-- ---------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}';
do $$ begin
  assert (select count(*) from public.profiles) = 1, 'company_user vê só o próprio perfil';
  assert (select count(*) from public.accounts_payable) = 2, 'A2 vê payables de A';
  assert (select count(*) from public.accounts_payable_view) = 2, 'A2 vê view de A';
end $$;

-- ---------------------------------------------------------------------
-- Usuário B1
-- ---------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
do $$ begin
  assert not public.is_admin(), 'b1 não é admin';
  assert (select count(*) from public.companies) = 1, 'B1 vê 1 empresa';
  assert (select name from public.companies) = 'Empresa B', 'B1 vê empresa B';
  assert (select count(*) from public.accounts_payable) = 1, 'B1 vê só payable de B';
  assert (select description from public.accounts_payable_view) = 'Aluguel B', 'B1 view';
  assert (select status from public.accounts_payable_view) = 'pendente', 'status pendente B';
  assert (select status from public.accounts_receivable_view) = 'pendente', 'due_date hoje = pendente';
  assert (select count(*) from public.accounts_receivable) = 1, 'B1 vê só receivable de B';
  assert (select count(*) from public.cash_transactions) = 1, 'B1 vê só caixa de B';
  assert (select count(*) from public.categories) = 40, 'B1 vê só categorias de B';
  -- não altera/exclui dados de A
  delete from public.accounts_payable where company_id = 'aaaaaaaa-0000-0000-0000-000000000001';
end $$;

-- usuário sem empresa (c1) não vê nada
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
do $$ begin
  assert public.current_company_id() is null, 'c1 sem empresa';
  assert (select count(*) from public.companies) = 0, 'c1 não vê empresas';
  assert (select count(*) from public.accounts_payable) = 0, 'c1 não vê payables';
  assert (select count(*) from public.profiles) = 1, 'c1 vê só o próprio perfil';
end $$;

-- anon não tem acesso
reset role;
set local role anon;
do $$
declare ok boolean := false;
begin
  begin
    perform 1 from public.accounts_payable;
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'anon não pode ler accounts_payable';
end $$;

-- ---------------------------------------------------------------------
-- Admin
-- ---------------------------------------------------------------------
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000ad01","role":"authenticated"}';
do $$
declare v_id uuid;
begin
  assert public.is_admin(), 'admin é admin';
  assert (select count(*) from public.companies) = 2, 'admin vê 2 empresas';
  assert (select count(*) from public.profiles) = 5, 'admin vê todos perfis';
  assert (select count(*) from public.accounts_payable) = 3, 'admin vê todos payables (B1 não apagou de A)';
  assert (select count(*) from public.accounts_payable_view) = 3, 'admin vê toda a view';
  assert (select count(*) from public.categories) = 80, 'admin vê todas categorias';

  insert into public.companies (name) values ('Empresa C') returning id into v_id;
  assert (select count(*) from public.categories where company_id = v_id) = 40,
         'categorias padrão criadas para empresa criada pelo admin';
  -- admin cria lançamento em outra empresa (company_id explícito)
  insert into public.accounts_payable (company_id, description, amount, due_date)
  values (v_id, 'Admin insert', 1, public.today_br());
  -- admin altera role de outro usuário
  update public.profiles set role = 'company_admin' where id = '00000000-0000-0000-0000-0000000000a2';
  assert (select role from public.profiles where id = '00000000-0000-0000-0000-0000000000a2') = 'company_admin',
         'admin altera role';
  update public.companies set active = false where id = 'bbbbbbbb-0000-0000-0000-000000000001';
  update public.profiles set active = false where id = '00000000-0000-0000-0000-0000000000a1';
end $$;

-- empresa inativa -> B1 sem acesso
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
do $$ begin
  assert public.current_company_id() is null, 'empresa inativa => current_company_id null';
  assert (select count(*) from public.accounts_payable) = 0, 'empresa inativa sem acesso';
  assert (select count(*) from public.companies) = 0, 'empresa inativa invisível';
end $$;

-- usuário inativo -> A1 sem acesso
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
do $$ begin
  assert public.current_company_id() is null, 'usuário inativo => current_company_id null';
  assert (select count(*) from public.accounts_payable) = 0, 'usuário inativo sem acesso';
end $$;

-- service_role pode alterar role (Edge Function)
reset role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
update public.profiles set role = 'company_user', active = true where id = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  assert (select role from public.profiles where id = '00000000-0000-0000-0000-0000000000a1') = 'company_user',
         'service_role altera role';
end $$;

reset role;
rollback;
\echo '01_core_empresa_test: OK'
