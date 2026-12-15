-- Testes transversais de segurança (RLS, views, funções, grants) e de fuso
-- horário (public.today_br()). Rodar via supabase/tests/run.sh.
-- O stub (00_supabase_stub.sql) reproduz as default privileges do Supabase
-- hospedado (ALL para anon/authenticated em tudo que é criado em public),
-- então estes testes pegam grants esquecidos que lá vazariam dados.
\set ON_ERROR_STOP 1
begin;

do $$
declare r record; v_bad text;
begin
  -- 1) RLS ligado em TODAS as tabelas do schema public
  select string_agg(c.relname, ', ') into v_bad
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and not c.relrowsecurity;
  assert v_bad is null, 'tabelas sem RLS: ' || coalesce(v_bad, '');

  -- 2) TODAS as views com security_invoker (senão ignorariam o RLS)
  select string_agg(c.relname, ', ') into v_bad
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm')
     and not coalesce(c.reloptions @> array['security_invoker=on']
                      or c.reloptions @> array['security_invoker=true'], false);
  assert v_bad is null, 'views sem security_invoker: ' || coalesce(v_bad, '');

  -- 3) Toda função SECURITY DEFINER fixa o search_path
  select string_agg(p.oid::regprocedure::text, ', ') into v_bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%');
  assert v_bad is null, 'security definer sem search_path: ' || coalesce(v_bad, '');

  -- 4) anon não tem NENHUM privilégio em tabelas/views do schema public
  select string_agg(c.relname, ', ') into v_bad
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
     and has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate,references,trigger');
  assert v_bad is null, 'anon com privilégio em: ' || coalesce(v_bad, '');

  -- 5) anon não executa nenhuma função do schema public
  select string_agg(p.oid::regprocedure::text, ', ') into v_bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and has_function_privilege('anon', p.oid, 'execute');
  assert v_bad is null, 'anon executa: ' || coalesce(v_bad, '');

  -- 6) funções de trigger não são chamáveis por authenticated (API)
  select string_agg(p.oid::regprocedure::text, ', ') into v_bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.prorettype = 'pg_catalog.trigger'::regtype
     and has_function_privilege('authenticated', p.oid, 'execute');
  assert v_bad is null, 'authenticated executa função de trigger: ' || coalesce(v_bad, '');

  -- 7) authenticated não pode TRUNCATE (ignoraria o RLS)
  select string_agg(c.relname, ', ') into v_bad
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
     and has_table_privilege('authenticated', c.oid, 'truncate');
  assert v_bad is null, 'authenticated com TRUNCATE em: ' || coalesce(v_bad, '');

  -- 7b) anon sem acesso a sequências do schema public (default privileges
  --     do Supabase dão ALL também em sequências novas)
  select string_agg(c.relname, ', ') into v_bad
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
     and case when c.relkind = 'S' then has_sequence_privilege('anon', c.oid, 'usage,select,update') else false end;
  assert v_bad is null, 'anon com privilégio na sequência: ' || coalesce(v_bad, '');

  -- 7c) nenhuma RPC com overload (PostgREST não resolve chamadas ambíguas;
  --     0005 precisa ter removido as assinaturas antigas de 0004)
  select string_agg(proname, ', ') into v_bad
    from (select p.proname from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname like 'rpc\_%'
           group by p.proname having count(*) > 1) x;
  assert v_bad is null, 'RPC com mais de uma assinatura: ' || coalesce(v_bad, '');

  -- 8) relatórios e helpers continuam disponíveis para authenticated
  for r in select unnest(array[
      -- assinaturas da V2 (0005: + p_business_unit_id)
      'public.rpc_cash_flow(date,date,uuid,uuid)', 'public.rpc_cash_flow_projection(date,date,uuid,uuid)',
      'public.rpc_dre(date,date,uuid,uuid)', 'public.rpc_dre_summary(date,date,uuid,uuid)',
      'public.rpc_dre_vs_cash(date,date,uuid,uuid)', 'public.rpc_company_dashboard(uuid,uuid)',
      'public.rpc_reconciliation_suggestions(uuid)',
      'public.is_admin()', 'public.current_company_id()', 'public.today_br()']) as f
  loop
    assert has_function_privilege('authenticated', r.f, 'execute'), 'authenticated sem execute em ' || r.f;
  end loop;
