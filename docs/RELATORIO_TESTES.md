# Relatório de testes — Prumo

Data: 08/12/2026 (V1) · 15/12/2026 (V2, seção 7) · Ambiente: Linux, Node 22, PostgreSQL 16 (UTF8), PostgREST 12.2.3, Deno 2.1.4, Chromium (Playwright 1.63.0).

## Resumo

| Suite | Comando | Resultado |
|---|---|---|
| Build (tsc + Vite) | `npm run build` | OK — sem aviso de chunk > 500 kB (rotas com `React.lazy` + vendors em chunks próprios) |
| Lint | `npm run lint` | OK — 0 problemas |
| Unitários (Vitest) | `npm test` | **92/92** passando |
| SQL (RLS, triggers, relatórios, V2) | `bash supabase/tests/run.sh` | OK — 5 arquivos de teste + seed |
| **E2E (Playwright)** | `npm run test:e2e -- --trace off` | **61/61** passando (~4 min) (41 da V1 + 20 da V2, ver seção 7) |
| Simulação de produção (V1 → V2) | ver seção 7.4 | OK — `atualizar_v2.sql` 3× sem erro, dados preservados |

## 1. Como rodar

### Stack "Supabase local" (sem Docker)

```bash
bash e2e/stack/start.sh   # recria tudo do zero + seed
bash e2e/stack/stop.sh    # derruba e apaga o banco temporário
```

`start.sh` sobe:

| Serviço | Porta | O que é |
|---|---|---|
| PostgreSQL 16 | 54322 | cluster temporário em `/tmp/j1e2e` (roda como usuário `postgres` via `runuser` quando executado como root). Aplica `supabase/tests/00_supabase_stub.sql`, `e2e/stack/sql/01_auth_extra.sql` (role `authenticator`, tabelas de sessão/refresh token, `banned_until`) e as migrations `0001`..`0004`. |
| PostgREST | 54323 | `db-anon-role=anon`, schema `public`, segredo JWT fixo de teste |
| Edge Function `admin-users` | 54324 | o arquivo **real** `supabase/functions/admin-users/index.ts` rodando em Deno (`e2e/stack/fn-wrapper.ts` só fixa a porta do `Deno.serve`) |
| Gateway Node | **54321** | `e2e/stack/gateway.mjs` (sem dependências): `/rest/v1/*` → PostgREST; `/auth/v1/*` → mini-GoTrue; `/functions/v1/admin-users` → Deno (`verify_jwt` conforme `supabase/config.toml`); CORS |

Seed E2E (`e2e/stack/seed.mjs`): cria o admin pelo Auth Admin API e o promove com o próprio `supabase/bootstrap_admin.sql`, aplica `supabase/seed.sql` e cria o usuário demo vinculado à empresa demo.

| Usuário | Senha | Papel |
|---|---|---|
| `admin@prumo.test` | `Admin@12345` | admin |
| `demo@prumo.test` | `Demo@12345` | company_admin da "J1 Construções Demo" |

Chaves de teste: as mesmas do `supabase start` (segredo `super-secret-jwt-token-with-at-least-32-characters-long`), em `e2e/stack/config.mjs`.

Para usar o app manualmente contra a stack:
```bash
VITE_SUPABASE_URL=http://localhost:54321 VITE_SUPABASE_ANON_KEY=<ANON_KEY de e2e/stack/config.mjs> npm run dev
```

Binários: `postgrest` e `deno` no `PATH`, em `e2e/.bin/` (ignorada pelo git) ou em `E2E_BIN_DIR`. O Deno baixa `npm:@supabase/supabase-js` na primeira execução.

### Testes E2E

```bash
npm run test:e2e                         # sobe a stack (globalSetup), Vite na porta 5180, roda e derruba tudo
E2E_REUSE_STACK=1 npx playwright test    # reaproveita uma stack já no ar
E2E_KEEP_STACK=1 npm run test:e2e        # não derruba a stack no fim
```

Config: `playwright.config.ts` (1 worker, `--trace off`, locale pt-BR, fuso America/Sao_Paulo). Todo teste falha se houver **qualquer erro no console do navegador** não previsto (fixture `consoleGuard` em `e2e/fixtures.ts`).

## 2. Casos testados (E2E)

Os testes que precisam de números exatos criam uma **empresa nova** pela Edge Function real, garantindo isolamento.

### `00-layout-screenshots.spec.ts` (6)
- ✅ Mobile 390px: login, todas as páginas de Empresa e Cliente e a página Admin sem overflow horizontal; drawer de navegação abre e navega.
- ✅ Screenshots desktop 1440×900 @2x de todas as páginas com os dados do seed em `docs/screenshots/` (01-login … 14-modal-nova-empresa + 3 mobile).
- ✅ Nenhuma badge de variação com valores absurdos (≥ 1.000%).

### `01-auth.spec.ts` (5)
- ✅ Rotas protegidas sem sessão → `/login`.
- ✅ Login inválido → "E-mail ou senha inválidos."
- ✅ Admin → `/admin/empresas` (e `/` também).
- ✅ Usuário de empresa → `/empresa`; aba Admin não aparece; `/admin/empresas` redireciona; sessão persiste após reload; logout volta ao login.
- ✅ Rota inexistente → 404.

### `02-admin.spec.ts` (8)
- ✅ Criar empresa + primeiro usuário pela UI (validação, toast, credenciais exibidas, usuário listado como "Administrador da empresa").
- ✅ E-mail duplicado → "E-mail já cadastrado".
- ✅ Novo usuário entra e cai em `/empresa`.
- ✅ Adicionar usuário à empresa e editar (nome e perfil).
- ✅ Desativar usuário → login bloqueado com "Usuário inativo. Fale com o administrador." (UI e API).
- ✅ Desativar empresa → usuários veem "Empresa inativa" e o RLS não retorna dados; reativar libera.
- ✅ Excluir usuário e excluir empresa (confirmação digitando o nome); login do usuário removido falha.
- ✅ Edge Function rejeita senha < 8 caracteres e não deixa empresa órfã (rollback).

