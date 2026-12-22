-- =====================================================================
-- Prumo — ATUALIZAÇÃO "Tipo do cliente: Projeto ou Obra" (conteúdo de supabase/migrations/0011_tipo_cliente.sql)
--
-- Rode UMA vez no SQL Editor do Supabase (banco que já tem a atualização
-- "Estrelas dos fornecedores"). Cole TUDO e clique em Run. Não apaga
-- dados. Pode rodar de novo sem problema.
-- =====================================================================

-- =====================================================================
-- Prumo — 0011_tipo_cliente.sql
-- Tipo do cliente: PROJETO (J1 Arquitetura, sem caixa) ou OBRA
-- (J1 Engenharia, entra direto na Caixa da Obra).
-- * clients.kind ('projeto' | 'obra'); clientes existentes ficam como 'obra'
--   (já estão na Caixa da Obra).
-- * clients_view ganha a coluna kind (no fim).
-- ADITIVA e re-executável. Não apaga dados.
-- =====================================================================

alter table public.clients
  add column if not exists kind text not null default 'obra';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_kind_chk') then
    alter table public.clients
      add constraint clients_kind_chk check (kind in ('projeto', 'obra'));
  end if;
end $$;

create index if not exists clients_kind_idx on public.clients (company_id, kind);

create or replace view public.clients_view
with (security_invoker = on) as
select
  c.id, c.company_id, c.name, c.document, c.email, c.phone, c.address,
  c.notes, c.active, c.created_at,
  coalesce(ce.total_entradas, 0)::numeric(14,2) as total_entradas,
  coalesce(ce.total_saidas, 0)::numeric(14,2)   as total_saidas,
  (coalesce(ce.total_entradas, 0) - coalesce(ce.total_saidas, 0))::numeric(14,2) as saldo,
  coalesce(bi.total_orcado, 0)::numeric(14,2)   as total_orcado,
  coalesce(bi.total_comprado, 0)::numeric(14,2) as total_comprado,
  c.status, c.obra_name, c.start_date, c.end_date, c.cash_number, c.business_unit_id,
  bu.name as business_unit_name,
  coalesce(j1.total, 0)::numeric(14,2) as custos_j1,
  (coalesce(ce.total_saidas, 0) + coalesce(j1.total, 0))::numeric(14,2) as custo_total_obra,
  c.kind
from public.clients c
left join public.business_units bu on bu.id = c.business_unit_id
left join lateral (
  select sum(e.amount) filter (where e.type = 'entrada') as total_entradas,
         sum(e.amount) filter (where e.type = 'saida')   as total_saidas
    from public.client_cash_entries e
   where e.client_id = c.id
) ce on true
left join lateral (
  select sum(b.total) filter (where b.status <> 'cancelado') as total_orcado,
         sum(b.total) filter (where b.status = 'comprado')   as total_comprado
    from public.budget_items b
   where b.client_id = c.id
) bi on true
left join lateral (
  select sum(v.amount) as total
    from (
      select p.amount
        from public.accounts_payable p
        join public.cost_centers cc on cc.id = p.cost_center_id
       where cc.client_id = c.id and cc.kind = 'obra'
      union all
      select t.amount
        from public.cash_transactions t
        join public.cost_centers cc on cc.id = t.cost_center_id
       where cc.client_id = c.id and cc.kind = 'obra' and t.type = 'saida'
    ) v
) j1 on true;

grant select on public.clients_view to authenticated;
grant all on public.clients_view to service_role;
revoke all on public.clients_view from anon;

notify pgrst, 'reload schema';
