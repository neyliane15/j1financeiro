# Relatório de testes — Prumo

Data: 08/12/2026 · Ambiente: Linux, Node 22, PostgreSQL 16, PostgREST 12.2.3, Deno 2.1.4, Chromium (Playwright 1.63.0).

## Resumo

| Suite | Comando | Resultado |
|---|---|---|
| Build (tsc + Vite) | `npm run build` | OK — sem aviso de chunk > 500 kB (rotas com `React.lazy`) |
| Lint | `npm run lint` | OK — 0 problemas |
| Unitários (Vitest) | `npm test` | **28/28** passando |
| SQL (RLS, triggers, relatórios) | `bash supabase/tests/run.sh` | OK — 3 arquivos de teste + seed |
| **E2E (Playwright)** | `npm run test:e2e` | **35/35** passando (~1m40s) |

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
| Gateway Node | **54321** | `e2e/stack/gateway.mjs` (sem dependências): `/rest/v1/*` → PostgREST; `/auth/v1/*` → mini-GoTrue; `/functions/v1/admin-users` → Deno (com `verify_jwt`); CORS |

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
- Fuso horário: o banco usa `current_date` do servidor (UTC no Supabase) para o status "vencido", enquanto o navegador usa o horário local (ex.: Brasil, UTC−3). Entre 21h e 0h (horário de Brasília) uma conta que vence "hoje" já pode aparecer como vencida. Não foi alterado; se for relevante, definir o fuso do banco (`alter database ... set timezone = 'America/Sao_Paulo'`) ou calcular o status no cliente.
- Screenshots dependem da data atual (o seed é relativo a `current_date`).
