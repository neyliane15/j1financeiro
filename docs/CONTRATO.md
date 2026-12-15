# Prumo — Contrato do sistema (fonte única de verdade)

Todos os agentes (projeto, backend, frontend, testes) DEVEM seguir este documento.
Idioma da interface: **português do Brasil**. Moeda: BRL (`Intl.NumberFormat('pt-BR', {style:'currency', currency:'BRL'})`). Datas `dd/MM/yyyy`.

## Stack
- Frontend: Vite + React 18 + TypeScript + Tailwind CSS 3 + react-router-dom 6 + @tanstack/react-query 5 + @supabase/supabase-js 2 + recharts + lucide-react + date-fns.
- Backend: Supabase (Postgres + Auth + RLS + Edge Functions em Deno).
- Variáveis: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (arquivo `.env`, exemplo em `.env.example`).

## Estrutura de pastas
```
src/
  main.tsx, App.tsx (rotas)
  lib/supabase.ts        cliente supabase
  lib/format.ts          formatBRL, formatDate, parseNumber
  lib/types.ts           tipos TS das tabelas abaixo
  contexts/AuthContext.tsx  { session, profile, company, activeCompanyId, companies, setActiveCompany, loading, signIn, signOut, isAdmin }
  components/ui/         Card, Button, Input, Select, Modal, Badge, Table, KpiCard, EmptyState, PageHeader, Spinner
  components/layout/     AppLayout (topbar com navegação em pílulas + sub-abas), ProtectedRoute
  pages/auth/Login.tsx
  pages/empresa/         Dashboard, ContasPagar, ContasReceber, FluxoCaixa, DRE, Comparativo
  pages/cliente/         Clientes (lista), CaixaCliente, Orcamento
  pages/admin/           Empresas (CRUD de empresas + usuários)
supabase/
  migrations/0001_core.sql       (backend agente A)
  migrations/0002_empresa.sql    (backend agente A)
  migrations/0003_cliente.sql    (backend agente B)
  migrations/0004_relatorios.sql (backend agente B)
  functions/admin-users/index.ts (backend agente A)
  seed.sql                       (backend agente B)
```

## Rotas
| Rota | Página | Acesso |
|---|---|---|
| `/login` | Login | público |
| `/empresa` | Dashboard da empresa (KPIs + gráficos) | usuário de empresa |
| `/empresa/contas-pagar` | Contas a Pagar | empresa |
| `/empresa/contas-receber` | Contas a Receber | empresa |
| `/empresa/fluxo-caixa` | Fluxo de Caixa | empresa |
| `/empresa/dre` | DRE | empresa |
| `/empresa/comparativo` | Comparativo DRE x Fluxo de Caixa | empresa |
| `/cliente` | Lista de clientes (obras) com saldo | empresa |
| `/cliente/:id/caixa` | Caixa do Cliente | empresa |
| `/cliente/:id/orcamento` | Orçamento do cliente | empresa |
| `/admin/empresas` | Admin: empresas e usuários | admin |

Admin (role `admin`) após login vai para `/admin/empresas`; usuários de empresa vão para `/empresa`.
**Empresa ativa:** para usuários de empresa é a do perfil; o admin (sem empresa no perfil) escolhe qualquer empresa no seletor "Visualizando: <empresa>" do topo (persistido em `localStorage` `prumo.adminCompanyId`; padrão = primeira empresa ativa por nome) ou pelo botão "Ver financeiro" da tela Admin, e vê/opera as abas Empresa e Cliente dela. Regras do frontend: toda leitura de tabela/view filtra `company_id = activeCompanyId`, toda RPC recebe `p_company_id = activeCompanyId` (`useRpc`), todo insert envia `company_id` explícito e as chaves do React Query incluem o `activeCompanyId` (o cache é descartado ao trocar de empresa).
Navegação superior em pílulas com dois grupos: **Empresa** e **Cliente** (+ **Admin** só para admin) — ver Design system.

## Modelo de dados (schema `public`)