### `03-empresa-contas.spec.ts` (3)
- ✅ Conta a pagar: validação, criar, editar valor, pagar com desconto (R$ 1.750,00 pago por R$ 1.700,00, forma "Pix"), estornar, excluir.
- ✅ Conta a receber: o mesmo fluxo (receber/estornar).
- ✅ Filtros: `?status=vencido` (sem período → todo o histórico), Pago, Em aberto, categoria, busca, "Limpar"; card "Vencidos a pagar" da Visão geral (R$ 100,00 · 1 conta) leva ao filtro.

### `04-empresa-relatorios.spec.ts` (4) — valores calculados à mão (jan–mar/2025)
- ✅ Lançamento avulso criado pela UI; Fluxo de Caixa realizado: jan 0 / 3.000 / −3.000; fev 10.000 / 100 / 9.900 (acum. 6.900); mar 2.700 / 2.300 / 400 (acum. 7.300); total 12.700 / 5.400; modo Projetado (fev: +5.000 / +800 previstos, saldo 14.100, acum. 11.100); "Saldo anterior ao período" de abr/2025 = 7.300.
- ✅ DRE: Receita bruta 10.000/5.000/700 (15.700), Deduções −800, Receita líquida 14.900, Custos −3.000, Lucro bruto 11.900, Despesas operacionais −1.750, Resultado operacional 10.150, Resultado financeiro +1.900, Impostos −600, **Resultado líquido 6.200/3.400/1.850 = 11.450**; detalhamento por categoria.
- ✅ DRE x Caixa: diferenças 9.200 / −6.500 / 1.450; total 11.450 − 7.300 = 4.150.
- ✅ Editar/excluir lançamento avulso atualiza o fluxo.

### `05-cliente.spec.ts` (6)
- ✅ Cadastro de cliente/obra (validação, toast, card).
- ✅ Lançamentos de entrada/saída; colunas **Data, Categoria, Descrição, Entrada, Saída, Valor, Caixa** com saldo acumulado correto; edição de lançamento manual.
- ✅ Orçamento: item **comprado** gera saída "Orçamento: …" com badge e saldo cai; botões editar/excluir dessa saída desabilitados; mudar quantidade atualiza a saída; **orçado** remove, "Marcar como comprado" recria, **cancelado** remove, excluir item remove.
- ✅ Backend bloqueia update/delete direto da saída gerada pelo orçamento.
- ✅ Exportar CSV (BOM UTF-8, `;`, números pt-BR, nome `prumo-caixa-<cliente>-<data>.csv`); lista de clientes mostra o saldo.
- ✅ Excluir lançamento manual.

### `06-multiempresa.spec.ts` (3)
- ✅ UI: usuário da Empresa B não vê contas, fluxo, clientes nem o caixa da Empresa A (nem por URL direta → "Cliente não encontrado").
- ✅ REST direto com o token de B: todas as tabelas/views retornam `[]`; update/delete em registro de A afetam 0 linhas; insert com `company_id` de A → `42501`; RPCs ignoram `p_company_id` de A; B não consegue virar admin nem trocar de empresa; Edge Function admin → 403.
- ✅ Anônimo (só anon key) não lê nada; função sem JWT → 401.

## 3. Bugs encontrados e correções

| # | Bug | Correção |
|---|---|---|
| 1 | Login de usuário desativado mostrava a mensagem crua do Auth em inglês ("User is banned"). | `AuthContext.translateAuthError`: "Usuário inativo. Fale com o administrador." (+ mensagem para rate limit). |
| 2 | Usuário de **empresa inativa** via "Sem empresa vinculada" (o RLS esconde a empresa inativa, então `company` vinha `null`). | `ProtectedRoute`: `profile.company_id` preenchido + empresa não retornada ⇒ tela "Empresa inativa". |
| 3 | Modais sem nome acessível (`role="dialog"` sem `aria-labelledby`), dificultando leitores de tela. | `Modal`: `aria-labelledby`/`aria-describedby` com `useId`. |
| 4 | Drawer de navegação mobile sem semântica de diálogo. | `role="dialog"`, `aria-modal`, `aria-label="Menu de navegação"`. |
| 5 | Botão do menu do usuário sem nome acessível (no mobile só as iniciais). | `aria-label="Menu do usuário: <nome>"`. |
| 6 | Página 404 com `<button>` dentro de `<a>` (HTML inválido). | Link estilizado como botão. |
| 7 | Bundle inicial > 500 kB (aviso do Vite). | Code-splitting das páginas com `React.lazy` + `Suspense` (fallback `PageSpinner`) no `AppLayout`. |
| 8 | Edge Function aceitava senha de 6 caracteres; o frontend exige 8. | `validatePassword` da função: mínimo 8. |
| 9 | Badges de variação absurdas na Visão geral (↗ 42.249,2% / 26.554,9%) por base anterior ≈ 0. | `changePct` retorna `null` (badge oculta) se \|base\| < R$ 100, \|base\| < 1% do valor atual ou houver troca de sinal; `TrendBadge` exibe no máximo "> 999%"; margem da DRE agora usa sufixo "p.p." e só compara com receita anterior ≥ R$ 100. Testes unitários novos (`Badge.test.tsx`, `shared.test.ts`). |
| 10 | Textos truncados sem tooltip (Próximos vencimentos, grupos da composição de despesas, nome da empresa no Admin). | `title` com o texto completo. |
| 11 | Lint falhava em `e2e/stack/fn-wrapper.ts` (`any`). | Tipagem explícita (`unknown` + `Handler`). |

Nenhuma migration precisou ser alterada: RLS, triggers de orçamento→caixa e RPCs se comportaram como especificado em todos os cenários.

