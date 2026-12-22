-- Testes de 0011_tipo_cliente.sql
\set ON_ERROR_STOP 1
begin;
insert into public.companies (id, name) values ('b0000000-0000-0000-0000-00000000000b', 'Tipo B');
insert into public.clients (id, company_id, name) values
  ('b1000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-00000000000b', 'Cliente sem tipo');
insert into public.clients (id, company_id, name, kind) values
  ('b1000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-00000000000b', 'Cliente projeto', 'projeto');
do $$
begin
  assert (select kind from public.clients where id = 'b1000000-0000-0000-0000-000000000001') = 'obra', 'padrão = obra';
  assert (select kind from public.clients_view where id = 'b1000000-0000-0000-0000-000000000002') = 'projeto', 'view expõe kind';
  begin
    update public.clients set kind = 'outro' where id = 'b1000000-0000-0000-0000-000000000001';
    raise exception 'tipo inválido deveria falhar';
  exception when check_violation then null;
  end;
end $$;
rollback;
