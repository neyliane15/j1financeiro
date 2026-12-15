-- =====================================================================
-- Prumo — seed.sql (dados de demonstração, V2) — Backend agente B
--
-- Rodar DEPOIS das migrations 0001..0005 (instalar_tudo.sql ou
-- atualizar_v2.sql já aplicados).
--
-- Cria a empresa "J1 Construções Demo" (id fixo abaixo) com:
--   * unidades de negócio "J1 Engenharia" (Projetos) e "J1 Arquitetura" (Obras);
--   * contas bancárias "Itaú PJ" e "Inter PJ" com saldo inicial;
--   * cadastros: fornecedores do ramo, colaboradores e prestadores;
--   * contas a pagar/receber distribuídas entre as unidades, com fornecedor,
--     centro de custo e conta bancária — algumas vencendo HOJE, atrasadas e
--     nos próximos 7 dias (relativas a public.today_br());
--   * mão de obra própria e terceirizados pagos pela J1 com o centro de custo
--     da obra (compõem o custo da obra sem abater a caixinha do cliente);
--   * obra "BRJ PARTICIPAÇÕES LTDA" / "CAMBOINHAS" (início 17/11/2025,
--     caixa nº 001) com a caixinha reproduzindo a planilha RESUMO DE CAIXA DE
--     OBRA, + 3 obras: em andamento, concluída e inativa; itens de orçamento;
--   * extrato bancário importado (linhas que casam com pagamentos/recebimentos
--     e linhas sem par, algumas já conciliadas) e transferência entre contas.
-- Fora a caixinha da BRJ (datas fixas da planilha), as datas são relativas a
-- public.today_br() (últimos 6 meses + próximos 2), então o seed fica "atual".
--
-- O seed NÃO cria usuários de autenticação. Para acessar os dados:
--   1) crie um usuário (Supabase Auth / Edge Function admin-users);
--   2) associe-o à empresa demo:
--        update public.profiles
--           set company_id = '00000000-0000-4000-8000-00000000d3e0',
--               role = 'company_admin'
--         where email = 'seu-email@exemplo.com';
--   (Ou, como admin, use p_company_id nos relatórios.)
--
-- Re-executável: apaga a empresa demo (cascade) e recria.
-- =====================================================================

delete from public.companies where id = '00000000-0000-4000-8000-00000000d3e0';

insert into public.companies (id, name, document, email, phone)
values ('00000000-0000-4000-8000-00000000d3e0', 'J1 Construções Demo',
        '12.345.678/0001-90', 'financeiro@j1construcoes.demo', '(11) 4002-8922');
-- (categorias padrão e centros "Administrativo"/"Comercial" vêm dos triggers de companies)

do $$
declare
  c    constant uuid := '00000000-0000-4000-8000-00000000d3e0';
  hoje constant date := public.today_br();
  m0   constant date := date_trunc('month', public.today_br())::date;  -- 1º dia do mês corrente
  -- unidades
  u_eng constant uuid := '00000000-0000-4000-8000-0000000b0e01';  -- J1 Engenharia (Projetos)
  u_arq constant uuid := '00000000-0000-4000-8000-0000000b0e02';  -- J1 Arquitetura (Obras)
  -- contas bancárias
  bk_itau  constant uuid := '00000000-0000-4000-8000-0000000ba001';
  bk_inter constant uuid := '00000000-0000-4000-8000-0000000ba002';
  -- obras
  cl1 constant uuid := '00000000-0000-4000-8000-0000000c1e01';  -- Residencial Jardins (em andamento)
  cl2 constant uuid := '00000000-0000-4000-8000-0000000c1e02';  -- Edifício Aurora (concluída)
  cl3 constant uuid := '00000000-0000-4000-8000-0000000c1e03';  -- Casa do Lago (inativa)
  cl4 constant uuid := '00000000-0000-4000-8000-0000000c1e04';  -- BRJ PARTICIPAÇÕES / CAMBOINHAS (ativa)
  -- extrato
  lote constant uuid := '00000000-0000-4000-8000-0000000e0001';
  cc_adm uuid; cc_com uuid; cc_o1 uuid; cc_o2 uuid; cc_o3 uuid; cc_o4 uuid;
  r record;
  v_due  date;
  v_paid date;
  v_unit uuid;
  v_bank uuid;
  v_cc   uuid;
  v_got  text;
  v_exp  text;
  n      int := 0;