Enums:
- `user_role`: `'admin' | 'company_admin' | 'company_user'`
- `category_type`: `'receita' | 'despesa'`
- `dre_group`: `'receita_bruta' | 'deducoes' | 'custos' | 'despesas_operacionais' | 'receitas_financeiras' | 'despesas_financeiras' | 'impostos'`
- `cash_type`: `'entrada' | 'saida'`
- `budget_status`: `'orcado' | 'comprado' | 'cancelado'`

### companies
`id uuid pk default gen_random_uuid()`, `name text not null`, `document text` (CNPJ), `email text`, `phone text`, `active boolean default true`, `created_at timestamptz default now()`

### profiles
`id uuid pk references auth.users on delete cascade`, `company_id uuid references companies on delete cascade` (null só para admin), `full_name text`, `email text`, `role user_role not null default 'company_user'`, `active boolean default true`, `created_at timestamptz default now()`

Helpers SQL (security definer, stable): `public.is_admin() returns boolean`, `public.current_company_id() returns uuid`. "Hoje" = `public.today_br()` (data em America/Sao_Paulo; o banco do Supabase roda em UTC) — usado em defaults de datas, status "vencido" e no dashboard.

### categories
`id uuid pk`, `company_id uuid not null`, `name text not null`, `type category_type not null`, `dre_group dre_group not null`, `created_at`.
Ao criar uma empresa, trigger cria categorias padrão (ex.: Vendas/receita_bruta, Serviços/receita_bruta, Impostos sobre vendas/deducoes, Materiais/custos, Mão de obra/custos, Aluguel/despesas_operacionais, Salários/despesas_operacionais, Marketing/despesas_operacionais, Rendimentos/receitas_financeiras, Juros e tarifas/despesas_financeiras, IRPJ/CSLL/impostos).

### accounts_payable (Contas a Pagar)
`id uuid pk`, `company_id uuid not null default current_company_id()`, `description text not null`, `supplier text`, `category_id uuid references categories`, `amount numeric(14,2) not null check (amount > 0)`, `competence_date date not null default public.today_br()`, `due_date date not null`, `paid_date date`, `paid_amount numeric(14,2)`, `payment_method text`, `notes text`, `created_by uuid default auth.uid()`, `created_at timestamptz default now()`.
View `accounts_payable_view` (security_invoker = on) = tabela + `category_name`, `dre_group`, `status` (`'pago'` se paid_date not null; `'vencido'` se due_date < public.today_br(); senão `'pendente'`).

### accounts_receivable (Contas a Receber)
Igual a payable, trocando `supplier`→`customer`, `paid_date`→`received_date`, `paid_amount`→`received_amount`; opcional `client_id uuid references clients on delete set null`.
View `accounts_receivable_view` com `status` (`'recebido' | 'vencido' | 'pendente'`), `category_name`, `dre_group`.

### clients (obras / clientes)
`id uuid pk`, `company_id uuid not null default current_company_id()`, `name text not null`, `document text`, `email text`, `phone text`, `address text` (endereço da obra), `notes text`, `active boolean default true`, `created_at`.
View `clients_view` (security_invoker) = clients + `total_entradas`, `total_saidas`, `saldo`, `total_orcado` (soma de budget_items não cancelados), `total_comprado`.

### client_cash_entries (Caixa do Cliente)
`id uuid pk`, `company_id uuid not null default current_company_id()`, `client_id uuid not null references clients on delete cascade`, `entry_date date not null default public.today_br()`, `category text not null`, `description text`, `type cash_type not null`, `amount numeric(14,2) not null check (amount > 0)`, `budget_item_id uuid references budget_items on delete cascade` (preenchido quando a saída vem do orçamento), `created_by uuid default auth.uid()`, `created_at`.
View `client_cash_view` (security_invoker): colunas da tabela + `entrada` (amount se entrada senão 0), `saida` (amount se saída senão 0), `valor` (amount com sinal: +entrada / −saida), `caixa` (saldo acumulado por cliente: `sum(valor) over (partition by client_id order by entry_date, created_at, id)`).
Colunas da tela: **Data, Categoria, Descrição, Entrada, Saída, Valor, Caixa**.

