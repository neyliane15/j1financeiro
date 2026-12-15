-- =====================================================================
-- Prumo — j1_engenharia_arquitetura.sql
--
-- Para a empresa "J1 Engenharia e Arquitetura":
--   1) cria as unidades de negócio
--        * "J1 Engenharia"  — Projetos
--        * "J1 Arquitetura" — Obras
--      e liga as obras (clientes) que estiverem sem unidade à "J1 Arquitetura";
--   2) garante que os usuários Herica e Jone estejam vinculados a essa empresa.
--
-- Unidades pertencem à EMPRESA: todo usuário vinculado a ela (Herica, Jone e
-- os próximos cadastrados pela tela Admin nessa empresa) vê automaticamente
-- J1 Engenharia e J1 Arquitetura. Não há configuração por usuário.
--
-- Como usar: SQL Editor do Supabase → New query → cole tudo → Run.
-- Pode rodar mais de uma vez: nada é duplicado. Leia as mensagens (NOTICE)
-- e a tabela de conferência no final.
-- Pré-requisito: atualizar_v2.sql já aplicado.
-- =====================================================================

do $$
declare
  -- >>> AJUSTE SE PRECISAR <<<
  v_nome_empresa text   := 'J1 Engenharia e Arquitetura';  -- nome exato da empresa (maiúsc./minúsc. não importam)
  v_usuarios     text[] := array['herica', 'jone'];        -- início do nome ou do e-mail dos usuários (sem acento)
  -- -------------------------------------------------------------------
  c_de   constant text := 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ';
  c_para constant text := 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC';
  v_qtd     int;
  v_company uuid;
  v_arq     uuid;
  v_obras   int;
  v_nome    text;
  v_prof    record;
  v_achados int;
begin
  -- Empresa ------------------------------------------------------------
  select count(*) into v_qtd from public.companies
   where lower(trim(name)) = lower(trim(v_nome_empresa));
  if v_qtd = 0 then
    raise exception 'Empresa "%" não encontrada. Confira o nome em Admin → Empresas e ajuste v_nome_empresa.', v_nome_empresa;
  elsif v_qtd > 1 then
    raise exception 'Existem % empresas chamadas "%". Renomeie uma delas em Admin antes de rodar.', v_qtd, v_nome_empresa;
  end if;
  select id into v_company from public.companies where lower(trim(name)) = lower(trim(v_nome_empresa));

  -- 1) Unidades ------------------------------------------------------------
  insert into public.business_units (company_id, name, description, color)
  values (v_company, 'J1 Engenharia',  'Projetos', '#009D71'),
         (v_company, 'J1 Arquitetura', 'Obras',    '#FFC72C')
  on conflict (company_id, name) do update
     set description = excluded.description, active = true;

  select id into v_arq from public.business_units
   where company_id = v_company and name = 'J1 Arquitetura';

  update public.clients set business_unit_id = v_arq
   where company_id = v_company and business_unit_id is null;
  get diagnostics v_obras = row_count;

  raise notice 'Unidades J1 Engenharia (Projetos) e J1 Arquitetura (Obras) prontas; % obra(s) ligada(s) à J1 Arquitetura.', v_obras;

  -- 2) Usuários --------------------------------------------------------------
  foreach v_nome in array v_usuarios loop
    select count(*) into v_achados from public.profiles p
     where p.role <> 'admin'
       and (lower(translate(coalesce(p.full_name, ''), c_de, c_para)) like v_nome || '%'
            or lower(coalesce(p.email, '')) like v_nome || '%');

    if v_achados = 0 then
      raise notice 'Usuário "%": NÃO encontrado. Cadastre-o em Admin → Empresas → % → Adicionar usuário.', v_nome, v_nome_empresa;
    elsif v_achados > 1 then
      raise notice 'Usuário "%": % cadastros parecidos — nada alterado. Veja a tabela de conferência e vincule pela tela Admin.', v_nome, v_achados;
    else
      select p.id, p.full_name, p.email, p.company_id into v_prof from public.profiles p
       where p.role <> 'admin'
         and (lower(translate(coalesce(p.full_name, ''), c_de, c_para)) like v_nome || '%'
              or lower(coalesce(p.email, '')) like v_nome || '%');
      if v_prof.company_id is distinct from v_company then
        update public.profiles set company_id = v_company, active = true where id = v_prof.id;
        raise notice 'Usuário "%" (%) vinculado à empresa %.', coalesce(v_prof.full_name, ''), v_prof.email, v_nome_empresa;
      else
        raise notice 'Usuário "%" (%) já estava na empresa %. OK.', coalesce(v_prof.full_name, ''), v_prof.email, v_nome_empresa;
      end if;
    end if;
  end loop;
end $$;

-- Conferência: unidades e usuários da empresa ------------------------------
select 'unidade' as tipo, u.name as nome, u.description as detalhe, u.active as ativo
  from public.business_units u join public.companies c on c.id = u.company_id
 where lower(trim(c.name)) = lower(trim('J1 Engenharia e Arquitetura'))
union all
select 'usuário', coalesce(p.full_name, p.email), p.email || ' · ' || p.role::text, p.active
  from public.profiles p join public.companies c on c.id = p.company_id
 where lower(trim(c.name)) = lower(trim('J1 Engenharia e Arquitetura'))
order by 1 desc, 2;