## 4. Limitações

- **mini-GoTrue ≠ GoTrue real**: implementa apenas senha (`/token` password/refresh), `/user`, `/logout` e o Admin API de usuários (create/list/get/update/delete, `ban_duration`, metadata). Não há confirmação de e-mail, magic link, OAuth, MFA, rate limit nem rotação/reuso de refresh token idênticos ao GoTrue. Os formatos de resposta/erro seguem os do GoTrue o suficiente para o `supabase-js`.
- O gateway não é o Kong: não exige `apikey` em todas as rotas e só expõe o schema `public` (como o padrão do Supabase).
- O stub do Supabase cria apenas o necessário (`auth.users`, `auth.uid()/jwt()/role()`, roles); não há Realtime, Storage nem `pg_graphql`.
- ~~Fuso horário~~: corrigido na Revisão (ver abaixo) com `public.today_br()`.
- Screenshots dependem da data atual (o seed é relativo a `current_date`).

## 5. Revisão (agente revisor)

Data: 08/12/2026. Todas as suítes foram executadas antes (para confirmar o relatório) e depois das correções.

### O que foi verificado
- **Resultados do testador confirmados** na linha de base: build/lint OK, 28/28 unitários, SQL OK, **35/35 E2E**.
- **Qualidade dos testes**: asserções conferidas (valores calculados à mão nos relatórios, códigos de erro do RLS); `waitForTimeout` só existe na geração de screenshots (espera de animação), nenhum `skip`/`fixme`.
- **Segurança**: RLS de todas as tabelas, `security_invoker` das views, `search_path` das funções `security definer`, grants para `anon`, escalonamento (troca de `role`/`company_id`, inserts com `company_id`/`category_id`/`client_id` de outra empresa, mover registro para outra empresa), Edge Function (validação de admin, CORS, rollback, vazamento de mensagens), XSS (nenhum `dangerouslySetInnerHTML`; React escapa) e exportação CSV.
- **Compatibilidade com o Supabase real**: `create extension if not exists pgcrypto` (no-op lá), `gen_random_uuid()` nativo, trigger em `auth.users` usando `raw_app_meta_data`/`raw_user_meta_data`/`email` (colunas reais), nenhum role recriado, nada do schema `auth` alterado além dos triggers; Edge Function com `Deno.serve`, `npm:@supabase/supabase-js@2` e as variáveis injetadas `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` (`deno check` OK); frontend com `signInWithPassword`, `onAuthStateChange` (sem `await` dentro do callback) e tradução de "Invalid login credentials" / "User is banned".
- **Regras de negócio**: DRE por competência (valor integral pela `competence_date`), Fluxo de Caixa por regime de caixa (valor efetivamente pago/recebido pela data do pagamento), DRE x Caixa, orçamento comprado abatendo o caixa do cliente (trigger), colunas do Caixa do Cliente, criação de empresas/usuários pelo admin.
- **Visual**: screenshots desktop e 390px comparados com `docs/layout-referencia.png`.

### Problemas encontrados no trabalho do testador / sistema
| # | Problema | Gravidade |
|---|---|---|
| R1 | O stub do Supabase **não reproduzia as default privileges** do Supabase hospedado (lá toda função/tabela nova em `public` recebe ALL/EXECUTE **diretamente** para `anon`). Por isso `revoke ... from public` parecia suficiente localmente, mas no Supabase real `anon` continuaria executando `rpc_*`, `is_admin()`, `current_company_id()` e funções de trigger. O teste E2E de anônimo só checava 4 tabelas e nenhuma RPC. | Alta (falsa sensação de segurança) |
| R2 | `is_admin()`, `current_company_id()`, `current_user_role()` concedidos explicitamente a `anon`. `authenticated` herdava `TRUNCATE` (ignora RLS) das default privileges. | Média |
| R3 | **Fuso horário**: `current_date` (UTC no Supabase) em status "vencido", defaults de datas e dashboard — após 21h de Brasília contas de hoje viravam "vencidas" e lançamentos novos recebiam a data de amanhã. O testador documentou mas não corrigiu. | Média |
| R4 | `verify_jwt = true` na Edge Function: incompatível com as novas chaves de assinatura JWT/publishable keys do Supabase (projetos novos); a função já valida o token sozinha. | Média (deploy) |
| R5 | Edge Function gravava `company_id`/`role` também em `user_metadata` (editável pelo próprio usuário — inofensivo hoje, mas enganoso) e devolvia a mensagem crua de exceções internas no 500. | Baixa |
| R6 | Exportação CSV vulnerável a **CSV/formula injection** (descrição começando com `=`, `+`, `-`, `@`). | Baixa/Média |
| R7 | Badges "> 999%" na DRE (Receita líquida, Lucro bruto) — o teste do testador aceitava "> 999%" como válido, então não pegava o ruído. | Baixa (UX) |
| R8 | Mobile 390px: valores "R$ 100.000,00" quebravam em duas linhas nos mini-KPIs do Caixa do Cliente; barras de "Orçamento por categoria" cortadas à direita com poucas categorias; valores no texto do resumo DRE x Caixa quebravam entre "R$" e o número. | Baixa (UX) |
| R9 | Faltavam testes de referência cruzada (categoria/cliente de outra empresa em `accounts_payable`/`accounts_receivable`/`budget_items`, mover registro via `update company_id`), `budget_items` na checagem de isolamento, todas as views/RPCs para `anon`, token forjado/anon key na Edge Function e CORS. | Média (cobertura) |
| R10 | README de produção incompleto para leigo (sem desligar signup na ordem certa, sem Site URL ligada à Vercel, sem redeploy após env vars, sem troubleshooting). | Média |