### budget_items (Orçamento)
`id uuid pk`, `company_id uuid not null default current_company_id()`, `client_id uuid not null references clients on delete cascade`, `item_date date not null default public.today_br()`, `description text not null` (item), `category text not null default 'Material'`, `supplier text`, `quantity numeric(14,3) not null default 1 check (quantity > 0)`, `unit_price numeric(14,2) not null check (unit_price >= 0)`, `total numeric(14,2) generated always as (round(quantity*unit_price,2)) stored`, `status budget_status not null default 'comprado'`, `notes text`, `created_by`, `created_at`.
**Regra:** trigger em budget_items mantém UMA saída em client_cash_entries (`budget_item_id = id`, `type='saida'`, `category = category`, `description = 'Orçamento: ' || description`, `entry_date = item_date`, `amount = total`) enquanto `status = 'comprado'` e `total > 0`; se mudar para `orcado`/`cancelado` ou total 0, remove a saída; update sincroniza; delete remove (cascade). Ou seja: itens comprados **abatem o caixa do cliente**.
Lançamentos de caixa com `budget_item_id` não podem ser editados/excluídos direto pela tela (o frontend desabilita; o backend bloqueia via trigger, exceto quando a mudança vem do trigger do orçamento).

### cash_transactions (lançamentos avulsos de caixa da empresa — opcional p/ fluxo)
`id`, `company_id default current_company_id()`, `transaction_date date not null`, `description text not null`, `category_id uuid references categories`, `type cash_type not null`, `amount numeric(14,2) > 0`, `created_by`, `created_at`.

## RLS
- RLS ligado em todas as tabelas.
- Admin (`is_admin()`) vê/edita tudo.
- Usuário de empresa: `company_id = current_company_id()` em select/insert/update/delete.
- `profiles`: usuário lê o próprio perfil; admin lê/edita todos; company_admin lê perfis da própria empresa.
- `companies`: usuário lê a própria; só admin cria/edita/exclui.
- Usuário inativo (`profiles.active=false`) ou empresa inativa → `current_company_id()` retorna null (sem acesso).

## Relatórios (RPCs, `security invoker`, filtram pela empresa do usuário; admin pode passar `p_company_id`)
Todas com params `p_start date, p_end date, p_company_id uuid default null` e agrupam por mês (`month date` = primeiro dia do mês):

- `rpc_cash_flow(p_start, p_end, p_company_id)` → `table(month date, entradas numeric, saidas numeric, saldo numeric, saldo_acumulado numeric)`
  Regime de **caixa**: entradas = receivables recebidos (received_amount, coalesce amount) por received_date + cash_transactions entrada; saídas = payables pagos por paid_date + cash_transactions saída.
- `rpc_cash_flow_projection(p_start, p_end, p_company_id)` → mesmo formato mas inclui previstos (pendentes por due_date) — colunas `entradas_previstas`, `saidas_previstas` extras.
- `rpc_dre(p_start, p_end, p_company_id)` → `table(month date, dre_group dre_group, category_name text, total numeric)` — regime de **competência** (competence_date), receivables e payables (todos, pagos ou não) + cash_transactions (pela transaction_date).
- `rpc_dre_summary(p_start, p_end, p_company_id)` → `table(month date, receita_bruta, deducoes, receita_liquida, custos, lucro_bruto, despesas_operacionais, resultado_operacional, resultado_financeiro, impostos, resultado_liquido numeric)`
- `rpc_dre_vs_cash(p_start, p_end, p_company_id)` → `table(month date, resultado_dre numeric, saldo_caixa numeric, diferenca numeric)` (diferenca = resultado_dre − saldo_caixa).
- `rpc_company_dashboard(p_company_id uuid default null)` → `json` com: `a_pagar_mes`, `a_receber_mes`, `vencidos_pagar`, `vencidos_receber`, `saldo_caixa_total`, `total_clientes`.

