-- =====================================================================
-- Prumo — ATUALIZAÇÃO "Plano de contas" (conteúdo de supabase/migrations/0007_plano_de_contas.sql)
--
-- Rode UMA vez no SQL Editor do Supabase (banco que já tem a atualização
-- "Débito em conta"). Cole TUDO e clique em Run. Não apaga lançamentos:
-- cria as categorias/subcategorias em todas as empresas e move os
-- lançamentos das categorias antigas para as novas. Pode rodar de novo.
-- =====================================================================

-- =====================================================================
-- Prumo — 0007_plano_de_contas.sql
-- Plano de contas com CATEGORIAS e SUBCATEGORIAS (Contas a Pagar, DRE e
-- Fluxo de Caixa):
--   1 Operacionais   2 Administrativas   3 Marketing   4 Financeiros
--   5 Pessoal        6 Cto               7 Utilities   8 Terceiros
--
-- * categories ganha parent_id (subcategoria), code ("1", "1.1"...),
--   sort_order e active. Só 2 níveis. A subcategoria herda o tipo e o
--   grupo da DRE da categoria (pode ter grupo próprio: "Impostos" vai para
--   Deduções, "Tarifas Bancárias" para Despesas financeiras).
-- * Lançamentos apontam para a subcategoria (category_id); o texto
--   "subcategory" é preenchido com o nome dela.
-- * Empresas existentes recebem o plano; as categorias de despesa padrão
--   antigas são migradas (Aluguel -> Cto/Aluguel, Salários -> Pessoal/
--   Salário, Juros e tarifas -> Financeiros/Tarifas Bancárias, Impostos
--   sobre vendas e IRPJ/CSLL -> Financeiros/Impostos; Marketing vira a
--   categoria Marketing). Materiais e Mão de obra (custos de obra) e as
--   receitas continuam.
-- * rpc_dre devolve também a subcategoria; rpc_cash_flow_by_category é nova.
--
-- ADITIVA e re-executável. Não apaga lançamentos.
-- =====================================================================

alter table public.categories
  add column if not exists parent_id  uuid references public.categories (id) on delete cascade,
  add column if not exists code       text,
  add column if not exists sort_order integer not null default 0,
  add column if not exists active     boolean not null default true;

create index if not exists categories_parent_idx on public.categories (parent_id);

-- Subcategoria: mesma empresa e mesmo tipo da categoria; só 2 níveis;
-- grupo da DRE herdado quando não informado.
create or replace function public.categories_hierarchy()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare p public.categories;
begin
  if new.parent_id is null then
    return new;
  end if;
  select * into p from public.categories where id = new.parent_id;
  if p.id is null or p.company_id <> new.company_id then
    raise exception 'Categoria principal inválida para esta empresa' using errcode = '23503';
  end if;
  if p.parent_id is not null then
    raise exception 'Subcategoria não pode ter subcategorias' using errcode = '23514';
  end if;
  if new.id = new.parent_id then
    raise exception 'Categoria não pode ser subcategoria dela mesma' using errcode = '23514';
  end if;
  new.type := p.type;
  if tg_op = 'INSERT' and new.dre_group is null then
    new.dre_group := p.dre_group;
  end if;
  return new;
end;
$$;

-- dre_group continua NOT NULL; na inserção de subcategoria sem grupo o
-- default abaixo é trocado pelo da categoria (a coluna aceita null só
-- até o trigger rodar).
alter table public.categories alter column dre_group drop not null;

drop trigger if exists categories_hierarchy on public.categories;
create trigger categories_hierarchy
  before insert or update of parent_id, type, dre_group, company_id on public.categories
  for each row execute function public.categories_hierarchy();

create or replace function public.categories_require_group()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.dre_group is null then
    raise exception 'Informe o grupo da DRE' using errcode = '23502';
  end if;
  return new;
end;
$$;

-- roda depois de categories_hierarchy (ordem alfabética dos triggers)
drop trigger if exists categories_require_group on public.categories;
create trigger categories_require_group
  before insert or update on public.categories
  for each row execute function public.categories_require_group();

-- Categoria com subcategorias: o tipo muda junto (o grupo da DRE das
-- subcategorias que seguiam o da categoria também acompanha).
create or replace function public.categories_cascade_parent()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.parent_id is null and (new.type is distinct from old.type or new.dre_group is distinct from old.dre_group) then
    update public.categories
       set type = new.type,
           dre_group = case when dre_group = old.dre_group then new.dre_group else dre_group end
     where parent_id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists categories_cascade_parent on public.categories;