### Correções
- **Banco**
  - `public.today_br()` (data em `America/Sao_Paulo`, `stable`, `search_path=''`) em `0001_core.sql`; usada nos defaults `competence_date`, `transaction_date`, `item_date`, `entry_date`, nas views `accounts_payable_view`/`accounts_receivable_view` (status vencido) e no `rpc_company_dashboard`. `seed.sql`, testes SQL e `docs/CONTRATO.md` atualizados.
  - Helpers sem grant para `anon`; bloco final em `0004_relatorios.sql` revoga `EXECUTE` de `public`/`anon` em **todas** as funções do schema, de `authenticated` nas funções de trigger, e `TRUNCATE/REFERENCES/TRIGGER` de `anon`/`authenticated`.
  - `supabase/tests/00_supabase_stub.sql` agora reproduz as default privileges do Supabase.
  - Novo `supabase/tests/04_seguranca_fuso_test.sql`: RLS em todas as tabelas, `security_invoker` em todas as views, `search_path` em toda `security definer`, nenhum privilégio de `anon` em tabela/view/função, trigger functions não chamáveis, sem TRUNCATE, RPCs disponíveis para `authenticated`; `today_br()` independente do timezone da sessão (UTC+14 e UTC−12) e defaults/status/dashboard coerentes. *Validado por mutação*: rodando esse teste contra as migrations originais ele falha listando as funções executáveis por `anon`.
- **Edge Function**: `verify_jwt = false` em `supabase/config.toml` (a função continua exigindo token válido + admin ativo; o gateway E2E passou a ler o `config.toml`, então os testes exercitam a validação da própria função); `user_metadata` só com `full_name`; 500 com mensagem genérica (detalhe só no log); CORS aceita `x-region`.
- **Frontend**: CSV neutraliza fórmulas (`'` antes de `= + - @`), com teste unitário; `changePct` oculta variações > 900% (base < 10% do atual); mini-KPIs com `whitespace-nowrap` e fonte menor < 400px; barras do orçamento com largura mínima proporcional ao nº de categorias; valores monetários sem quebra no resumo do dashboard. "Hoje" no frontend já usava data local (`todayISO()` via date-fns) — mantido.
- **Testes E2E reforçados** (`06-multiempresa`): `budget_items` no isolamento; categoria/cliente da Empresa A recusados com `23503`; `update company_id` → `42501`; anon barrado em 13 tabelas/views, 4 RPCs e insert; Edge Function recusa anon key e token forjado (401, sem vazar chaves) e responde ao preflight CORS. `00-layout`: falha se aparecer badge "> 999%" ou > 900%.
- **README**: passo a passo de produção em 7 passos (Supabase → migrations → function → auth → admin → Vercel → primeiro acesso) + tabela de problemas comuns.

### Resultado final das suítes
| Suite | Resultado |
|---|---|
| `npm run build` | OK |
| `npm run lint` | OK — 0 problemas |
| `npm test` | **29/29** |
| `bash supabase/tests/run.sh` | OK — 4 arquivos de teste + seed |
| `deno check supabase/functions/admin-users/index.ts` | OK |
| `npm run test:e2e` | **35/35** (screenshots regenerados em `docs/screenshots/`) |

### Riscos restantes
- O mini-GoTrue do E2E não é o GoTrue real: login, ban (`ban_duration`), mensagens de erro e `admin.createUser` seguem o formato do GoTrue, mas convém um teste manual rápido após o deploy (criar empresa/usuário, desativar usuário e tentar login).
- Migrations não são idempotentes (`create type`/`create table`): rodar cada arquivo uma única vez, em ordem (documentado).
- Usuário desativado mantém o access token até expirar (≤ 1 h), porém sem acesso a dados: `current_company_id()` passa a retornar null e o RLS bloqueia.
- `list_users` da Edge Function não pagina (adequado para dezenas/centenas de usuários).

## 6. Visão do administrador sobre qualquer empresa (08/12/2026)

**Problema (produção):** logado como admin, não era possível ver os valores da empresa "J1". O admin tem
`profiles.company_id = null`; as RPCs usam `coalesce(p_company_id, current_company_id())` mas o frontend nunca enviava
`p_company_id`; os inserts dependiam do default `company_id = current_company_id()` (null para o admin) e o admin só
navegava em `/admin/empresas`.

**Correção (somente frontend — nenhuma mudança de SQL):**
- `AuthContext`: conceito de **empresa ativa** (`activeCompanyId`, `company`, `companies`, `setActiveCompany`). Admin: empresa
  escolhida, persistida em `localStorage` (`prumo.adminCompanyId`), validada contra a lista; padrão = primeira ativa por nome.
  Ao trocar, o cache do React Query (exceto as chaves da tela Admin) é removido.
- `CompanySwitcher` no topo (desktop) e no drawer (mobile): pílula "Visualizando: <empresa>", busca, inativas marcadas.
  Tela Admin: botão **Ver financeiro** em cada empresa. `ProtectedRoute requireCompany`: admin sem nenhuma empresa vê
  "Cadastre uma empresa" com link para Admin.
- Dados: `useTable` filtra `company_id = activeCompanyId` e inclui o id na chave; `useRpc` sempre envia `p_company_id`;
  consultas diretas (próximos vencimentos, conciliação DRE x Caixa, clientes/caixa/orçamento) filtram por empresa;
  inserts de contas a pagar/receber, lançamentos avulsos e clientes enviam `company_id` explícito (caixa/orçamento do
  cliente já usavam `client.company_id`). Removido o seletor de empresa do modal "Novo cliente" (usa a empresa ativa).
- Backend conferido: `report_company_id()` respeita `p_company_id` para admin; triggers `validate_category_company` e
  `check_client_company` comparam com `new.company_id`, logo funcionam com o `company_id` explícito do admin; RLS libera tudo
  para `is_admin()`.

### `07-admin-visao.spec.ts` (6)
- ✅ Admin seleciona "J1 Construções Demo" e vê **exatamente o mesmo conteúdo** que o usuário demo em Visão geral, Contas a
  Pagar, DRE, Fluxo de Caixa, Clientes e Caixa do Cliente (texto completo da área principal comparado); abas Empresa/Cliente/Admin visíveis; escolha persiste após reload.
