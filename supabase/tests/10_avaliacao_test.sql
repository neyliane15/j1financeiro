-- Testes de 0010_avaliacao_fornecedores.sql
\set ON_ERROR_STOP 1
begin;
insert into public.companies (id, name) values ('a0000000-0000-0000-0000-00000000000a', 'Aval A');
insert into public.parties (id, company_id, type, name, rating) values
  ('a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-00000000000a', 'fornecedor', 'Loja 5', 5);
do $$
begin
  assert (select rating from public.parties where id = 'a1000000-0000-0000-0000-000000000001') = 5;
  begin
    update public.parties set rating = 6 where id = 'a1000000-0000-0000-0000-000000000001';
    raise exception 'nota 6 deveria falhar';
  exception when check_violation then null;
  end;
  update public.parties set rating = null where id = 'a1000000-0000-0000-0000-000000000001';
end $$;
rollback;
