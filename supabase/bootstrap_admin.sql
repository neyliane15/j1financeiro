-- =====================================================================
-- J1 Financeiro — bootstrap do primeiro administrador
--
-- Passo a passo:
--   1. Aplique as migrations (supabase/migrations/*.sql).
--   2. No painel do Supabase: Authentication > Users > "Add user" >
--      "Create new user". Informe e-mail e senha e marque
--      "Auto Confirm User".
--   3. Troque o e-mail abaixo pelo e-mail desse usuário e rode este
--      script no SQL Editor (roda como postgres, por isso pode alterar
--      o role — usuários comuns são bloqueados pelo trigger).
--   4. Faça login no app: o admin é direcionado para /admin/empresas,
--      onde cria empresas e seus usuários (Edge Function admin-users).
--
-- Recomendado: desabilitar cadastro público em
-- Authentication > Providers > Email ("Allow new users to sign up" off).
-- =====================================================================

do $$
declare
  v_email text := 'admin@exemplo.com.br';   -- <<< ALTERE AQUI
  v_user  auth.users%rowtype;
begin
  select * into v_user from auth.users where lower(email) = lower(v_email);
  if not found then
    raise exception 'Usuário % não encontrado em auth.users. Crie-o em Authentication > Users.', v_email;
  end if;

  -- cria o profile caso o usuário tenha sido criado antes das migrations
  insert into public.profiles (id, email, full_name, role, company_id, active)
  values (
    v_user.id,
    v_user.email,
    coalesce(v_user.raw_user_meta_data ->> 'full_name', 'Administrador'),
    'admin',
    null,
    true
  )
  on conflict (id) do update
    set role = 'admin',
        company_id = null,
        full_name = coalesce(public.profiles.full_name, excluded.full_name),
        active = true;

  raise notice 'Usuário % promovido a admin.', v_email;
end $$;

select id, email, full_name, role, active from public.profiles where role = 'admin';