- ✅ Trocar para outra empresa mostra só os dados dela (clientes e contas) e voltar para a demo não mistura; busca no seletor e empresa inativa marcada.
- ✅ "Ver financeiro" na tela Admin; admin cria conta a pagar e lançamento avulso pela UI → gravados com o `company_id` da empresa selecionada, visíveis para o usuário dela e invisíveis para a demo.
- ✅ Admin cadastra cliente na empresa ativa (modal sem campo Empresa).
- ✅ Seletor no menu mobile (390px, sem overflow).
- ✅ Screenshot `docs/screenshots/15-admin-seletor-empresa.png`.

Ajustes em testes existentes: `00-layout-screenshots` e `02-admin` passaram a procurar o card/nome da empresa dentro de `main`
(o nome agora também aparece no seletor do topo). Screenshots regenerados (`11-admin-empresas-usuarios.png` mostra o botão
"Ver financeiro" e o seletor) + novo `15-admin-seletor-empresa.png`.

| Suite | Resultado |
|---|---|
| `npm run build` | OK |
| `npm run lint` | OK — 0 problemas |
| `npm test` | **29/29** |
| `bash supabase/tests/run.sh` | OK — 4 arquivos de teste + seed |
| `npm run test:e2e -- --trace off` | **41/41** (35 anteriores + 6 de `07-admin-visao`) |

## 7. Versão 2 (15/12/2026)

Escopo: `docs/CONTRATO_V2.md` — unidades de negócio, centros de custo, contas bancárias e conciliação, cadastros
(fornecedores/colaboradores/prestadores), status e arquivo de obras, caixinha no formato da planilha, custos J1 na obra,
alertas do dashboard / resumo do dia / sino, isolamento multiempresa. Seed V2 (`supabase/seed.sql`), "hoje" = 15/12/2026.

### 7.1 Lacunas fechadas (backend + frontend)

`supabase/migrations/0005_v2.sql` (continua **aditiva e re-executável**; `atualizar_v2.sql` e `instalar_tudo.sql` regenerados):
- `subcategory text` em `accounts_payable`, `accounts_receivable` e `cash_transactions` (as views
  `accounts_payable_view`/`accounts_receivable_view` usam `ap.*`/`ar.*`, então expõem a coluna).
- `cash_transactions.party_id` (FK `parties`, `on delete set null`, índice, validação "mesma empresa" → `23503`) e
  `cash_transactions.supplier text`, com trigger `cash_transactions_party_text` (`party_fill_text('supplier')`: o nome do
  cadastro preenche o texto; texto livre sem cadastro é mantido).
- `rpc_reconciliation_suggestions`: sugestão de lançamento avulso mostra `coalesce(cadastro, supplier)` como favorecido.
- Testes SQL (`05_v2_test.sql`): estrutura das colunas novas (tabelas e views), `party_id` de outra empresa recusado em
  `cash_transactions`, supplier preenchido pelo cadastro / mantido / trocado no update / só texto livre, subcategoria nas
  views de pagar/receber.

Frontend: `SUBCATEGORY_ON_ACCOUNTS = true` (campo Subcategoria em contas a pagar/receber); modal de lançamento avulso com
**Fornecedor** (`PartyCombobox`: cadastro ou texto livre) e **Subcategoria**; Fluxo de Caixa mostra "fornecedor ·
subcategoria" sob a descrição do avulso.

### 7.2 Casos testados (E2E, 20 novos — todos contra o seed V2 ou empresas novas criadas pela Edge Function real)

**`08-v2-a-screenshots.spec.ts` (3)**
- ✅ 390px sem overflow horizontal: Conciliação, Fornecedores, Colaboradores, Prestadores, Cadastro de clientes,
  Configurações (3 abas), Arquivo de obras, Caixa do cliente (Lançamentos e Custos J1), modal Importar planilha, Contas a
  Pagar e Visão geral.
- ✅ Screenshots desktop 1440×900 @2x: `16-dashboard-alertas` (sino aberto), `17-resumo-do-dia`, `18-conciliacao`,
  `19-cadastros-fornecedores`, `20-configuracoes`, `21-caixinha-planilha` (CAMBOINHAS, página inteira),
  `22-custos-j1-obra`, `23-arquivo-de-obras`, `24-importar-planilha` (pré-visualização de um .xlsx), `25-contas-a-pagar-fornecedor`.

**`08-v2-b-unidades.spec.ts` (2)**
- ✅ Valores esperados calculados a partir das tabelas cruas por unidade (Todas / J1 Engenharia / J1 Arquitetura) e
  conferidos em Visão geral (KPIs), Fluxo de Caixa, DRE, DRE x Caixa e Contas a Pagar `?status=vencido` (quantidade e
  rodapé); coluna "Unidade" só em "Todas".
- ✅ Unidade escolhida persiste (URL/localStorage/reload); id inválido volta para "Todas".

**`08-v2-c-alertas.spec.ts` (3)**
- ✅ "Atenção hoje": cards Vencem hoje / Em atraso / Próximos (valores a pagar e a receber), listas, links
  `?status=hoje|vencido|proximos`, destaque "Vence hoje", "há N dias"; contagem do sino; **Pagar** rápido decrementa o sino
  (revertido no `finally`); filtro por unidade.
- ✅ Resumo do dia: abre uma vez por dia por usuário/empresa (`prumo.dailySummary.<user>.<company>`), não reabre no reload,
  reabre quando a marca é de ontem.

