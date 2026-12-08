-- =====================================================================
-- J1 Financeiro — seed.sql (dados de demonstração) — Backend agente B
--
-- Cria a empresa "J1 Construções Demo" (id fixo abaixo) com contas a pagar,
-- contas a receber, lançamentos avulsos de caixa, 3 clientes/obras com
-- aportes e itens de orçamento. Todas as datas são relativas a public.today_br()
-- (últimos 6 meses + próximos 2), então o seed fica "atual" sempre que roda.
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
-- (as categorias padrão são criadas pelo trigger companies_default_categories)

do $$
declare
  c   constant uuid := '00000000-0000-4000-8000-00000000d3e0';
  m0  constant date := date_trunc('month', public.today_br())::date;  -- 1º dia do mês corrente
  r   record;
  v_due  date;
  v_paid date;
  cl1 uuid := '00000000-0000-4000-8000-0000000c1e01';
  cl2 uuid := '00000000-0000-4000-8000-0000000c1e02';
  cl3 uuid := '00000000-0000-4000-8000-0000000c1e03';

begin
  -- -------------------------------------------------------------------
  -- Contas a pagar (~30): (mês relativo, dia venc., descrição, fornecedor, categoria, valor)
  -- Regras de status: vencimento < hoje-ish => pago (exceto alguns vencidos);
  -- futuros => pendentes.
  -- -------------------------------------------------------------------
  for r in
    select * from (values
      (-6, 5,  'Aluguel do escritório',            'Imobiliária Central',       'Aluguel',               4500.00, 'pago'),
      (-6, 10, 'Folha de pagamento',               'Funcionários',              'Salários',             18500.00, 'pago'),
      (-6, 15, 'Cimento e argamassa - Obra Jardins','Votorantim Distribuidora',  'Materiais',             12380.00, 'pago'),
      (-6, 20, 'Simples/ISS sobre faturamento',    'Prefeitura / Receita',      'Impostos sobre vendas',  3920.00, 'pago'),
      (-5, 5,  'Aluguel do escritório',            'Imobiliária Central',       'Aluguel',               4500.00, 'pago'),
      (-5, 10, 'Folha de pagamento',               'Funcionários',              'Salários',             18500.00, 'pago'),
      (-5, 12, 'Empreiteira de alvenaria',         'Silva & Filhos Empreiteira','Mão de obra',          22000.00, 'pago'),
      (-5, 18, 'Tarifas bancárias e juros',        'Banco do Brasil',           'Juros e tarifas',         386.40, 'pago'),
      (-4, 5,  'Aluguel do escritório',            'Imobiliária Central',       'Aluguel',               4500.00, 'pago'),
      (-4, 10, 'Folha de pagamento',               'Funcionários',              'Salários',             19200.00, 'pago'),
      (-4, 14, 'Aço CA-50 - Edifício Aurora',      'Gerdau',                    'Materiais',             27650.00, 'pago'),
      (-4, 25, 'Campanha de lançamento',           'Agência Pixel',             'Marketing',              3500.00, 'pago'),
      (-3, 5,  'Aluguel do escritório',            'Imobiliária Central',       'Aluguel',               4500.00, 'pago'),
      (-3, 10, 'Folha de pagamento',               'Funcionários',              'Salários',             19200.00, 'pago'),
      (-3, 20, 'IRPJ/CSLL trimestral',             'Receita Federal',           'IRPJ/CSLL',              8740.00, 'pago'),
      (-3, 22, 'Locação de betoneira e andaimes',  'LocaMáquinas',              'Materiais',              4180.00, 'pago'),
      (-2, 5,  'Aluguel do escritório',            'Imobiliária Central',       'Aluguel',               4500.00, 'pago'),
      (-2, 10, 'Folha de pagamento',               'Funcionários',              'Salários',             19200.00, 'pago'),
      (-2, 16, 'Instalações elétricas - Casa Lago','EletroTec Instalações',     'Mão de obra',           15800.00, 'vencido'),
      (-2, 28, 'Simples/ISS sobre faturamento',    'Prefeitura / Receita',      'Impostos sobre vendas',  4610.00, 'pago'),
      (-1, 5,  'Aluguel do escritório',            'Imobiliária Central',       'Aluguel',               4500.00, 'pago'),
      (-1, 10, 'Folha de pagamento',               'Funcionários',              'Salários',             19800.00, 'pago'),
      (-1, 15, 'Cerâmicas e revestimentos',        'Portobello Shop',           'Materiais',             16920.00, 'vencido'),
      (-1, 26, 'Tarifas bancárias e juros',        'Banco do Brasil',           'Juros e tarifas',         412.90, 'vencido'),
      ( 0, 5,  'Aluguel do escritório',            'Imobiliária Central',       'Aluguel',               4500.00, 'auto'),
      ( 0, 10, 'Folha de pagamento',               'Funcionários',              'Salários',             19800.00, 'auto'),
      ( 0, 20, 'Concreto usinado - Edifício Aurora','Concrebrás',               'Materiais',             31200.00, 'auto'),
      ( 0, 28, 'Simples/ISS sobre faturamento',    'Prefeitura / Receita',      'Impostos sobre vendas',  5130.00, 'auto'),
      ( 1, 5,  'Aluguel do escritório',            'Imobiliária Central',       'Aluguel',               4500.00, 'pendente'),
      ( 1, 10, 'Folha de pagamento',               'Funcionários',              'Salários',             19800.00, 'pendente'),
      ( 1, 18, 'Esquadrias de alumínio',           'Alumax Esquadrias',         'Materiais',             23400.00, 'pendente'),
      ( 2, 5,  'Aluguel do escritório',            'Imobiliária Central',       'Aluguel',               4500.00, 'pendente'),
      ( 2, 10, 'Folha de pagamento',               'Funcionários',              'Salários',             19800.00, 'pendente')
    ) as t(mes, dia, descr, forn, cat, valor, st)
  loop
    v_due := (m0 + make_interval(months => r.mes))::date + (r.dia - 1);
    v_paid := case
      when r.st = 'pago' then v_due
      when r.st = 'auto' and v_due < public.today_br() then v_due   -- mês corrente: o que já venceu está pago
      else null end;
    insert into public.accounts_payable
      (company_id, description, supplier, category_id, amount, competence_date, due_date,
       paid_date, payment_method)
    values
      (c, r.descr, r.forn,
       (select id from public.categories where company_id = c and name = r.cat),
       r.valor, (m0 + make_interval(months => r.mes))::date, v_due,
       v_paid, case when v_paid is not null then (array['PIX','Boleto','TED'])[1 + (r.dia % 3)] end);
  end loop;

  -- -------------------------------------------------------------------
  -- Clientes / obras
  -- -------------------------------------------------------------------
  insert into public.clients (id, company_id, name, document, email, phone, address, notes) values
    (cl1, c, 'Residencial Jardins - Família Oliveira', '123.456.789-00', 'oliveira@email.demo', '(11) 98888-1111',
     'Rua das Palmeiras, 120 - Jardins, São Paulo/SP', 'Casa de 2 pavimentos, 280 m²'),
    (cl2, c, 'Edifício Aurora - Aurora Incorporações', '98.765.432/0001-10', 'obras@aurora.demo', '(11) 3333-2222',
     'Av. Brasil, 1500 - Centro, Campinas/SP', 'Prédio residencial de 8 andares'),
    (cl3, c, 'Casa do Lago - Dr. Mendes', '321.654.987-00', 'mendes@email.demo', '(12) 97777-3333',
     'Estrada do Lago, km 4 - Igaratá/SP', 'Casa de campo com deck e piscina');

  -- -------------------------------------------------------------------
  -- Contas a receber (~20)
  -- -------------------------------------------------------------------
  for r in
    select * from (values
      (-6, 10, 'Medição 1 - Residencial Jardins',  'Família Oliveira',      'Serviços', 38000.00, 'recebido', 1),
      (-6, 25, 'Venda de sobras de material',      'Depósito São Jorge',    'Vendas',    2400.00, 'recebido', 0),
      (-5, 10, 'Medição 2 - Residencial Jardins',  'Família Oliveira',      'Serviços', 38000.00, 'recebido', 1),
      (-5, 20, 'Medição 1 - Edifício Aurora',      'Aurora Incorporações',  'Serviços', 85000.00, 'recebido', 2),
      (-4, 10, 'Medição 3 - Residencial Jardins',  'Família Oliveira',      'Serviços', 38000.00, 'recebido', 1),
      (-4, 20, 'Medição 2 - Edifício Aurora',      'Aurora Incorporações',  'Serviços', 85000.00, 'recebido', 2),
      (-3, 15, 'Sinal - Casa do Lago',             'Dr. Mendes',            'Serviços', 30000.00, 'recebido', 3),
      (-3, 20, 'Medição 3 - Edifício Aurora',      'Aurora Incorporações',  'Serviços', 85000.00, 'recebido', 2),
      (-3, 28, 'Rendimentos de aplicação CDB',     'Banco do Brasil',       'Rendimentos', 1240.55, 'recebido', 0),
      (-2, 10, 'Medição 4 - Residencial Jardins',  'Família Oliveira',      'Serviços', 38000.00, 'recebido', 1),
      (-2, 20, 'Medição 4 - Edifício Aurora',      'Aurora Incorporações',  'Serviços', 85000.00, 'vencido', 2),
      (-1, 15, 'Medição 1 - Casa do Lago',         'Dr. Mendes',            'Serviços', 27500.00, 'vencido', 3),
      (-1, 20, 'Medição 5 - Edifício Aurora',      'Aurora Incorporações',  'Serviços', 85000.00, 'recebido', 2),
      (-1, 28, 'Rendimentos de aplicação CDB',     'Banco do Brasil',       'Rendimentos', 1310.20, 'recebido', 0),
      ( 0, 10, 'Medição 5 - Residencial Jardins',  'Família Oliveira',      'Serviços', 38000.00, 'auto', 1),
      ( 0, 20, 'Medição 6 - Edifício Aurora',      'Aurora Incorporações',  'Serviços', 85000.00, 'auto', 2),
      ( 0, 25, 'Medição 2 - Casa do Lago',         'Dr. Mendes',            'Serviços', 27500.00, 'auto', 3),
      ( 1, 10, 'Medição final - Residencial Jardins','Família Oliveira',    'Serviços', 42000.00, 'pendente', 1),
      ( 1, 20, 'Medição 7 - Edifício Aurora',      'Aurora Incorporações',  'Serviços', 85000.00, 'pendente', 2),
      ( 2, 20, 'Medição 8 - Edifício Aurora',      'Aurora Incorporações',  'Serviços', 85000.00, 'pendente', 2)
    ) as t(mes, dia, descr, cli, cat, valor, st, obra)
  loop
    v_due := (m0 + make_interval(months => r.mes))::date + (r.dia - 1);
    v_paid := case
      when r.st = 'recebido' then v_due
      when r.st = 'auto' and v_due < public.today_br() then v_due
      else null end;
    insert into public.accounts_receivable
      (company_id, description, customer, category_id, amount, competence_date, due_date,
       received_date, payment_method, client_id)
    values
      (c, r.descr, r.cli,
       (select id from public.categories where company_id = c and name = r.cat),
       r.valor, (m0 + make_interval(months => r.mes))::date, v_due,
       v_paid, case when v_paid is not null then (array['PIX','Boleto','TED'])[1 + (r.dia % 3)] end,
       case r.obra when 1 then cl1 when 2 then cl2 when 3 then cl3 end);
  end loop;

  -- -------------------------------------------------------------------
  -- Lançamentos avulsos de caixa da empresa
  -- -------------------------------------------------------------------
  insert into public.cash_transactions (company_id, transaction_date, description, category_id, type, amount)
  select c, d, descr, (select id from public.categories where company_id = c and name = cat), tp::public.cash_type, val
    from (values
      ((m0 - interval '5 months')::date + 7,  'Venda de entulho reciclado',   'Vendas',          'entrada',  850.00),
      ((m0 - interval '4 months')::date + 2,  'Material de escritório',       'Aluguel',         'saida',    320.75),
      ((m0 - interval '3 months')::date + 12, 'Pequenos reparos - caminhão',  'Materiais',       'saida',   1480.00),
      ((m0 - interval '2 months')::date + 3,  'Tarifa de manutenção de conta','Juros e tarifas', 'saida',     89.90),
      ((m0 - interval '1 month')::date + 8,   'Venda de ferramentas usadas',  'Vendas',          'entrada', 1200.00),
      (least(public.today_br(), m0 + 2),          'Combustível da frota',         'Materiais',       'saida',    640.00)
    ) as t(d, descr, cat, tp, val);

  -- -------------------------------------------------------------------
  -- Caixa do cliente: aportes (entradas) e despesas avulsas
  -- -------------------------------------------------------------------
  insert into public.client_cash_entries (company_id, client_id, entry_date, category, description, type, amount)
  values
    (c, cl1, (m0 - interval '6 months')::date + 2,  'Aporte',      'Aporte inicial do cliente',     'entrada', 60000.00),
    (c, cl1, (m0 - interval '3 months')::date + 4,  'Aporte',      'Segundo aporte',                'entrada', 40000.00),
    (c, cl1, (m0 - interval '2 months')::date + 9,  'Mão de obra', 'Diárias de pedreiro',           'saida',    6400.00),
    (c, cl1, (m0 - interval '1 month')::date + 14,  'Taxas',       'Taxa de alvará complementar',   'saida',     850.00),
    (c, cl2, (m0 - interval '5 months')::date + 1,  'Aporte',      'Aporte da incorporadora',       'entrada', 150000.00),
    (c, cl2, (m0 - interval '2 months')::date + 1,  'Aporte',      'Aporte etapa estrutura',        'entrada', 120000.00),
    (c, cl2, (m0 - interval '1 month')::date + 5,   'Mão de obra', 'Equipe de armação',             'saida',   18000.00),
    (c, cl3, (m0 - interval '3 months')::date + 16, 'Aporte',      'Aporte inicial',                'entrada', 45000.00),
    (c, cl3, least(public.today_br(), m0 + 3),           'Aporte',      'Aporte para acabamentos',       'entrada', 25000.00);

  -- -------------------------------------------------------------------
  -- Orçamento (itens comprados geram saída no caixa do cliente via trigger)
  -- -------------------------------------------------------------------
  insert into public.budget_items
    (company_id, client_id, item_date, description, category, supplier, quantity, unit_price, status, notes)
  values
    (c, cl1, (m0 - interval '6 months')::date + 9,  'Cimento CP-II 50kg',         'Material',    'Votorantim Distribuidora', 120,  38.90, 'comprado', null),
    (c, cl1, (m0 - interval '5 months')::date + 3,  'Tijolo baiano 9 furos',      'Material',    'Cerâmica São José',        8000,  1.15, 'comprado', null),
    (c, cl1, (m0 - interval '4 months')::date + 11, 'Telhas de concreto',         'Material',    'Telhas Brasil',            1400,  3.80, 'comprado', null),
    (c, cl1, (m0 - interval '1 month')::date + 6,   'Porcelanato 80x80',          'Acabamento',  'Portobello Shop',          210,  89.90, 'comprado', 'Sala e cozinha'),
    (c, cl1, m0 + 5,                                'Louças e metais',            'Acabamento',  'Deca',                     1,  7800.00, 'orcado', 'Aguardando aprovação do cliente'),
    (c, cl1, m0 + 6,                                'Piso laminado (quartos)',    'Acabamento',  'Durafloor',                95,   72.00, 'cancelado', 'Cliente optou por porcelanato'),
    (c, cl2, (m0 - interval '5 months')::date + 4,  'Aço CA-50 10mm (barras)',    'Material',    'Gerdau',                   900,  52.40, 'comprado', null),
    (c, cl2, (m0 - interval '4 months')::date + 9,  'Concreto usinado fck 30',    'Material',    'Concrebrás',               180, 455.00, 'comprado', null),
    (c, cl2, (m0 - interval '2 months')::date + 12, 'Locação de grua (mensal)',   'Equipamento', 'LocaMáquinas',             2,  9500.00, 'comprado', null),
    (c, cl2, m0 + 10,                               'Elevadores (2 unidades)',    'Equipamento', 'Atlas Schindler',          2, 98000.00, 'orcado', null),
    (c, cl2, m0 + 12,                               'Esquadrias de alumínio',     'Material',    'Alumax Esquadrias',        64,   780.00, 'orcado', null),
    (c, cl3, (m0 - interval '3 months')::date + 20, 'Madeira para deck (m²)',     'Material',    'Madeireira Serra Azul',    60,   210.00, 'comprado', null),
    (c, cl3, (m0 - interval '2 months')::date + 2,  'Escavação da piscina',       'Mão de obra', 'Terraplenagem Vale',       1,  8500.00, 'comprado', null),
    (c, cl3, (m0 - interval '1 month')::date + 18,  'Revestimento da piscina',    'Acabamento',  'Atlantis Piscinas',        45,  120.00, 'orcado', null),
    (c, cl3, m0 + 1,                                'Aquecedor solar',            'Equipamento', 'Soletrol',                 1,  6900.00, 'cancelado', 'Fora do orçamento');
end $$;