begin
  -- -------------------------------------------------------------------
  -- Unidades de negócio
  -- -------------------------------------------------------------------
  insert into public.business_units (id, company_id, name, description, color) values
    (u_eng, c, 'J1 Engenharia',  'Projetos', '#009D71'),
    (u_arq, c, 'J1 Arquitetura', 'Obras',    '#FFC72C');

  -- -------------------------------------------------------------------
  -- Contas bancárias (saldo inicial na data de início do extrato importado,
  -- hoje − 45 dias: assim a diferença sistema × extrato são só as linhas sem par)
  -- -------------------------------------------------------------------
  insert into public.bank_accounts
    (id, company_id, business_unit_id, name, bank_name, agency, account_number, pix_key,
     initial_balance, initial_balance_date) values
    (bk_itau,  c, u_eng, 'Itaú PJ',  'Itaú Unibanco', '0912', '45871-3', '12.345.678/0001-90',
     185000.00, hoje - 45),
    (bk_inter, c, u_arq, 'Inter PJ', 'Banco Inter',   '0001', '2203418-7', 'financeiro@j1construcoes.demo',
      92000.00, hoje - 45);

  -- -------------------------------------------------------------------
  -- Cadastros
  -- -------------------------------------------------------------------
  insert into public.parties (company_id, type, name, document, phone, pix_key, role, notes)
  select c, t, n_, d, p, k, ro, nt
    from (values
      ('fornecedor',  'SILFERRO',             '11.222.333/0001-01', '(21) 2611-1000', '11.222.333/0001-01', null,                'Ferro, arame e pregos'),
      ('fornecedor',  'CAZZAMAR',             '22.333.444/0001-02', '(21) 2612-2000', null,                 null,                'Material bruto (cimento, ferramentas)'),
      ('fornecedor',  'MARRUAN',              '33.444.555/0001-03', '(21) 2613-3000', null,                 null,                'Madeireira'),
      ('fornecedor',  'FABIO MINERAIS',       '44.555.666/0001-04', '(21) 99876-4000', 'fabiominerais@pix.demo', null,         'Areia e brita'),
      ('fornecedor',  'ELETRO CERQUEIRA',     '55.666.777/0001-05', '(21) 2615-5000', null,                 null,                'Material elétrico e diversos'),
      ('fornecedor',  'HACHID DESCARTÁVEL',   '66.777.888/0001-06', '(21) 2616-6000', null,                 null,                'Descartáveis e EPI'),
      ('fornecedor',  'KATIA LAJE',           '77.888.999/0001-07', '(21) 99777-7000', '(21) 99777-7000',   null,                'Laje pré-moldada'),
      ('fornecedor',  'ELETRO PIRATININGA',   '88.999.000/0001-08', '(21) 2618-8000', null,                 null,                'Impermeabilizantes e elétrica'),
      ('colaborador', 'JOÃO BATISTA',         '123.456.789-01',     '(21) 98111-0001', '123.456.789-01',    'Pedreiro',          null),
      ('colaborador', 'MARCOS ALVES',         '234.567.890-12',     '(21) 98111-0002', '234.567.890-12',    'Mestre de obras',   null),
      ('colaborador', 'ANTÔNIO SOUZA',        '345.678.901-23',     '(21) 98111-0003', null,                'Servente',          null),
      ('prestador',   'FELIPE',               '456.789.012-34',     '(21) 98222-0001', '(21) 98222-0001',   'Eletricista',       'Ligação de energia e instalações'),
      ('prestador',   'RENATO HIDRÁULICA',    '567.890.123-45',     '(21) 98222-0002', null,                'Encanador',         null),
      ('prestador',   'PINTURAS LIMA',        '12.987.654/0001-10', '(21) 98222-0003', null,                'Pintura',           null)
    ) as t(t, n_, d, p, k, ro, nt);

  -- -------------------------------------------------------------------
  -- Clientes / obras (o trigger cria o centro de custo "Obra – ...")
  -- -------------------------------------------------------------------
  insert into public.clients
    (id, company_id, name, document, email, phone, address, notes, status, obra_name, start_date, end_date,
     cash_number, business_unit_id) values
    (cl4, c, 'BRJ PARTICIPAÇÕES LTDA', '45.678.901/0001-23', 'contato@brj.demo', '(21) 3714-0000',
     'Rua das Camboinhas, 45 - Camboinhas, Niterói/RJ', 'Residência unifamiliar', 'ativo',
     'CAMBOINHAS', '2025-11-17', null, '001', u_arq),
    (cl1, c, 'Residencial Jardins - Família Oliveira', '123.456.789-00', 'oliveira@email.demo', '(11) 98888-1111',
     'Rua das Palmeiras, 120 - Jardins, São Paulo/SP', 'Casa de 2 pavimentos, 280 m²', 'em_andamento',
     'Residencial Jardins', (m0 - interval '6 months')::date, null, '002', u_arq),
    (cl2, c, 'Edifício Aurora - Aurora Incorporações', '98.765.432/0001-10', 'obras@aurora.demo', '(11) 3333-2222',
     'Av. Brasil, 1500 - Centro, Campinas/SP', 'Prédio residencial de 8 andares', 'concluido',
     'Edifício Aurora', (m0 - interval '6 months')::date, (m0 - interval '1 month')::date + 19, '003', u_arq),
    (cl3, c, 'Casa do Lago - Dr. Mendes', '321.654.987-00', 'mendes@email.demo', '(12) 97777-3333',
     'Estrada do Lago, km 4 - Igaratá/SP', 'Obra paralisada a pedido do cliente', 'inativo',
     'Casa do Lago', (m0 - interval '4 months')::date, null, '004', u_arq);

  select id into cc_adm from public.cost_centers where company_id = c and name = 'Administrativo';
  select id into cc_com from public.cost_centers where company_id = c and name = 'Comercial';
  select id into cc_o1 from public.cost_centers where client_id = cl1 and kind = 'obra';
  select id into cc_o2 from public.cost_centers where client_id = cl2 and kind = 'obra';
  select id into cc_o3 from public.cost_centers where client_id = cl3 and kind = 'obra';
  select id into cc_o4 from public.cost_centers where client_id = cl4 and kind = 'obra';

  -- -------------------------------------------------------------------
  -- Contas a pagar por mês: (mês relativo, dia venc., descrição, fornecedor,
  -- categoria, valor, status, unidade E/A/-, centro adm/com/o1..o4)
  -- 'auto' = mês corrente: o que já venceu está pago.
  -- Pagas pela unidade Engenharia/sem unidade saem do Itaú; Arquitetura, do Inter.
  -- -------------------------------------------------------------------
  for r in
    select * from (values
      (-6, 5,  'Aluguel do escritório',                       'Imobiliária Central',        'Aluguel',               4500.00, 'pago',     'E', 'adm'),
      (-6, 10, 'Folha de pagamento',                          'Funcionários',               'Salários',             18500.00, 'pago',     'E', 'adm'),
      (-6, 15, 'Ferro e arame - Residencial Jardins',         'SILFERRO',                   'Materiais',            12380.00, 'pago',     'A', 'o1'),
      (-6, 20, 'Simples/ISS sobre faturamento',               'Prefeitura / Receita',       'Impostos sobre vendas', 3920.00, 'pago',     'E', 'adm'),
      (-5, 5,  'Aluguel do escritório',                       'Imobiliária Central',        'Aluguel',               4500.00, 'pago',     'E', 'adm'),
      (-5, 10, 'Folha de pagamento',                          'Funcionários',               'Salários',             18500.00, 'pago',     'E', 'adm'),
      (-5, 12, 'Empreiteira de alvenaria - Edifício Aurora',  'Silva & Filhos Empreiteira', 'Mão de obra',          22000.00, 'pago',     'A', 'o2'),
      (-5, 18, 'Tarifas bancárias e juros',                   'Banco Itaú',                 'Juros e tarifas',        386.40, 'pago',     '-', 'adm'),
      (-4, 5,  'Aluguel do escritório',                       'Imobiliária Central',        'Aluguel',               4500.00, 'pago',     'E', 'adm'),
      (-4, 10, 'Folha de pagamento',                          'Funcionários',               'Salários',             19200.00, 'pago',     'E', 'adm'),
      (-4, 14, 'Cimento e blocos - Edifício Aurora',          'CAZZAMAR',                   'Materiais',            27650.00, 'pago',     'A', 'o2'),
      (-4, 25, 'Campanha de lançamento',                      'Agência Pixel',              'Marketing',             3500.00, 'pago',     'E', 'com'),
      (-3, 5,  'Aluguel do escritório',                       'Imobiliária Central',        'Aluguel',               4500.00, 'pago',     'E', 'adm'),
      (-3, 10, 'Folha de pagamento',                          'Funcionários',               'Salários',             19200.00, 'pago',     'E', 'adm'),
      (-3, 20, 'IRPJ/CSLL trimestral',                        'Receita Federal',            'IRPJ/CSLL',             8740.00, 'pago',     'E', 'adm'),
      (-3, 22, 'Madeira para formas - Casa do Lago',          'MARRUAN',                    'Materiais',             4180.00, 'pago',     'A', 'o3'),
      (-2, 5,  'Aluguel do escritório',                       'Imobiliária Central',        'Aluguel',               4500.00, 'pago',     'E', 'adm'),
      (-2, 10, 'Folha de pagamento',                          'Funcionários',               'Salários',             19200.00, 'pago',     'E', 'adm'),
      (-2, 16, 'Material elétrico - Residencial Jardins',     'ELETRO CERQUEIRA',           'Materiais',            15800.00, 'vencido',  'A', 'o1'),
      (-2, 28, 'Simples/ISS sobre faturamento',               'Prefeitura / Receita',       'Impostos sobre vendas', 4610.00, 'pago',     'E', 'adm'),
      (-1, 5,  'Aluguel do escritório',                       'Imobiliária Central',        'Aluguel',               4500.00, 'pago',     'E', 'adm'),
      (-1, 10, 'Folha de pagamento',                          'Funcionários',               'Salários',             19800.00, 'pago',     'E', 'adm'),
      (-1, 15, 'Areia e brita - Residencial Jardins',         'FABIO MINERAIS',             'Materiais',            16920.00, 'vencido',  'A', 'o1'),
      (-1, 26, 'Tarifas bancárias e juros',                   'Banco Itaú',                 'Juros e tarifas',        412.90, 'vencido',  '-', 'adm'),
      ( 0, 5,  'Aluguel do escritório',                       'Imobiliária Central',        'Aluguel',               4500.00, 'auto',     'E', 'adm'),
      ( 0, 10, 'Folha de pagamento',                          'Funcionários',               'Salários',             19800.00, 'auto',     'E', 'adm'),
      ( 0, 28, 'Simples/ISS sobre faturamento',               'Prefeitura / Receita',       'Impostos sobre vendas', 5130.00, 'auto',     'E', 'adm'),
      ( 1, 5,  'Aluguel do escritório',                       'Imobiliária Central',        'Aluguel',               4500.00, 'pendente', 'E', 'adm'),
      ( 1, 10, 'Folha de pagamento',                          'Funcionários',               'Salários',             19800.00, 'pendente', 'E', 'adm'),
      ( 1, 18, 'Esquadrias de alumínio - Residencial Jardins','Alumax Esquadrias',          'Materiais',            23400.00, 'pendente', 'A', 'o1'),
      ( 2, 5,  'Aluguel do escritório',                       'Imobiliária Central',        'Aluguel',               4500.00, 'pendente', 'E', 'adm'),
      ( 2, 10, 'Folha de pagamento',                          'Funcionários',               'Salários',             19800.00, 'pendente', 'E', 'adm')
    ) as t(mes, dia, descr, forn, cat, valor, st, un, cc)
  loop
    v_due := (m0 + make_interval(months => r.mes))::date + (r.dia - 1);
    v_paid := case
      when r.st = 'pago' then v_due
      when r.st = 'auto' and v_due < hoje then v_due
      else null end;
    v_unit := case r.un when 'E' then u_eng when 'A' then u_arq end;
    v_cc := case r.cc when 'adm' then cc_adm when 'com' then cc_com when 'o1' then cc_o1
                      when 'o2' then cc_o2 when 'o3' then cc_o3 when 'o4' then cc_o4 end;
    v_bank := case when r.un = 'A' then bk_inter else bk_itau end;
    insert into public.accounts_payable
      (company_id, description, supplier, party_id, category_id, amount, competence_date, due_date,
       paid_date, payment_method, business_unit_id, cost_center_id, bank_account_id)
    values
      (c, r.descr, r.forn,
       (select id from public.parties where company_id = c and name = r.forn),
       (select id from public.categories where company_id = c and name = r.cat),
       r.valor, (m0 + make_interval(months => r.mes))::date, v_due,
       v_paid, case when v_paid is not null then (array['PIX','Boleto','TED'])[1 + (r.dia % 3)] end,
       v_unit, v_cc, v_bank);
  end loop;

  -- -------------------------------------------------------------------
  -- Contas a pagar relativas a HOJE (alertas do dashboard) e custos da J1
  -- alocados nas obras (mão de obra própria e terceirizados).
  -- (dias em relação a hoje, pago?, descrição, fornecedor, categoria, valor, unidade, centro, forma)
  -- -------------------------------------------------------------------
  for r in
    select * from (values
      -- vencem hoje
      (  0, false, 'Material elétrico - Camboinhas',            'ELETRO PIRATININGA',  'Materiais',     1280.50, 'A', 'o4', 'Boleto'),
      (  0, false, 'Projeto estrutural terceirizado - parc. 2/4','Calculista Parceiro', 'Mão de obra',   3200.00, 'E', 'adm', 'PIX'),
      (  0, false, 'Descartáveis e EPI - Residencial Jardins',  'HACHID DESCARTÁVEL',  'Materiais',      189.90, 'A', 'o1', 'PIX'),
      -- em atraso
      ( -3, false, 'Ferro CA-50 - Camboinhas',                  'SILFERRO',            'Materiais',     4870.00, 'A', 'o4', 'Boleto'),
      ( -8, false, 'Licença de software de projeto',            'Autodesk',            'Aluguel',        890.00, 'E', 'adm', 'Cartão'),
      -- próximos 7 dias
      (  1, false, 'Honorários contábeis',                      'Contabilidade Exata', null,            1650.00, 'E', 'adm', 'Boleto'),
      (  2, false, 'Cimento e argamassa - Camboinhas',          'CAZZAMAR',            'Materiais',     2310.00, 'A', 'o4', 'Boleto'),
      (  4, false, 'Serviço elétrico - Camboinhas',             'FELIPE',              'Mão de obra',   2850.00, 'A', 'o4', 'PIX'),
      (  7, false, 'Tábuas e sarrafos - Residencial Jardins',   'MARRUAN',             'Materiais',     1640.00, 'A', 'o1', 'Boleto'),
      ( 10, false, 'Seguro da frota',                           'Porto Seguro',        null,            1450.00, 'E', 'adm', 'Boleto'),
      -- mão de obra própria e terceirizados pagos pela J1 nas obras
      (-25, true,  'Diárias equipe própria - Camboinhas (1ª quinzena)', 'JOÃO BATISTA', 'Mão de obra', 3600.00, 'A', 'o4', 'PIX'),
      (-18, true,  'Laje pré-moldada - Camboinhas (complemento)',       'KATIA LAJE',   'Materiais',   4950.00, 'A', 'o4', 'PIX'),
      (-15, true,  'Pintura externa - Residencial Jardins',             'PINTURAS LIMA','Mão de obra', 6800.00, 'A', 'o1', 'TED'),
      (-10, true,  'Diárias equipe própria - Camboinhas (2ª quinzena)', 'JOÃO BATISTA', 'Mão de obra', 3600.00, 'A', 'o4', 'PIX'),
      ( -6, true,  'Servente - Camboinhas',                             'ANTÔNIO SOUZA','Mão de obra', 1800.00, 'A', 'o4', 'PIX'),
      ( -5, true,  'Mestre de obras - Camboinhas',                      'MARCOS ALVES', 'Mão de obra', 4200.00, 'A', 'o4', 'PIX'),
      ( -4, true,  'Projeto luminotécnico - consultoria',               'FELIPE',       'Mão de obra', 1500.00, 'E', 'com', 'PIX'),
      ( 12, false, 'Instalação hidráulica - Camboinhas (terceirizado)', 'RENATO HIDRÁULICA', 'Mão de obra', 5400.00, 'A', 'o4', 'PIX')
    ) as t(dias, pago, descr, forn, cat, valor, un, cc, forma)
  loop
    v_due := hoje + r.dias;
    v_unit := case r.un when 'E' then u_eng when 'A' then u_arq end;
    v_cc := case r.cc when 'adm' then cc_adm when 'com' then cc_com when 'o1' then cc_o1
                      when 'o2' then cc_o2 when 'o3' then cc_o3 when 'o4' then cc_o4 end;
    v_bank := case when r.un = 'A' then bk_inter else bk_itau end;
    insert into public.accounts_payable
      (company_id, description, supplier, party_id, category_id, amount, competence_date, due_date,
       paid_date, payment_method, business_unit_id, cost_center_id, bank_account_id)
    values
      (c, r.descr, r.forn,
       (select id from public.parties where company_id = c and name = r.forn),
       (select id from public.categories where company_id = c and name = r.cat),
       r.valor, least(v_due, hoje), v_due,
       case when r.pago then v_due end, r.forma, v_unit, v_cc, v_bank);
  end loop;

  -- -------------------------------------------------------------------
  -- Contas a receber: (mês, dia, descrição, cliente, categoria, valor, status, unidade, obra)
  -- Engenharia (Projetos) recebe no Itaú; Arquitetura (Obras) no Inter.
  -- -------------------------------------------------------------------
  for r in
    select * from (values
      (-6, 10, 'Medição 1 - Residencial Jardins',      'Família Oliveira',        'Serviços',    38000.00, 'recebido', 'A', 1),
      (-6, 25, 'Venda de sobras de material',         'Depósito São Jorge',      'Vendas',       2400.00, 'recebido', 'A', 0),
      (-5, 10, 'Medição 2 - Residencial Jardins',      'Família Oliveira',        'Serviços',    38000.00, 'recebido', 'A', 1),
      (-5, 15, 'Projeto estrutural - Clínica Vida',    'Clínica Vida',            'Serviços',    18000.00, 'recebido', 'E', 0),
      (-5, 20, 'Medição 1 - Edifício Aurora',          'Aurora Incorporações',    'Serviços',    85000.00, 'recebido', 'A', 2),
      (-4, 10, 'Medição 3 - Residencial Jardins',      'Família Oliveira',        'Serviços',    38000.00, 'recebido', 'A', 1),
      (-4, 20, 'Medição 2 - Edifício Aurora',          'Aurora Incorporações',    'Serviços',    85000.00, 'recebido', 'A', 2),
      (-3, 8,  'Projeto executivo - Cond. Mar Azul',   'Mar Azul Incorporadora',  'Serviços',    24000.00, 'recebido', 'E', 0),
      (-3, 15, 'Sinal - Casa do Lago',                 'Dr. Mendes',              'Serviços',    30000.00, 'recebido', 'A', 3),
      (-3, 20, 'Medição 3 - Edifício Aurora',          'Aurora Incorporações',    'Serviços',    85000.00, 'recebido', 'A', 2),
      (-3, 28, 'Rendimentos de aplicação CDB',         'Banco Itaú',              'Rendimentos',  1240.55, 'recebido', '-', 0),
      (-2, 10, 'Medição 4 - Residencial Jardins',      'Família Oliveira',        'Serviços',    38000.00, 'recebido', 'A', 1),
      (-2, 20, 'Medição 4 - Edifício Aurora',          'Aurora Incorporações',    'Serviços',    85000.00, 'vencido',  'A', 2),
      (-1, 12, 'Projeto de interiores - Loja Centro',  'Loja Centro',             'Serviços',     9500.00, 'vencido',  'E', 0),
      (-1, 15, 'Medição 1 - Casa do Lago',             'Dr. Mendes',              'Serviços',    27500.00, 'vencido',  'A', 3),
      (-1, 20, 'Medição 5 - Edifício Aurora',          'Aurora Incorporações',    'Serviços',    85000.00, 'recebido', 'A', 2),
      (-1, 28, 'Rendimentos de aplicação CDB',         'Banco Itaú',              'Rendimentos',  1310.20, 'recebido', '-', 0),
      ( 0, 10, 'Medição 5 - Residencial Jardins',      'Família Oliveira',        'Serviços',    38000.00, 'auto',     'A', 1),
      ( 0, 18, 'Projeto executivo - Cond. Mar Azul (2/2)','Mar Azul Incorporadora','Serviços',   24000.00, 'auto',     'E', 0),
      ( 1, 10, 'Medição final - Residencial Jardins',  'Família Oliveira',        'Serviços',    42000.00, 'pendente', 'A', 1),
      ( 1, 20, 'Medição 2 - Camboinhas',               'BRJ PARTICIPAÇÕES LTDA',  'Serviços',    35000.00, 'pendente', 'A', 4),
      ( 2, 20, 'Medição 3 - Camboinhas',               'BRJ PARTICIPAÇÕES LTDA',  'Serviços',    35000.00, 'pendente', 'A', 4)
    ) as t(mes, dia, descr, cli, cat, valor, st, un, obra)
  loop
    v_due := (m0 + make_interval(months => r.mes))::date + (r.dia - 1);
    v_paid := case
      when r.st = 'recebido' then v_due
      when r.st = 'auto' and v_due < hoje then v_due
      else null end;
    v_unit := case r.un when 'E' then u_eng when 'A' then u_arq end;
    v_bank := case when r.un = 'A' then bk_inter else bk_itau end;
    insert into public.accounts_receivable
      (company_id, description, customer, category_id, amount, competence_date, due_date,
       received_date, payment_method, client_id, business_unit_id, bank_account_id, cost_center_id)
    values
      (c, r.descr, r.cli,
       (select id from public.categories where company_id = c and name = r.cat),
       r.valor, (m0 + make_interval(months => r.mes))::date, v_due,
       v_paid, case when v_paid is not null then (array['PIX','Boleto','TED'])[1 + (r.dia % 3)] end,
       case r.obra when 1 then cl1 when 2 then cl2 when 3 then cl3 when 4 then cl4 end,
       v_unit, v_bank, case when r.obra = 0 and r.un = 'E' then cc_com end);
  end loop;

  -- recebimentos relativos a HOJE (alertas)
  insert into public.accounts_receivable
    (company_id, description, customer, category_id, amount, competence_date, due_date,
     client_id, business_unit_id, bank_account_id)
  select c, d, cli, (select id from public.categories where company_id = c and name = 'Serviços'),
         val, least(hoje + dias, hoje), hoje + dias,
         obra, case un when 'E' then u_eng else u_arq end, case un when 'E' then bk_itau else bk_inter end
    from (values
      ('Medição 1 - Camboinhas',            'BRJ PARTICIPAÇÕES LTDA',  35000.00,  0, cl4, 'A'),
      ('Projeto elétrico - parcela 2/3',    'Clínica Vida',             6500.00,  0, null::uuid, 'E'),
      ('Projeto de fachada',                'Studio Norte',             4200.00, -4, null::uuid, 'E'),
      ('Projeto de reforma - parcela 1/2',  'Residência Prado',         7800.00,  3, null::uuid, 'E')
    ) as t(d, cli, val, dias, obra, un);

  -- -------------------------------------------------------------------
  -- Lançamentos avulsos de caixa da empresa
  -- -------------------------------------------------------------------
  insert into public.cash_transactions
    (company_id, transaction_date, description, category_id, type, amount, business_unit_id, cost_center_id, bank_account_id)
  select c, d, descr, (select id from public.categories where company_id = c and name = cat), tp::public.cash_type, val,
         case un when 'E' then u_eng when 'A' then u_arq end,
         case cc when 'adm' then cc_adm when 'o1' then cc_o1 when 'o4' then cc_o4 end,
         case when un = 'A' then bk_inter else bk_itau end
    from (values
      ((m0 - interval '5 months')::date + 7,  'Venda de entulho reciclado',    'Vendas',          'entrada',  850.00, 'A', 'o1'),
      ((m0 - interval '4 months')::date + 2,  'Material de escritório',        'Aluguel',         'saida',    320.75, 'E', 'adm'),
      ((m0 - interval '3 months')::date + 12, 'Pequenos reparos - caminhão',   'Materiais',       'saida',   1480.00, 'A', 'adm'),
      ((m0 - interval '2 months')::date + 3,  'Tarifa de manutenção de conta', 'Juros e tarifas', 'saida',     89.90, '-', 'adm'),
      ((m0 - interval '1 month')::date + 8,   'Venda de ferramentas usadas',   'Vendas',          'entrada', 1200.00, 'A', 'adm'),
      (hoje - 12,                             'Combustível da frota',          'Materiais',       'saida',    640.00, 'A', 'o4'),
      (hoje - 2,                              'Plotagem de pranchas',          'Materiais',       'saida',    185.00, 'E', 'adm')
    ) as t(d, descr, cat, tp, val, un, cc);

  -- -------------------------------------------------------------------
  -- Caixinha da obra BRJ PARTICIPAÇÕES LTDA — CAMBOINHAS (caixa nº 001)
  -- Reproduz a planilha RESUMO DE CAIXA DE OBRA:
  -- FAVORECIDO | CATEGORIA | SUB-CATEGORIA | DESCRIÇÃO | PGTº | CRÉDITO | DÉBITO | SALDO
  -- (a planilha não traz o valor da SUPERVISÃO DE OBRA 1/15; usamos 4.500,00)
  -- -------------------------------------------------------------------
  insert into public.client_cash_entries
    (company_id, client_id, entry_date, supplier, party_id, category, subcategory, description, payment_method, type, amount)
  select c, cl4, d, fav, (select id from public.parties where company_id = c and name = fav),
         cat, sub, descr, pg, case when cred is not null then 'entrada' else 'saida' end::public.cash_type,
         coalesce(cred, deb)
    from (values
      ('2025-11-17'::date, 'J1 ENGENHARIA',      'CRÉDITO',     'CAIXA',              'CAIXA DE OBRA',                    'PIX',    45000.00::numeric, null::numeric),
      ('2025-11-18'::date, 'J1 ENGENHARIA',      'CRÉDITO',     'LEGALIZAÇÃO',        'ART - RESP. TECNICA / CREA / PMN', 'PIX',    null,  4000.00),
      ('2025-11-19'::date, 'SILFERRO',           'MATERIAL',    'FERRO',              'FERRO / ARAME / PREGOS',           'PIX',    null, 15804.80),
      ('2025-11-20'::date, 'CAZZAMAR',           'MATERIAL',    'BRUTO',              'CIMENTO / CARRINHO / PENEIRA',     'Boleto', null,  2746.74),
      ('2025-11-21'::date, 'MARRUAN',            'MATERIAL',    'MADEIRA',            'TABUA / SARRAFO',                  'PIX',    null,  5722.20),
      ('2025-11-24'::date, 'FABIO MINERAIS',     'MATERIAL',    'BRUTO',              'AREIA / BRITA',                    'PIX',    null,  1960.00),
      ('2025-11-25'::date, 'ELETRO CERQUEIRA',   'MATERIAL',    'DIVERSOS',           'DISCOS / CADEADO / CORRENTE',      'Cartão', null,   490.10),
      ('2025-11-26'::date, 'ELETRO CERQUEIRA',   'MATERIAL',    'DIVERSOS',           'TECRYL / BROCHA',                  'Cartão', null,   869.58),
      ('2025-11-27'::date, 'FELIPE',             'FORNECEDOR',  'MÃO DE OBRA',        'LIGAÇÃO DE ENERGIA COM MATERIAL',  'PIX',    null,  2850.00),
      ('2025-11-28'::date, 'J1 ENGENHARIA',      'COLABORADOR', 'MÃO DE OBRA',        'LIMPEZA DE TERRENO',               'PIX',    null,   800.00),
      ('2025-12-01'::date, 'J1 ENGENHARIA',      'CRÉDITO',     'CAIXA',              'CAIXA DE OBRA',                    'PIX',    20000.00, null),
      ('2025-12-02'::date, 'HACHID DESCARTÁVEL', 'MATERIAL',    'DIVERSOS',           'PLACA ISOPOR',                     'PIX',    null,    62.99),
      ('2025-12-03'::date, 'KATIA LAJE',         'MATERIAL',    'BRUTO',              'LAJE',                             'PIX',    null,  4950.00),
      ('2025-12-04'::date, 'ELETRO PIRATININGA', 'MATERIAL',    'BRUTO',              'SIKA / VEDALAGE / BROXA',          'PIX',    null,   750.00),
      ('2025-12-05'::date, 'J1 ENGENHARIA',      'CRÉDITO',     'ADM DE OBRA',        'PARCELA 1/15',                     'PIX',    null,  9000.00),
      ('2025-12-06'::date, 'J1 ENGENHARIA',      'CRÉDITO',     'SUPERVISÃO DE OBRA', 'PARCELA 1/15',                     'PIX',    null,  4500.00)
    ) as t(d, fav, cat, sub, descr, pg, cred, deb);

  -- Confere a coluna SALDO da planilha
  select string_agg(caixa::text, ',' order by entry_date, created_at, id) into v_got
    from public.client_cash_view where client_id = cl4;
  v_exp := '45000.00,41000.00,25195.20,22448.46,16726.26,14766.26,14276.16,13406.58,10556.58,9756.58,'
        || '29756.58,29693.59,24743.59,23993.59,14993.59,10493.59';
  if v_got is distinct from v_exp then
    raise exception 'seed: saldo da caixinha CAMBOINHAS não confere com a planilha: %', v_got;
  end if;

  -- -------------------------------------------------------------------
  -- Caixinha das demais obras: aportes (entradas) e despesas avulsas
  -- -------------------------------------------------------------------
  insert into public.client_cash_entries
    (company_id, client_id, entry_date, supplier, category, subcategory, description, payment_method, type, amount)
  values
    (c, cl1, (m0 - interval '6 months')::date + 2,  'FAMÍLIA OLIVEIRA', 'CRÉDITO',     'CAIXA',        'Aporte inicial do cliente',   'TED',      'entrada', 60000.00),
    (c, cl1, (m0 - interval '3 months')::date + 4,  'FAMÍLIA OLIVEIRA', 'CRÉDITO',     'CAIXA',        'Segundo aporte',              'TED',      'entrada', 40000.00),
    (c, cl1, (m0 - interval '2 months')::date + 9,  'ANTÔNIO SOUZA',    'COLABORADOR', 'MÃO DE OBRA',  'Diárias de servente',         'PIX',      'saida',    6400.00),
    (c, cl1, (m0 - interval '1 month')::date + 14,  'PREFEITURA',       'LEGALIZAÇÃO', 'LEGALIZAÇÃO',  'Taxa de alvará complementar', 'Boleto',   'saida',     850.00),
    (c, cl2, (m0 - interval '5 months')::date + 1,  'AURORA INCORP.',   'CRÉDITO',     'CAIXA',        'Aporte da incorporadora',     'TED',      'entrada', 150000.00),
    (c, cl2, (m0 - interval '2 months')::date + 1,  'AURORA INCORP.',   'CRÉDITO',     'CAIXA',        'Aporte etapa estrutura',      'TED',      'entrada', 120000.00),
    (c, cl2, (m0 - interval '1 month')::date + 5,   'SILVA & FILHOS',   'PRESTADOR',   'MÃO DE OBRA',  'Equipe de armação',           'TED',      'saida',   18000.00),
    (c, cl3, (m0 - interval '3 months')::date + 16, 'DR. MENDES',       'CRÉDITO',     'CAIXA',        'Aporte inicial',              'PIX',      'entrada', 45000.00),
    (c, cl3, (m0 - interval '2 months')::date + 3,  'DR. MENDES',       'CRÉDITO',     'CAIXA',        'Aporte para acabamentos',     'PIX',      'entrada', 25000.00);

  -- -------------------------------------------------------------------
  -- Orçamento (itens comprados geram saída no caixa do cliente via trigger,
  -- copiando fornecedor / sub-categoria / forma de pagamento).
  -- Na CAMBOINHAS só há itens orçados/cancelados (a caixinha segue a planilha).
  -- -------------------------------------------------------------------
  insert into public.budget_items
    (company_id, client_id, item_date, description, category, subcategory, supplier, party_id, payment_method,
     quantity, unit_price, status, notes)
  select c, cli, d, descr, cat, sub, forn, (select id from public.parties where company_id = c and name = forn), pg,
         q, pu, st::public.budget_status, nt
    from (values
      (cl1, (m0 - interval '6 months')::date + 9,  'Cimento CP-II 50kg',        'MATERIAL',   'BRUTO',      'CAZZAMAR',          'Boleto', 120::numeric,  38.90::numeric, 'comprado', null),
      (cl1, (m0 - interval '5 months')::date + 3,  'Tijolo baiano 9 furos',     'MATERIAL',   'BRUTO',      'Cerâmica São José', 'PIX',    8000,   1.15, 'comprado', null),
      (cl1, (m0 - interval '4 months')::date + 11, 'Telhas de concreto',        'MATERIAL',   'DIVERSOS',   'Telhas Brasil',     'Boleto', 1400,   3.80, 'comprado', null),
      (cl1, (m0 - interval '1 month')::date + 6,   'Porcelanato 80x80',         'MATERIAL',   'ACABAMENTO', 'Portobello Shop',   'Cartão', 210,   89.90, 'comprado', 'Sala e cozinha'),
      (cl1, m0 + 5,                                'Louças e metais',           'MATERIAL',   'HIDRÁULICA', 'Deca',              null,     1,   7800.00, 'orcado', 'Aguardando aprovação do cliente'),
      (cl1, m0 + 6,                                'Piso laminado (quartos)',   'MATERIAL',   'ACABAMENTO', 'Durafloor',         null,     95,    72.00, 'cancelado', 'Cliente optou por porcelanato'),
      (cl2, (m0 - interval '5 months')::date + 4,  'Aço CA-50 10mm (barras)',   'MATERIAL',   'FERRO',      'SILFERRO',          'Boleto', 900,   52.40, 'comprado', null),
      (cl2, (m0 - interval '4 months')::date + 9,  'Concreto usinado fck 30',   'MATERIAL',   'BRUTO',      'Concrebrás',        'Boleto', 180,  455.00, 'comprado', null),
      (cl2, (m0 - interval '2 months')::date + 12, 'Locação de grua (mensal)',  'FORNECEDOR', 'DIVERSOS',   'LocaMáquinas',      'TED',    2,   9500.00, 'comprado', null),
      (cl3, (m0 - interval '3 months')::date + 20, 'Madeira para deck (m²)',    'MATERIAL',   'MADEIRA',    'MARRUAN',           'PIX',    60,   210.00, 'comprado', null),
      (cl3, (m0 - interval '2 months')::date + 2,  'Escavação da piscina',      'PRESTADOR',  'MÃO DE OBRA','Terraplenagem Vale','PIX',    1,   8500.00, 'comprado', null),
      (cl3, (m0 - interval '1 month')::date + 18,  'Revestimento da piscina',   'MATERIAL',   'ACABAMENTO', 'Atlantis Piscinas', null,     45,   120.00, 'orcado', null),
      (cl4, hoje + 5,                              'Esquadrias de alumínio',    'MATERIAL',   'ACABAMENTO', 'Alumax Esquadrias', null,     18,   950.00, 'orcado', null),
      (cl4, hoje + 9,                              'Revestimento cerâmico',     'MATERIAL',   'ACABAMENTO', 'Portobello Shop',   null,     240,   64.90, 'orcado', null),
      (cl4, hoje + 12,                             'Quadro de distribuição',    'MATERIAL',   'ELÉTRICA',   'ELETRO CERQUEIRA',  null,     1,   1890.00, 'orcado', 'Cotação válida por 15 dias'),
      (cl4, hoje + 3,                              'Telha colonial',            'MATERIAL',   'DIVERSOS',   'CAZZAMAR',          null,     900,    2.95, 'cancelado', 'Projeto trocou para laje impermeabilizada')
    ) as t(cli, d, descr, cat, sub, forn, pg, q, pu, st, nt);

  -- -------------------------------------------------------------------
  -- Transferência entre contas (Itaú -> Inter)
  -- -------------------------------------------------------------------
  insert into public.bank_transfers (id, company_id, from_account_id, to_account_id, transfer_date, amount, description)
  values ('00000000-0000-4000-8000-0000000f0001', c, bk_itau, bk_inter, hoje - 9, 30000.00,
          'Reforço de caixa para as obras');

  -- -------------------------------------------------------------------
  -- Extrato bancário importado (últimos 45 dias), um lote por conta:
  --   * uma linha por pagamento/recebimento/avulso da conta (casam com o sistema);
  --   * a transferência (débito no Itaú, crédito no Inter);
  --   * linhas sem par no sistema (tarifa, rendimento, PIX não identificado).
  -- Linhas com mais de 20 dias ficam conciliadas; as recentes, pendentes.
  -- -------------------------------------------------------------------
  for r in
    select * from (
      select p.bank_account_id as acc, p.paid_date as d, -coalesce(p.paid_amount, p.amount) as val,
             'PAG ' || upper(coalesce(p.supplier, p.description)) as descr, 'payable' as kind, p.id as rid
        from public.accounts_payable p
       where p.company_id = c and p.paid_date between hoje - 45 and hoje and p.bank_account_id is not null
      union all
      select r2.bank_account_id, r2.received_date, coalesce(r2.received_amount, r2.amount),
             'PIX RECEBIDO ' || upper(coalesce(r2.customer, r2.description)), 'receivable', r2.id
        from public.accounts_receivable r2
       where r2.company_id = c and r2.received_date between hoje - 45 and hoje and r2.bank_account_id is not null
      union all
      select t.bank_account_id, t.transaction_date,
             case when t.type = 'entrada' then t.amount else -t.amount end,
             upper(t.description), 'cash_transaction', t.id
        from public.cash_transactions t
       where t.company_id = c and t.transaction_date between hoje - 45 and hoje and t.bank_account_id is not null
      union all
      select bt.from_account_id, bt.transfer_date, -bt.amount, 'TED ENVIADA INTER PJ', 'transfer', bt.id
        from public.bank_transfers bt where bt.company_id = c
      union all
      select bt.to_account_id, bt.transfer_date, bt.amount, 'TED RECEBIDA ITAU PJ', 'transfer', bt.id
        from public.bank_transfers bt where bt.company_id = c
      union all
      select * from (values
        (bk_itau,  hoje - 30, -59.90::numeric, 'TARIFA PACOTE SERVICOS PJ', null::text, null::uuid),
        (bk_itau,  hoje - 1,   87.42,          'RENDIMENTO APLIC AUTOMATICA', null, null),
        (bk_inter, hoje - 3,  -1250.00,        'PIX ENVIADO NAO IDENTIFICADO', null, null),
        (bk_inter, hoje - 1,   2600.00,        'PIX RECEBIDO 12345678000190', null, null)
      ) as x(acc, d, val, descr, kind, rid)
    ) s
    order by s.acc, s.d, s.val
  loop
    n := n + 1;
    insert into public.bank_statement_lines
      (company_id, bank_account_id, line_date, description, amount, fitid, document, import_batch)
    values
      (c, r.acc, r.d, r.descr, r.val, 'SEED' || to_char(r.d, 'YYYYMMDD') || lpad(n::text, 4, '0'),
       lpad(n::text, 6, '0'), lote);
    if r.kind is not null and r.d < hoje - 20 then
      update public.bank_statement_lines
         set status = 'conciliado', matched_kind = r.kind, matched_id = r.rid
       where bank_account_id = r.acc and fitid = 'SEED' || to_char(r.d, 'YYYYMMDD') || lpad(n::text, 4, '0');
    end if;
  end loop;
  -- a tarifa antiga sem lançamento foi marcada como ignorada
  update public.bank_statement_lines set status = 'ignorado'
   where company_id = c and description = 'TARIFA PACOTE SERVICOS PJ';
end $$;