## Admin: criação de usuários (empresas)
Edge Function `admin-users` (Deno, usa `SUPABASE_SERVICE_ROLE_KEY`), valida que o chamador é admin (via JWT + profiles.role). Body JSON `{ action, ... }`:
- `create_company_user`: `{ company: {name, document?, email?, phone?} | company_id, user: {email, password, full_name, role: 'company_admin'|'company_user'} }` → cria empresa (se não existir), cria auth user (email_confirm true), cria profile. Retorna `{ company_id, user_id }`.
- `list_users`: retorna perfis com empresa.
- `update_user`: `{ user_id, full_name?, role?, active?, password? }`.
- `delete_user`: `{ user_id }`.
- `set_company_active`: `{ company_id, active }`.
Frontend chama `supabase.functions.invoke('admin-users', { body })`.
Primeiro admin: script SQL `supabase/bootstrap_admin.sql` documentado (promove um usuário existente a admin pelo e-mail).

## Design system (layout de referência: FinPoint – tema ESCURO, ver docs/layout-referencia.png)
- **Tema escuro.** Fundo da página `#0B0B0C`. App dentro de um "frame" arredondado (`rounded-[40px]`, borda `#2A2A2C`, fundo `#121213`, padding 24px) quando a tela é larga.
- Cards: fundo `#18181A`, borda sutil `#242427`, `rounded-[24px]`, padding 20–24px. Sub-cards internos (mini KPIs): fundo `#202022`, `rounded-[16px]`, com um pequeno traço vertical colorido antes do rótulo (verde/amarelo).
- **Acento principal: verde `#009D71`** (token `brand`) (card de destaque inteiro em verde com gráfico de área, botões primários). Destaques: amarelo `#FFC72C`, branco `#FFFFFF`, verde `#3DDC84` (positivo), vermelho `#FF5A4E` (negativo). Texto principal `#F5F5F5`, secundário `#8A8A8E`, linhas/grid `#2A2A2C`.
- **Navegação no topo (não sidebar):** barra superior com logo "Prumo" (símbolo de prumo em quadrado verde + nome "Prumo.") em pílula escura, menu em pílula com abas; aba ativa = pílula BRANCA com texto preto; demais texto cinza claro. À direita botões redondos (busca, notificações) e avatar com menu (nome, empresa, sair). Segundo nível de abas (sub-pílulas) para as seções de cada página: **Empresa** → Visão geral, Contas a Pagar, Contas a Receber, Fluxo de Caixa, DRE, DRE x Caixa; **Cliente** → Clientes, Caixa do Cliente, Orçamento; **Admin** (só admin) → Empresas & Usuários. Mobile: menu vira drawer/scroll horizontal.
- Badges de variação em pílula: verde claro `#3DDC84` com texto escuro e seta ↗, ou branco com texto escuro e seta ↙.
- Botões auxiliares: círculos 40px com borda `#2A2A2C` e ícone (↗, refresh, filtro). Filtros/selects em pílula escura com borda.
- Seletor de período em pílulas pequenas (1M, 3M, 6M, 1A, Tudo) com ativo sublinhado/branco.
- Gráficos (recharts): área verde com linha amarela (como "Portfolio Value"), barras arredondadas em verde / amarelo / branco sobre trilho com **hachura diagonal** (`pattern` SVG de listras cinza `#2A2A2C`) representando o "vazio" (como "Allocation Performance"); gauge semicircular verde para indicadores tipo score (ex.: margem, % do orçamento consumido). Tooltip: card preto `#0B0B0C` rounded-[14px] com borda `#2A2A2C`, valores brancos e badge.
- Tipografia: `Inter` (Google Fonts) 400/500/600/700; números grandes 32–40px peso 500–600, `tabular-nums`, com o símbolo R$.
- Tabelas em card escuro: cabeçalho `text-xs` cinza, linhas separadas por `#242427`, hover `#1F1F22`; entradas em verde, saídas em vermelho; valores à direita.
- Status em pílula: pago/recebido (verde), pendente (amarelo), vencido (vermelho), comprado (verde da marca), orçado (branco/cinza), cancelado (cinza escuro riscado).
- Modais: card `#18181A` rounded-[24px], overlay preto 70% com blur. Inputs: fundo `#202022`, borda `#2A2A2C`, rounded-[14px], foco com borda verde.
