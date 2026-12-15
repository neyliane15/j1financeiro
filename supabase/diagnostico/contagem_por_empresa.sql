-- Prumo — diagnóstico (SOMENTE LEITURA: não altera nada).
-- Cole no SQL Editor do Supabase e clique em Run.
-- Mostra, para cada empresa, quantos registros existem em cada parte do sistema.
select
  c.name                                                         as empresa,
  c.active                                                       as ativa,
  (select count(*) from public.profiles p            where p.company_id = c.id) as usuarios,
  (select count(*) from public.accounts_payable x    where x.company_id = c.id) as contas_pagar,
  (select count(*) from public.accounts_receivable x where x.company_id = c.id) as contas_receber,
  (select count(*) from public.cash_transactions x   where x.company_id = c.id) as avulsos,
  (select count(*) from public.clients x             where x.company_id = c.id) as clientes,
  (select count(*) from public.client_cash_entries x where x.company_id = c.id) as lancamentos_caixinha,
  (select count(*) from public.budget_items x        where x.company_id = c.id) as itens_orcamento,
  (select count(*) from public.business_units x      where x.company_id = c.id) as unidades,
  (select count(*) from public.cost_centers x        where x.company_id = c.id) as centros_custo
from public.companies c
order by c.name;