end $$;

-- anon de fato barrado (inclusive RPCs)
set local role anon;
do $$
declare ok boolean;
begin
  ok := false;
  begin perform 1 from public.clients_view; exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon não pode ler clients_view';
  ok := false;
  begin perform public.rpc_company_dashboard(null); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon não pode executar rpc_company_dashboard';
  ok := false;
  begin perform public.is_admin(); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon não pode executar is_admin';
end $$;
reset role;

-- ---------------------------------------------------------------------
-- Fuso horário: "hoje" é sempre o dia em America/Sao_Paulo,
-- independentemente do timezone da sessão/servidor (Supabase = UTC).
-- ---------------------------------------------------------------------
set local timezone = 'Pacific/Kiritimati';  -- UTC+14: current_date "adiantado"
do $$ begin
  assert public.today_br() = (now() at time zone 'America/Sao_Paulo')::date, 'today_br em Kiritimati';
end $$;
set local timezone = 'Etc/GMT+12';           -- UTC-12: current_date "atrasado"
do $$ begin
  assert public.today_br() = (now() at time zone 'America/Sao_Paulo')::date, 'today_br em UTC-12';
end $$;
set local timezone = 'UTC';

insert into public.companies (id, name) values ('f0000000-0000-0000-0000-000000000001', 'Fuso');
insert into auth.users (id, email, raw_app_meta_data) values
  ('f0000000-0000-0000-0000-0000000000a1', 'fuso@j1.test',
   '{"company_id":"f0000000-0000-0000-0000-000000000001","role":"company_admin"}');

set local role authenticated;
set local request.jwt.claims = '{"sub":"f0000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
set local timezone = 'Pacific/Kiritimati';
do $$
declare v_id uuid; v_cli uuid;
begin
  -- vence hoje (Brasil) => pendente, mesmo com a sessão num fuso adiantado
  insert into public.accounts_payable (description, amount, due_date)
  values ('Vence hoje', 10, public.today_br()) returning id into v_id;
  assert (select status from public.accounts_payable_view where id = v_id) = 'pendente', 'hoje = pendente';
  assert (select competence_date from public.accounts_payable where id = v_id) = public.today_br(),
         'competence_date default = hoje no Brasil';
  insert into public.accounts_receivable (description, amount, due_date)
  values ('Venceu ontem', 10, public.today_br() - 1) returning id into v_id;
  assert (select status from public.accounts_receivable_view where id = v_id) = 'vencido', 'ontem = vencido';
  insert into public.cash_transactions (description, type, amount) values ('Avulso', 'entrada', 1)
  returning id into v_id;
  assert (select transaction_date from public.cash_transactions where id = v_id) = public.today_br(),
         'transaction_date default';
  insert into public.clients (name) values ('Obra fuso') returning id into v_cli;
  insert into public.client_cash_entries (client_id, category, type, amount)
  values (v_cli, 'Aporte', 'entrada', 5) returning id into v_id;
  assert (select entry_date from public.client_cash_entries where id = v_id) = public.today_br(), 'entry_date default';
  insert into public.budget_items (client_id, description, unit_price) values (v_cli, 'Item', 2)
  returning id into v_id;
  assert (select item_date from public.budget_items where id = v_id) = public.today_br(), 'item_date default';
  assert (public.rpc_company_dashboard(null) ->> 'qtd_vencidos_pagar')::int = 0, 'dashboard: vence hoje não é vencido';
  assert (public.rpc_company_dashboard(null) ->> 'qtd_vencidos_receber')::int = 1, 'dashboard: ontem é vencido';
end $$;

reset role;
rollback;
\echo '04_seguranca_fuso_test: OK'