**`08-v2-d-contas-pagar.spec.ts` (2)**
- ✅ Colunas e linhas do seed; filtro por fornecedor.
- ✅ Nova conta com fornecedor do cadastro (PINTURAS LIMA), unidade J1 Arquitetura, categoria Mão de obra, subcategoria
  ACABAMENTO, centro "Obra – CAMBOINHAS" e banco Inter PJ: valores na view, entra em "Custos J1 na obra" e **não** altera
  o saldo da caixinha.

**`08-v2-e-conciliacao.spec.ts` (1)** — empresa nova, números exatos
- ✅ Importa OFX e CSV (sem duplicar ao reimportar), sugestão → conciliar → desfazer, conciliar automaticamente (2),
  criar avulso a partir da linha (com Fornecedor), ignorar, transferência entre contas (gravada A→B), cards sistema ×
  extrato × diferença iguais a `bank_account_balances_view`; transferência fora do fluxo de caixa.

**`08-v2-f-cadastros.spec.ts` (3)**
- ✅ Fornecedor: criar/editar/inativar/excluir, máscaras (CNPJ/telefone), PIX, total pago no ano.
- ✅ Colaborador e prestador (função/especialidade).
- ✅ Configurações: unidades, contas bancárias, centros de custo (nome duplicado → mensagem em pt-BR); cliente com obra,
  caixa nº, status e unidade.

**`08-v2-g-status-obra.spec.ts` (1)**
- ✅ Concluir obra (validação da data), Arquivo com linha do tempo ("Início · Conclusão · 40 dias") e totais (Aportes
  R$ 20.000,00, Gastos R$ 3.500,25, Custo total R$ 4.700,25, Saldo final R$ 16.499,75); caixa e orçamento somente leitura;
  reabrir, inativar, reativar.

**`08-v2-h-caixinha.spec.ts` (2)**
- ✅ CAMBOINHAS: cabeçalho "RESUMO DE CAIXA DE OBRA", colunas da planilha e coluna SALDO **idêntica** à planilha
  (45.000,00 … 14.993,59) + a linha extra do seed (SUPERVISÃO DE OBRA 4.500,00 → 10.493,59).
- ✅ Importar `.xlsx` gerado com `write-excel-file` (linhas de título "RESUMO DE CAIXA DE OBRA", "CLIENTE:", "OBRA:" acima
  do cabeçalho e linha TOTAL ignoradas) e `.csv` (sem coluna DATA); favorecido igual a um cadastro é vinculado;
  item de orçamento comprado aparece na caixinha ("Orçamento: …", saldo correto); exportar `.xlsx`, reler com
  `read-excel-file` e conferir cabeçalho, linhas e saldos.

**`08-v2-i-multiempresa.spec.ts` (3)**
- ✅ REST com o token de outra empresa: `parties`, `business_units`, `bank_accounts`, `bank_transfers`,
  `bank_statement_lines`, `cost_centers` (só os 2 padrão dela), `obra_costs_view`, `bank_account_balances_view` e views
  de contas/clientes sem nenhuma linha da demo (também por id e por `fetch` cru); update/delete em 5 tabelas → 0 linhas;
  insert com `company_id` da demo → `42501`; FK para registro da demo (fornecedor, banco, unidade, centro em contas e
  avulsos; extrato em conta da demo; conta com unidade da demo; transferência para conta da demo) → `23503`;
  `rpc_reconciliation_suggestions(conta da demo)` → `[]`; dashboard com unidade da demo → zero; dados da demo intactos e
  a demo não vê o cadastro da outra empresa.
- ✅ UI da outra empresa: estados vazios em pt-BR (Prestadores, Colaboradores, Unidades, Contas bancárias, Conciliação,
  Arquivo), só o próprio fornecedor; URL direta para a obra da demo → "não encontrado".
- ✅ Admin: seletor alterna Demo (SILFERRO, Itaú PJ) ↔ outra empresa (estados vazios) sem misturar.

Todos os specs rodam com o `consoleGuard` (falha em qualquer `console.error`/exceção na página); 409 esperado
(nome duplicado) e 40x de acesso negado são explicitamente permitidos nos testes que os provocam.

### 7.3 Bugs encontrados e corrigidos

| # | Bug / problema | Correção |
|---|---|---|
| V1 | Lacunas do contrato: subcategoria não existia em contas a pagar/receber/avulsos (frontend com a flag desligada); avulsos sem fornecedor. | Colunas + trigger + RPC em `0005_v2.sql`, testes SQL, `SUBCATEGORY_ON_ACCOUNTS = true`, campos no modal de avulso (7.1). |
| V2 | **Arquivo de obras**: aba "Todas" contava e listava também obras **ativas/em andamento** ("Todas (4)"), inclusive no filtro de ano. | `Arquivo.tsx`: "Todas" = arquivadas (`!isOpenStatus`) na contagem, lista e anos. |
| V3 | Ambiente de teste com cluster `SQL_ASCII`: `upper('í')` não funcionava (seed mostrava "FAMíLIA"), diferente do Supabase (UTF8). | `initdb -E UTF8 --locale=C.UTF-8` em `supabase/tests/run.sh` e `e2e/stack/start.sh`. |
| V4 | Bundle inicial voltou a passar de 500 kB (583 kB) com o código da V2 no layout (alertas, cadastros). | `vite.config.ts`: `manualChunks` para supabase/react/react-query/date-fns (index 92 kB); bundle de produção conferido com `vite preview` (login + páginas V2 sem erros). |
| V5 | Inputs nativos de data apareciam como `mm/dd/yyyy` nos screenshots (Chromium headless em inglês). | `playwright.config.ts`: `LANG/LANGUAGE=pt_BR` + `--lang=pt-BR` no Chromium (data em `dd/mm/aaaa`, como num navegador pt-BR). Só ambiente de teste. |
| V6 | `adminClient()` dos testes guardava a sessão do admin; o logout do admin pela UI (`signOut()` com escopo global, igual ao GoTrue) revoga todas as sessões → `createCompany` falhava nos specs seguintes. | `e2e/fixtures.ts`: sessão nova a cada chamada. |
| V7 | Tabela de lançamentos da caixinha sem nome acessível. | `aria-label="Lançamentos do caixa"`. |
| V8 | Texto "Tudo conciliado nesta conta. " com espaço sobrando. | Removido. |

