-- =====================================================================
-- Prumo — j1_unidades.sql (OPCIONAL)
--
-- Cria as unidades de negócio da J1 na empresa escolhida:
--   * "J1 Engenharia"  (descrição "Projetos")
--   * "J1 Arquitetura" (descrição "Obras")
-- e, se quiser, atribui a unidade "J1 Arquitetura" às obras (clients) que
-- ainda estão sem unidade.
--
-- Pré-requisito: migrations 0001..0005 aplicadas (atualizar_v2.sql).
-- Como usar: cole no SQL Editor do Supabase, ajuste as variáveis abaixo e
-- execute. Pode rodar quantas vezes quiser (idempotente): nada é duplicado
-- e nenhuma unidade já atribuída é alterada.
-- As unidades também podem ser criadas pela tela Cadastros → Configurações.
-- =====================================================================

do $$
declare
  -- >>> AJUSTE AQUI <<<
  -- Nome (ou parte do nome) da empresa, sem diferenciar maiúsculas/minúsculas.
  v_nome_empresa      text    := 'J1';
  -- true = obras (clients) sem unidade passam a ser da "J1 Arquitetura"
  v_atribuir_obras    boolean := true;
  -- -------------------------------------------------------------------
  v_qtd        int;
  v_company    uuid;
  v_nome       text;
  v_arq        uuid;
  v_obras      int;
begin
  select count(*) into v_qtd
    from public.companies where name ilike '%' || v_nome_empresa || '%';

  if v_qtd = 0 then
    raise exception 'Nenhuma empresa com "%" no nome. Ajuste v_nome_empresa no topo do script.', v_nome_empresa;
  elsif v_qtd > 1 then
    raise exception 'Mais de uma empresa com "%" no nome (%). Use um trecho mais específico em v_nome_empresa.',
      v_nome_empresa,
      (select string_agg(name, ', ' order by name) from public.companies where name ilike '%' || v_nome_empresa || '%');
  end if;

  select id, name into v_company, v_nome
    from public.companies where name ilike '%' || v_nome_empresa || '%';

  -- Unidades (unique(company_id, name) => não duplica)
  insert into public.business_units (company_id, name, description, color)
  values (v_company, 'J1 Engenharia',  'Projetos', '#009D71'),
         (v_company, 'J1 Arquitetura', 'Obras',    '#FFC72C')
  on conflict (company_id, name) do nothing;

  select id into v_arq
    from public.business_units where company_id = v_company and name = 'J1 Arquitetura';

  -- Obras sem unidade => J1 Arquitetura (o centro de custo da obra acompanha)
  v_obras := 0;
  if v_atribuir_obras then
    update public.clients
       set business_unit_id = v_arq
     where company_id = v_company and business_unit_id is null;
    get diagnostics v_obras = row_count;
  end if;

  raise notice 'Empresa "%": unidades J1 Engenharia / J1 Arquitetura prontas; % obra(s) atribuída(s) à J1 Arquitetura.',
    v_nome, v_obras;
end $$;

-- Conferência (opcional):
-- select c.name as empresa, u.name as unidade, u.description,
--        (select count(*) from public.clients cl where cl.business_unit_id = u.id) as obras
--   from public.business_units u join public.companies c on c.id = u.company_id
--  order by 1, 2;