create trigger categories_cascade_parent
  after update of type, dre_group on public.categories
  for each row execute function public.categories_cascade_parent();

-- Nomes únicos por nível (ignora maiúsculas/acentos não — só caixa)
create unique index if not exists categories_unique_name
  on public.categories (company_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

-- ---------------------------------------------------------------------
-- Plano de contas padrão
-- ---------------------------------------------------------------------
create or replace function public.apply_category_plan(p_company_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  s record;
  v_parent uuid;
  v_child uuid;
  v_old uuid;
begin
  -- categorias (grupo da DRE de cada uma)
  for g in
    select * from (values
      ('1', 'Operacionais',    'despesas_operacionais'),
      ('2', 'Administrativas', 'despesas_operacionais'),
      ('3', 'Marketing',       'despesas_operacionais'),
      ('4', 'Financeiros',     'despesas_financeiras'),
      ('5', 'Pessoal',         'despesas_operacionais'),
      ('6', 'Cto',             'despesas_operacionais'),
      ('7', 'Utilities',       'despesas_operacionais'),
      ('8', 'Terceiros',       'despesas_operacionais')
    ) as t(code, name, grp)
  loop
    select id into v_parent from public.categories
     where company_id = p_company_id and parent_id is null and lower(name) = lower(g.name);
    if v_parent is null then
      insert into public.categories (company_id, name, type, dre_group, code, sort_order)
      values (p_company_id, g.name, 'despesa', g.grp::public.dre_group, g.code, g.code::int)
      returning id into v_parent;
    else
      update public.categories
         set code = g.code, sort_order = g.code::int, active = true, type = 'despesa', dre_group = g.grp::public.dre_group
       where id = v_parent;
    end if;
  end loop;

  -- subcategorias (grupo da DRE próprio quando diferente da categoria)
  for s in
    select * from (values
      ('1', '1.1', 'Manutenção',               null),
      ('1', '1.2', 'Limpeza e Descartáveis',   null),
      ('1', '1.3', 'Papelaria',                null),
      ('1', '1.4', 'Insumos de Cozinha',       null),
      ('1', '1.5', 'Aluguel de Impressora',    null),
      ('1', '1.6', 'Rastreamento Veículo',     null),
      ('2', '2.1', 'Pro Labore',               null),
      ('2', '2.2', 'Certificação',             null),
      ('2', '2.3', 'Domínio',                  null),
      ('2', '2.4', 'Anuidade Crea',            null),
      ('3', '3.1', 'Publicidade e Propaganda', null),
      ('4', '4.1', 'Tarifas Bancárias',        null),
      ('4', '4.2', 'Impostos',                 'deducoes'),
      ('5', '5.1', 'Salário',                  null),
      ('5', '5.2', '13º Terceiro',             null),
      ('5', '5.3', 'Ajuda de Custo',           null),
      ('5', '5.4', 'FGTS',                     null),
      ('5', '5.5', 'INSS',                     null),
      ('5', '5.6', 'Rescisão',                 null),
      ('6', '6.1', 'Aluguel',                  null),
      ('7', '7.1', 'Internet',                 null),
      ('7', '7.2', 'Plano Celular',            null),
      ('8', '8.1', 'Contabilidade',            null),
      ('8', '8.2', 'Assessoria de Advocacia',  null),
      ('8', '8.3', 'Prestador de Serviço',     null)
    ) as t(parent_code, code, name, grp)
  loop
    select id into v_parent from public.categories
     where company_id = p_company_id and parent_id is null and code = s.parent_code;
    select id into v_child from public.categories
     where company_id = p_company_id and parent_id = v_parent and lower(name) = lower(s.name);
    if v_child is null then
      insert into public.categories (company_id, parent_id, name, type, dre_group, code, sort_order)
      select p_company_id, v_parent, s.name, 'despesa',
             coalesce(s.grp::public.dre_group, p.dre_group), s.code, (split_part(s.code, '.', 2))::int
        from public.categories p where p.id = v_parent;
    else
      update public.categories c
         set code = s.code, sort_order = (split_part(s.code, '.', 2))::int, active = true,
             dre_group = coalesce(s.grp::public.dre_group, p.dre_group)
        from public.categories p
       where c.id = v_child and p.id = v_parent;
    end if;
  end loop;

  -- categorias de despesa padrão antigas -> plano novo (lançamentos remapeados)
  for s in
    select * from (values
      ('Aluguel',               '6.1'),
      ('Salários',              '5.1'),
      ('Juros e tarifas',       '4.1'),
      ('Impostos sobre vendas', '4.2'),
      ('IRPJ/CSLL',             '4.2')
    ) as t(old_name, new_code)
  loop
    select id into v_old from public.categories
     where company_id = p_company_id and parent_id is null and name = s.old_name
       and not exists (select 1 from public.categories ch where ch.parent_id = categories.id);
    continue when v_old is null;
    select id into v_child from public.categories
     where company_id = p_company_id and parent_id is not null and code = s.new_code;
    update public.accounts_payable    set category_id = v_child where category_id = v_old;
    update public.accounts_receivable set category_id = v_child where category_id = v_old;
    update public.cash_transactions   set category_id = v_child where category_id = v_old;
    delete from public.categories where id = v_old;
  end loop;

  -- Custos de obra e receitas: só a ordem (sem código)
  update public.categories set sort_order = 100
   where company_id = p_company_id and parent_id is null and code is null;
end;
$$;

revoke all on function public.apply_category_plan(uuid) from public, anon, authenticated;
grant execute on function public.apply_category_plan(uuid) to service_role;

-- Empresas novas: receitas + custos de obra + plano de contas
create or replace function public.create_default_categories()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.categories (company_id, name, type, dre_group, sort_order)
  values
    (new.id, 'Vendas',      'receita', 'receita_bruta',        100),
    (new.id, 'Serviços',    'receita', 'receita_bruta',        100),
    (new.id, 'Materiais',   'despesa', 'custos',               100),
    (new.id, 'Mão de obra', 'despesa', 'custos',               100),
    (new.id, 'Rendimentos', 'receita', 'receitas_financeiras', 100);
  perform public.apply_category_plan(new.id);
  return new;
end;
$$;

-- Subcategoria escolhida => texto "subcategory" do lançamento
create or replace function public.fill_subcategory_from_category()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_name text;
begin
  if new.category_id is not null then
    select name into v_name from public.categories where id = new.category_id and parent_id is not null;
    if v_name is not null then
      new.subcategory := v_name;
    elsif tg_op = 'UPDATE' and new.category_id is distinct from old.category_id
          and exists (select 1 from public.categories where id = old.category_id and parent_id is not null)
          and new.subcategory is not distinct from old.subcategory then
      new.subcategory := null;  -- saiu de uma subcategoria do plano
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists accounts_payable_fill_subcategory on public.accounts_payable;
create trigger accounts_payable_fill_subcategory
  before insert or update of category_id, subcategory on public.accounts_payable
  for each row execute function public.fill_subcategory_from_category();
drop trigger if exists accounts_receivable_fill_subcategory on public.accounts_receivable;
create trigger accounts_receivable_fill_subcategory
  before insert or update of category_id, subcategory on public.accounts_receivable
  for each row execute function public.fill_subcategory_from_category();
drop trigger if exists cash_transactions_fill_subcategory on public.cash_transactions;
create trigger cash_transactions_fill_subcategory
  before insert or update of category_id, subcategory on public.cash_transactions
  for each row execute function public.fill_subcategory_from_category();

-- aplica o plano em todas as empresas (lançamentos das categorias antigas
-- são remapeados antes; o texto da subcategoria é preenchido abaixo)
do $$
declare c record;
begin
  for c in select id from public.companies loop
    perform public.apply_category_plan(c.id);
  end loop;
end $$;

update public.accounts_payable a set subcategory = c.name
  from public.categories c where c.id = a.category_id and c.parent_id is not null and a.subcategory is distinct from c.name;
update public.accounts_receivable a set subcategory = c.name
  from public.categories c where c.id = a.category_id and c.parent_id is not null and a.subcategory is distinct from c.name;
update public.cash_transactions a set subcategory = c.name
  from public.categories c where c.id = a.category_id and c.parent_id is not null and a.subcategory is distinct from c.name;

-- ---------------------------------------------------------------------
-- DRE: categoria principal + subcategoria
-- ---------------------------------------------------------------------
drop function if exists public.rpc_dre(date, date, uuid, uuid);

create or replace function public.rpc_dre(
  p_start date, p_end date, p_company_id uuid default null, p_business_unit_id uuid default null)
returns table (month date, dre_group public.dre_group, category_name text, total numeric,
               subcategory_name text, category_order text)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  base as (
    select date_trunc('month', r.competence_date)::date as month,
           coalesce(c.dre_group, 'receita_bruta'::public.dre_group) as dre_group,
           r.category_id, r.amount as total
      from public.accounts_receivable r
      join cid on r.company_id = cid.id
      left join public.categories c on c.id = r.category_id
     where r.competence_date between p_start and p_end
       and (p_business_unit_id is null or r.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', p.competence_date)::date,
           coalesce(c.dre_group, 'despesas_operacionais'::public.dre_group),
           p.category_id, p.amount
      from public.accounts_payable p
      join cid on p.company_id = cid.id
      left join public.categories c on c.id = p.category_id
     where p.competence_date between p_start and p_end
       and (p_business_unit_id is null or p.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', t.transaction_date)::date,
           coalesce(c.dre_group, case when t.type = 'entrada' then 'receita_bruta'::public.dre_group
                                      else 'despesas_operacionais'::public.dre_group end),
           t.category_id, t.amount
      from public.cash_transactions t
      join cid on t.company_id = cid.id
      left join public.categories c on c.id = t.category_id
     where t.transaction_date between p_start and p_end
       and (p_business_unit_id is null or t.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
  ),
  named as (
    select b.month, b.dre_group, b.total,
           coalesce(pc.name, c.name, 'Sem categoria') as category_name,
           case when pc.id is not null then c.name end as subcategory_name,
           lpad(coalesce(coalesce(pc.sort_order, c.sort_order), 999)::text, 4, '0') || ' ' ||
             coalesce(pc.name, c.name, 'zzz') as category_order
      from base b
      left join public.categories c  on c.id = b.category_id
      left join public.categories pc on pc.id = c.parent_id
  )
  select n.month, n.dre_group, n.category_name, sum(n.total)::numeric(14,2) as total,
         n.subcategory_name, n.category_order
    from named n
   group by n.month, n.dre_group, n.category_name, n.subcategory_name, n.category_order
   order by n.month, n.dre_group, n.category_order, n.subcategory_name nulls first;
$$;

-- ---------------------------------------------------------------------
-- Fluxo de caixa realizado por categoria / subcategoria
-- ---------------------------------------------------------------------
create or replace function public.rpc_cash_flow_by_category(
  p_start date, p_end date, p_company_id uuid default null, p_business_unit_id uuid default null)
returns table (month date, tipo text, category_name text, subcategory_name text, category_order text, total numeric)
language sql
stable
security invoker
set search_path = public
as $$
  with cid as (select public.report_company_id(p_company_id) as id),
  mov as (
    select date_trunc('month', r.received_date)::date as month, 'entrada'::text as tipo,
           r.category_id, coalesce(r.received_amount, r.amount) as total
      from public.accounts_receivable r, cid
     where r.company_id = cid.id and r.received_date is not null
       and r.received_date between p_start and p_end
       and (p_business_unit_id is null or r.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', p.paid_date)::date, 'saida', p.category_id, coalesce(p.paid_amount, p.amount)
      from public.accounts_payable p, cid
     where p.company_id = cid.id and p.paid_date is not null
       and p.paid_date between p_start and p_end
       and (p_business_unit_id is null or p.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
    union all
    select date_trunc('month', t.transaction_date)::date, t.type::text, t.category_id, t.amount
      from public.cash_transactions t, cid
     where t.company_id = cid.id
       and t.transaction_date between p_start and p_end
       and (p_business_unit_id is null or t.business_unit_id is not distinct from nullif(p_business_unit_id, '00000000-0000-0000-0000-000000000000'::uuid))
  )
  select m.month, m.tipo,
         coalesce(pc.name, c.name, 'Sem categoria') as category_name,
         case when pc.id is not null then c.name end as subcategory_name,
         lpad(coalesce(coalesce(pc.sort_order, c.sort_order), 999)::text, 4, '0') || ' ' ||
           coalesce(pc.name, c.name, 'zzz') as category_order,
         sum(m.total)::numeric(14,2) as total
    from mov m
    left join public.categories c  on c.id = m.category_id
    left join public.categories pc on pc.id = c.parent_id
   group by 1, 2, 3, 4, 5
   order by 1, 2, 5, 4 nulls first;
$$;

grant execute on function public.rpc_dre(date, date, uuid, uuid) to authenticated, service_role;
grant execute on function public.rpc_cash_flow_by_category(date, date, uuid, uuid) to authenticated, service_role;

-- Endurecimento (mesmo padrão de 0004/0005)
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
grant execute on function public.rpc_dre(date, date, uuid, uuid) to authenticated, service_role;
grant execute on function public.rpc_cash_flow_by_category(date, date, uuid, uuid) to authenticated, service_role;

revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

notify pgrst, 'reload schema';