### 7.4 Simulação de produção (V1 em uso → V2)

Cluster novo (PostgreSQL 16, UTF8) com o stub do Supabase + `instalar_tudo.sql` da V1 (commit `c512d8b`, 0001–0004) +
seed antigo (`git show 0d836e4:supabase/seed.sql`) + dados extras (2ª empresa, dois clientes com o mesmo nome, cliente
chamado "Administrativo", nomes com acento, contas com fornecedor em texto). Depois:
- `atualizar_v2.sql` executado **3 vezes**: sem erro; contagens e somas de todas as tabelas da V1 idênticas antes/depois.
- Centros de custo criados: 2 padrão por empresa + 1 por obra (nomes repetidos viram "(2)"; "Obra – Administrativo" não
  colide com o centro "Administrativo"); nenhum cliente sem centro; todas as views e o dashboard consultáveis.
- `j1_unidades.sql` 2× (idempotente); com nome ambíguo ("J1" casando duas empresas) recusa com mensagem clara.
- `05_v2_test.sql` executado em cima do banco atualizado: OK.

### 7.5 Limitações / observações
- O seed da obra CAMBOINHAS tem uma linha a mais que a planilha original (SUPERVISÃO DE OBRA 1/15, R$ 4.500,00): o saldo da
  planilha (14.993,59) aparece na 15ª linha e o saldo final é R$ 10.493,59 — o teste confere as duas coisas.
- ~~Logout é global (padrão do `supabase-js`)~~ — alterado na revisão (seção 8): "Sair" agora usa `scope: 'local'`.
- mini-GoTrue/gateway do E2E continuam sendo aproximações do Supabase (ver seção 4).
- Screenshots dependem da data atual (seed relativo a `today_br()`).

### 7.6 Resultado final das suítes (V2)

| Suite | Resultado |
|---|---|
| `npm run build` | OK — sem aviso de chunk |
| `npm run lint` | OK — 0 problemas |
| `npm test` | **92/92** |
| `bash supabase/tests/run.sh` | OK — 5 arquivos de teste + seed |
| `npm run test:e2e -- --trace off` | **61/61** (41 anteriores + 20 da V2), stack recriada do zero; screenshots 01–25 regenerados |
| Simulação V1 → V2 | OK |

## 8. Revisão da Versão 2 (15/12/2026)

Revisão crítica do trabalho do testador V2 e do sistema completo, com foco em produção (o usuário já tem
0001–0004 com dados reais e vai rodar `supabase/atualizar_v2.sql`).

### 8.1 Linha de base
Antes de qualquer mudança: `build`, `lint`, `npm test` (92/92), `supabase/tests/run.sh` e E2E (61/61) — tudo verde,
como relatado na seção 7. Os specs V2 foram lidos um a um: valores esperados calculados a partir das tabelas cruas
(não das RPCs), sem `test.skip`/`fixme`; os `waitForTimeout` restantes estão em specs de screenshot e no teste
"não reabre o Resumo do dia" (espera negativa — aceitável). Fragilidades encontradas e corrigidas: ver 8.3.

### 8.2 Segurança e atualização no Supabase real
- **Fresh install × atualização são idênticos:** `pg_dump --schema-only` de (stub + `instalar_tudo.sql` novo) e de
  (stub + `instalar_tudo.sql` da V1 `c512d8b` + `atualizar_v2.sql`) — **sem nenhuma diferença**, inclusive
  GRANTs/políticas/triggers. Ou seja: o banco de produção atualizado fica exatamente igual ao testado.
- **Default privileges do Supabase** (ALL para anon/authenticated em tabela, view, sequência e função novas): o stub
  reproduz isso; o 0005 revoga anon das 6 tabelas e 6 views novas, e o bloco final revoga EXECUTE de anon em **todas**
  as funções do schema e de authenticated nas funções de trigger. Não há sequências (uuid), mas o teste
  `04_seguranca_fuso_test.sql` agora também confere **sequências** (anon sem usage/select/update) e que **nenhuma
  `rpc_*` tem overload** (o `drop function` das assinaturas antigas + recriação; GRANT EXECUTE para authenticated
  conferido nas 7 RPCs).
- RLS em todas as tabelas, views `security_invoker`, `security definer` com `search_path` fixo (testes 04/05);
  triggers de mesma empresa cobrem party, unidade, centro de custo, conta bancária, cliente (0003) e categoria
  (0002); `matched_id` da conciliação validado pelo trigger `bank_statement_reconcile` (empresa, conta e sinal);
  `rpc_reconciliation_suggestions` é `security invoker` (RLS) e junta só candidatos da empresa da linha — E2E 08-i
  confirma `[]` para conta de outra empresa.
- **SQL Editor:** sem `create index concurrently`/`alter type ... add value`; o arquivo roda numa transação só
  (`psql -1` na simulação). Acrescentado `notify pgrst, 'reload schema'` no fim do 0005 (PostgREST enxerga colunas,
  views e RPCs novas na hora; só dispara no COMMIT). As mensagens NOTICE "... does not exist, skipping" são
  normais (documentado no README).
- **Simulação de produção** (`instalar_tudo.sql` V1 + seed antigo `0d836e4` + 2ª empresa, cliente inativo, clientes
  com nome repetido, cliente "Administrativo", acentos, contas com fornecedor em texto, avulso): `atualizar_v2.sql`
  2× → contagens e somas de 13 tabelas/views V1 idênticas antes/depois; `04_seguranca_fuso_test.sql` OK no banco
  atualizado; centros de custo "Obra – …" criados (repetidos com "(2)"); inativo → status `inativo`;
  `j1_unidades.sql` 2× idempotente.
