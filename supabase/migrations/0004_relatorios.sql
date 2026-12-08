-- =====================================================================
-- J1 Financeiro — 0004_relatorios.sql  (Backend agente B)
-- RPCs de relatórios: fluxo de caixa, projeção, DRE, resumo DRE,
-- DRE x Caixa e dashboard da empresa.
-- Todas security invoker (RLS do usuário continua valendo) e, além disso,
-- filtram explicitamente pela empresa efetiva:
--   admin         -> coalesce(p_company_id, current_company_id())
--   demais        -> current_company_id()  (p_company_id é ignorado)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Empresa efetiva para relatórios
-- ---------------------------------------------------------------------
create or replace function public.report_company_id(p_company_id uuid default null)
returns uuid
language sql
stable
security invoker
set search_path = public
as $$
  select case when public.is_admin()
              then coalesce(p_company_id, public.current_company_id())
              else public.current_company_id()
         end;
$$;

-- ---------------------------------------------------------------------
-- Fluxo de caixa (regime de caixa)
-- ---------------------------------------------------------------------
create or replace function public.rpc_cash_flow(
  p_start date, p_end date, p_company_id uuid default null)
returns table (month date, entradas numeric, saidas numeric, saldo numeric, saldo_acumulado numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  months as (
    select gs::date as month
      from generate_series(date_trunc('month', p_start), date_trunc('month', p_end), interval '1 month') gs
  ),
  mov as (
    select date_trunc('month', r.received_date)::date as month,
           coalesce(r.received_amount, r.amount) as entrada, 0::numeric as saida
      from public.accounts_receivable r, cid
     where r.company_id = cid.id and r.received_date is not null
       and r.received_date between p_start and p_end
    union all
    select date_trunc('month', p.paid_date)::date, 0, coalesce(p.paid_amount, p.amount)
      from public.accounts_payable p, cid
     where p.company_id = cid.id and p.paid_date is not null
       and p.paid_date between p_start and p_end
    union all
    select date_trunc('month', t.transaction_date)::date,
           case when t.type = 'entrada' then t.amount else 0 end,
           case when t.type = 'saida'   then t.amount else 0 end
      from public.cash_transactions t, cid
     where t.company_id = cid.id
       and t.transaction_date between p_start and p_end
  ),
  agg as (
    select m.month,
           coalesce(sum(v.entrada), 0)::numeric(14,2) as entradas,
           coalesce(sum(v.saida), 0)::numeric(14,2)   as saidas
      from months m
      left join mov v on v.month = m.month
     group by m.month
  )
  select a.month, a.entradas, a.saidas,
         (a.entradas - a.saidas)::numeric(14,2) as saldo,
         sum(a.entradas - a.saidas) over (order by a.month)::numeric(14,2) as saldo_acumulado
    from agg a
   order by a.month;
$$;

-- ---------------------------------------------------------------------
-- Projeção do fluxo de caixa: realizado + previsto (pendentes por due_date)
-- saldo / saldo_acumulado consideram realizado + previsto.
-- ---------------------------------------------------------------------
create or replace function public.rpc_cash_flow_projection(
  p_start date, p_end date, p_company_id uuid default null)
returns table (month date, entradas numeric, saidas numeric, saldo numeric, saldo_acumulado numeric,
               entradas_previstas numeric, saidas_previstas numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  realizado as (
    select * from public.rpc_cash_flow(p_start, p_end, p_company_id)
  ),
  prev as (
    select date_trunc('month', r.due_date)::date as month,
           r.amount as entrada, 0::numeric as saida
      from public.accounts_receivable r, cid
     where r.company_id = cid.id and r.received_date is null
       and r.due_date between p_start and p_end
    union all
    select date_trunc('month', p.due_date)::date, 0, p.amount
      from public.accounts_payable p, cid
     where p.company_id = cid.id and p.paid_date is null
       and p.due_date between p_start and p_end
  ),
  agg as (
    select r.month, r.entradas, r.saidas,
           coalesce(sum(v.entrada), 0)::numeric(14,2) as entradas_previstas,
           coalesce(sum(v.saida), 0)::numeric(14,2)   as saidas_previstas
      from realizado r
      left join prev v on v.month = r.month
     group by r.month, r.entradas, r.saidas
  )
  select a.month, a.entradas, a.saidas,
         (a.entradas + a.entradas_previstas - a.saidas - a.saidas_previstas)::numeric(14,2) as saldo,
         sum(a.entradas + a.entradas_previstas - a.saidas - a.saidas_previstas)
           over (order by a.month)::numeric(14,2) as saldo_acumulado,
         a.entradas_previstas, a.saidas_previstas
    from agg a
   order by a.month;
$$;

-- ---------------------------------------------------------------------
-- DRE (regime de competência) — total positivo por grupo/categoria
-- Sem categoria: receber -> receita_bruta, pagar -> despesas_operacionais,
-- lançamentos avulsos -> conforme o tipo (entrada/saída).
-- ---------------------------------------------------------------------
create or replace function public.rpc_dre(
  p_start date, p_end date, p_company_id uuid default null)
returns table (month date, dre_group public.dre_group, category_name text, total numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  base as (
    select date_trunc('month', r.competence_date)::date as month,
           coalesce(c.dre_group, 'receita_bruta'::public.dre_group) as dre_group,
           coalesce(c.name, 'Sem categoria') as category_name,
           r.amount as total
      from public.accounts_receivable r
      join cid on r.company_id = cid.id
      left join public.categories c on c.id = r.category_id
     where r.competence_date between p_start and p_end
    union all
    select date_trunc('month', p.competence_date)::date,
           coalesce(c.dre_group, 'despesas_operacionais'::public.dre_group),
           coalesce(c.name, 'Sem categoria'),
           p.amount
      from public.accounts_payable p
      join cid on p.company_id = cid.id
      left join public.categories c on c.id = p.category_id
     where p.competence_date between p_start and p_end
    union all
    select date_trunc('month', t.transaction_date)::date,
           coalesce(c.dre_group, case when t.type = 'entrada' then 'receita_bruta'::public.dre_group
                                      else 'despesas_operacionais'::public.dre_group end),
           coalesce(c.name, 'Sem categoria'),
           t.amount
      from public.cash_transactions t
      join cid on t.company_id = cid.id
      left join public.categories c on c.id = t.category_id
     where t.transaction_date between p_start and p_end
  )
  select b.month, b.dre_group, b.category_name, sum(b.total)::numeric(14,2) as total
    from base b
   group by b.month, b.dre_group, b.category_name
   order by b.month, b.dre_group, b.category_name;
$$;

-- ---------------------------------------------------------------------
-- Resumo da DRE por mês (todos os meses do intervalo)
-- ---------------------------------------------------------------------
create or replace function public.rpc_dre_summary(
  p_start date, p_end date, p_company_id uuid default null)
returns table (month date, receita_bruta numeric, deducoes numeric, receita_liquida numeric,
               custos numeric, lucro_bruto numeric, despesas_operacionais numeric,
               resultado_operacional numeric, resultado_financeiro numeric,
               impostos numeric, resultado_liquido numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with months as (
    select gs::date as month
      from generate_series(date_trunc('month', p_start), date_trunc('month', p_end), interval '1 month') gs
  ),
  g as (
    select m.month,
      coalesce(sum(d.total) filter (where d.dre_group = 'receita_bruta'), 0)         as rb,
      coalesce(sum(d.total) filter (where d.dre_group = 'deducoes'), 0)              as ded,
      coalesce(sum(d.total) filter (where d.dre_group = 'custos'), 0)                as cus,
      coalesce(sum(d.total) filter (where d.dre_group = 'despesas_operacionais'), 0) as dop,
      coalesce(sum(d.total) filter (where d.dre_group = 'receitas_financeiras'), 0)  as rfin,
      coalesce(sum(d.total) filter (where d.dre_group = 'despesas_financeiras'), 0)  as dfin,
      coalesce(sum(d.total) filter (where d.dre_group = 'impostos'), 0)              as imp
    from months m
    left join public.rpc_dre(p_start, p_end, p_company_id) d on d.month = m.month
    group by m.month
  )
  select g.month,
         g.rb::numeric(14,2),
         g.ded::numeric(14,2),
         (g.rb - g.ded)::numeric(14,2)                                   as receita_liquida,
         g.cus::numeric(14,2),
         (g.rb - g.ded - g.cus)::numeric(14,2)                           as lucro_bruto,
         g.dop::numeric(14,2),
         (g.rb - g.ded - g.cus - g.dop)::numeric(14,2)                   as resultado_operacional,
         (g.rfin - g.dfin)::numeric(14,2)                                as resultado_financeiro,
         g.imp::numeric(14,2),
         (g.rb - g.ded - g.cus - g.dop + g.rfin - g.dfin - g.imp)::numeric(14,2) as resultado_liquido
    from g
   order by g.month;
$$;

-- ---------------------------------------------------------------------
-- DRE x Caixa
-- ---------------------------------------------------------------------
create or replace function public.rpc_dre_vs_cash(
  p_start date, p_end date, p_company_id uuid default null)
returns table (month date, resultado_dre numeric, saldo_caixa numeric, diferenca numeric)
language sql
stable
security invoker
set search_path = public
as $$
  select d.month,
         d.resultado_liquido                         as resultado_dre,
         c.saldo                                     as saldo_caixa,
         (d.resultado_liquido - c.saldo)::numeric(14,2) as diferenca
    from public.rpc_dre_summary(p_start, p_end, p_company_id) d
    join public.rpc_cash_flow(p_start, p_end, p_company_id) c on c.month = d.month
   order by d.month;
$$;

-- ---------------------------------------------------------------------
-- Dashboard da empresa
--   a_pagar_mes / a_receber_mes : valores pendentes com vencimento no mês corrente
--   vencidos_pagar / vencidos_receber : valores em aberto com vencimento < hoje
--   saldo_caixa_total : saldo realizado de todo o histórico (regime de caixa)
--   total_clientes : clientes (obras) ativos
--   qtd_vencidos_pagar / qtd_vencidos_receber : quantidades (extras)
-- ---------------------------------------------------------------------
create or replace function public.rpc_company_dashboard(p_company_id uuid default null)
returns json
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  mes as (
    select date_trunc('month', public.today_br())::date as ini,
           (date_trunc('month', public.today_br()) + interval '1 month - 1 day')::date as fim
  )
  select json_build_object(
    'a_pagar_mes', (select coalesce(sum(p.amount), 0) from public.accounts_payable p, cid, mes
                     where p.company_id = cid.id and p.paid_date is null
                       and p.due_date between mes.ini and mes.fim),
    'a_receber_mes', (select coalesce(sum(r.amount), 0) from public.accounts_receivable r, cid, mes
                       where r.company_id = cid.id and r.received_date is null
                         and r.due_date between mes.ini and mes.fim),
    'vencidos_pagar', (select coalesce(sum(p.amount), 0) from public.accounts_payable p, cid
                        where p.company_id = cid.id and p.paid_date is null
                          and p.due_date < public.today_br()),
    'vencidos_receber', (select coalesce(sum(r.amount), 0) from public.accounts_receivable r, cid
                          where r.company_id = cid.id and r.received_date is null
                            and r.due_date < public.today_br()),
    'qtd_vencidos_pagar', (select count(*) from public.accounts_payable p, cid
                            where p.company_id = cid.id and p.paid_date is null
                              and p.due_date < public.today_br()),
    'qtd_vencidos_receber', (select count(*) from public.accounts_receivable r, cid
                              where r.company_id = cid.id and r.received_date is null
                                and r.due_date < public.today_br()),
    'saldo_caixa_total', (
        (select coalesce(sum(coalesce(r.received_amount, r.amount)), 0) from public.accounts_receivable r, cid
          where r.company_id = cid.id and r.received_date is not null)
      - (select coalesce(sum(coalesce(p.paid_amount, p.amount)), 0) from public.accounts_payable p, cid
          where p.company_id = cid.id and p.paid_date is not null)
      + (select coalesce(sum(case when t.type = 'entrada' then t.amount else -t.amount end), 0)
           from public.cash_transactions t, cid where t.company_id = cid.id)),
    'total_clientes', (select count(*) from public.clients c, cid
                        where c.company_id = cid.id and c.active)
  );
$$;

-- ---------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------
revoke all on function public.report_company_id(uuid) from public;
revoke all on function public.rpc_cash_flow(date, date, uuid) from public;
revoke all on function public.rpc_cash_flow_projection(date, date, uuid) from public;
revoke all on function public.rpc_dre(date, date, uuid) from public;
revoke all on function public.rpc_dre_summary(date, date, uuid) from public;
revoke all on function public.rpc_dre_vs_cash(date, date, uuid) from public;
revoke all on function public.rpc_company_dashboard(uuid) from public;

grant execute on function public.report_company_id(uuid) to authenticated, service_role;
grant execute on function public.rpc_cash_flow(date, date, uuid) to authenticated, service_role;
grant execute on function public.rpc_cash_flow_projection(date, date, uuid) to authenticated, service_role;
grant execute on function public.rpc_dre(date, date, uuid) to authenticated, service_role;
grant execute on function public.rpc_dre_summary(date, date, uuid) to authenticated, service_role;
grant execute on function public.rpc_dre_vs_cash(date, date, uuid) to authenticated, service_role;
grant execute on function public.rpc_company_dashboard(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Endurecimento final de permissões (vale para todas as migrations)
-- No Supabase hospedado, as "default privileges" do schema public dão
-- EXECUTE em toda função nova DIRETAMENTE para anon e authenticated
-- ("revoke ... from public" não remove esses grants). Aqui:
--   * anon (visitante sem login) não executa nenhuma função do schema;
--   * funções de trigger não podem ser chamadas pela API por ninguém.
-- Tabelas e views já tiveram o acesso de anon revogado em cada migration.
-- ---------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           p.prorettype = 'pg_catalog.trigger'::regtype as is_trigger
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if f.is_trigger then
      execute format('revoke all on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;

-- TRUNCATE/REFERENCES/TRIGGER (também vindos das default privileges) não
-- são necessários para a API e o TRUNCATE ignoraria o RLS.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
