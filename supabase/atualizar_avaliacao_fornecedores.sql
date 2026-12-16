-- =====================================================================
-- Prumo — ATUALIZAÇÃO "Estrelas dos fornecedores" (conteúdo de supabase/migrations/0010_avaliacao_fornecedores.sql)
--
-- Rode UMA vez no SQL Editor do Supabase (banco que já tem a atualização
-- "Caixa da Obra: entradas em parcelas"). Cole TUDO e clique em Run. Não apaga
-- dados. Pode rodar de novo sem problema.
-- =====================================================================

-- =====================================================================
-- Prumo — 0010_avaliacao_fornecedores.sql
-- Avaliação (1 a 5 estrelas) dos cadastros (fornecedores, prestadores,
-- colaboradores), para o ranking de compras.
-- ADITIVA e re-executável. Não apaga dados.
-- =====================================================================

alter table public.parties
  add column if not exists rating smallint;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'parties_rating_chk') then
    alter table public.parties
      add constraint parties_rating_chk check (rating is null or rating between 1 and 5);
  end if;
end $$;

notify pgrst, 'reload schema';