- **Edge Function `admin-users`:** sem alteração desde a V1 (`git diff c512d8b -- supabase/functions` vazio); a
  criação de empresa por ela dispara o trigger novo dos centros de custo padrão no banco. **Não precisa republicar.**

### 8.3 Problemas encontrados e corrigidos

| # | Problema | Correção |
|---|---|---|
| R1 | **"Todas" ≠ soma das unidades** sem explicação: depois da atualização, TODOS os dados da V1 ficam sem unidade; ao escolher J1 Engenharia/Arquitetura eles "somem" e não havia como vê-los. | Pseudo-unidade **"Sem unidade"** (uuid zero): RPCs do 0005 aceitam `p_business_unit_id = '00000000-…'` (= só `business_unit_id is null`); pílula "Sem unidade" aparece só quando existem registros sem unidade; listas/alertas/Próximos vencimentos filtram `is null`; coluna Unidade mostra "Sem unidade"; tooltip em "Todas". Testes: SQL (fluxo "Sem unidade" e **Todas = Eng + Arq + Sem** no fluxo e na DRE) e E2E 08-b (as 4 pílulas; todos os KPIs, Fluxo, DRE, DRE x Caixa e Contas a Pagar; soma conferida campo a campo). |
| R2 | **Custos J1 na obra ignoravam lançamentos avulsos**: um avulso de saída com o centro "Obra – X" não entrava no custo da obra (só contas a pagar), embora o formulário de avulso ofereça centros de obra. | `obra_costs_view`/`clients_view`: custos J1 = contas a pagar + avulsos de **saída** com centro de obra (entrada não conta; caixinha intacta). Aba "Custos J1 na obra" lista as duas origens (coluna **Origem**) e filtra só por centro de custo de obra (igual à view). `FINANCE_KEYS` invalida `obra_costs_view`/`clients_view`. Teste SQL novo. |
| R3 | **Logout global**: "Sair" no computador derrubava a sessão do celular. | `signOut({ scope: 'local' })` (também no bloqueio de usuário inativo). E2E novo em 01-auth: o "Sair" chama `/logout?scope=local` (204), o token do navegador é revogado (403) e a sessão de outro "dispositivo" continua válida (200 + consulta REST). |
| R4 | **Importação de planilhas reais**: coluna "ITEM" (nº da linha) roubava a DESCRIÇÃO; cabeçalho em duas linhas (VALOR mesclado sobre CRÉDITO/DÉBITO) não era reconhecido; linha de total sem rótulo virava lançamento; pasta com várias abas lia só a 1ª. | Prioridade de alias por coluna; cabeçalho de 2 linhas; linha só com números ignorada; lê a 1ª aba que tem o cabeçalho. 3 testes unitários + E2E (08-h) com .xlsx de 2 abas, título e "VALOR" mesclados (`columnSpan`/`rowSpan`), valores "R$ 45.000,00" em texto, linhas vazias e TOTAL com/sem rótulo. |
| R5 | "Hoje" do frontend usava o relógio local do navegador; o banco usa `today_br()`. | `todayISO()` no fuso America/Sao_Paulo (teste unitário com relógio às 23:30 de Brasília / 02:30 UTC). |
| R6 | "Próximos vencimentos" sem ordem estável para contas com a mesma data (E2E 07 comparando admin × usuário falhou 1×). | Ordenação determinística (data, pagar/receber, descrição, id) e `order('id')` nos alertas. |
| R7 | Formulários de modal reiniciados em `useEffect` (depois do paint): texto digitado logo ao abrir podia ser apagado (falha intermitente no E2E 08-f, "Informe o nome."). | Reset em `useLayoutEffect` nos 8 modais de formulário. |
| R8 | `rowCells()` dos E2E lia a linha sem esperar (falha intermitente em 08-d). | `rowCells` aguarda a linha ficar visível. |
| R9 | README desatualizado (instalação falava em 4 migrations) e sem guia de atualização. | Seção **"Atualizando para a Versão 2"** (passo a passo para leigo, primeiros passos, "Todas × Sem unidade", Edge Function) + tabela de problemas comuns da V2. |

Visual: screenshots 01–25 e mobile regenerados e inspecionados (tema escuro, verde `#009D71`, textos pt-BR, sem
overflow em 390px — conferido pelos specs 08-a); a pílula "Sem unidade" aparece nas telas com seletor de unidade
(o seed tem lançamentos sem unidade).

### 8.4 Riscos restantes
- O stub/mini-GoTrue continuam aproximações do Supabase (seção 4); a equivalência do schema foi provada por dump,
  mas o SQL Editor real não foi executado daqui.
- Linhas de dados com célula **mesclada na vertical** (ex.: mesmo favorecido para 2 linhas) chegam com o favorecido
  vazio na 2ª linha (o import não "preenche para baixo" para não inventar dados) — aparece na pré-visualização.
- Conciliação manual permite casar valores diferentes (tarifas/juros); a diferença fica visível no card da conta.

### 8.5 Resultado final das suítes (após as correções)

| Suite | Resultado |
|---|---|
| `npm run build` | OK — sem aviso de chunk |
| `npm run lint` | OK — 0 problemas |
| `npm test` | **96/96** (92 + 3 de planilha real + 1 de fuso) |
| `bash supabase/tests/run.sh` | OK — 5 arquivos + seed (novos: sequências/anon, RPC sem overload, "Sem unidade", Todas = soma, custos J1 com avulso) |
| `npm run test:e2e -- --trace off` | **62/62** (61 + logout local), stack recriada do zero; screenshots 01–25 e mobile regenerados |
| Simulação V1 → V2 (`atualizar_v2.sql` 2×) | OK — dados V1 intactos, segurança OK, `j1_unidades.sql` idempotente |
| Schema fresh × atualizado (`pg_dump -s`) | idênticos |

