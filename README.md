# Prumo — Gestão financeira de empresas e obras

Sistema financeiro web para empresas (contas a pagar/receber, fluxo de caixa, DRE e comparativo DRE x Caixa) e para o controle de **clientes/obras** (caixa do cliente e orçamento — itens comprados abatem automaticamente o caixa do cliente).

- **Frontend:** Vite + React 18 + TypeScript + Tailwind CSS 3, react-router-dom 6, TanStack Query 5, recharts, lucide-react, date-fns.
- **Backend:** Supabase (Postgres + Auth + RLS + Edge Functions em Deno).
- **Design:** tema escuro inspirado no FinPoint (navegação em pílulas no topo, cards `#18181A`, acento laranja `#EE4B1F`, fonte Inter).

A especificação completa (rotas, modelo de dados, RPCs, design system) está em [`docs/CONTRATO.md`](docs/CONTRATO.md).

## Estrutura

```
src/
  App.tsx                 rotas + providers (React Query, Toast, Auth)
  lib/                    supabase.ts, format.ts, types.ts
  contexts/AuthContext.tsx
  hooks/                  usePeriod (período via ?inicio=YYYY-MM&fim=YYYY-MM), useSupabaseQuery
  components/ui/          Card, Button, Input, Select, Modal, Badge, Table, KpiCard, Gauge, PeriodFilter...
  components/layout/      AppLayout (topbar + abas), ProtectedRoute
  pages/                  auth/, empresa/, cliente/, admin/
supabase/
  migrations/             SQL do banco (tabelas, RLS, views, RPCs)
  functions/admin-users/  Edge Function de gestão de usuários
  bootstrap_admin.sql     promove o primeiro administrador
  seed.sql                dados de exemplo (opcional)
```

## 1. Configuração

Requisitos: Node.js 18+ (recomendado 20/22) e um projeto no [Supabase](https://supabase.com).

```bash
npm install
cp .env.example .env
```

Preencha o `.env` com os dados de **Project Settings → API** do Supabase:

```
VITE_SUPABASE_URL=https://SEU-PROJETO.supabase.co
VITE_SUPABASE_ANON_KEY=sua-anon-key
```

> Sem essas variáveis a aplicação abre normalmente, mas a tela de login exibe um aviso e o acesso fica desabilitado.

## 2. Banco de dados (migrations)

As migrations ficam em `supabase/migrations/` e devem ser aplicadas **em ordem** (`0001` → `0004`).

**Opção A — SQL Editor (painel do Supabase):** abra cada arquivo, copie o conteúdo e execute no *SQL Editor*, na ordem numérica.

**Opção B — Supabase CLI:**

```bash
npm i -g supabase            # ou: npx supabase ...
supabase login
supabase link --project-ref SEU_PROJECT_REF
supabase db push             # aplica as migrations pendentes
```

Opcional: execute `supabase/seed.sql` no SQL Editor para carregar dados de exemplo.

## 3. Edge Function `admin-users`

Usada pela tela **Admin → Empresas & Usuários** para criar empresas/usuários (requer a *service role key*, que fica apenas no servidor).

```bash
supabase functions deploy admin-users
```

As variáveis `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` já são injetadas automaticamente pelo Supabase nas Edge Functions. A função valida que o chamador é `admin`.

## 4. Primeiro administrador

1. No painel do Supabase, em **Authentication → Users → Add user**, crie um usuário com e-mail e senha (marque *Auto Confirm User*).
2. Abra `supabase/bootstrap_admin.sql`, troque o e-mail pelo do usuário criado e execute no SQL Editor. O script promove esse usuário a `admin`.
3. Faça login: o administrador é direcionado para `/admin/empresas`, onde cadastra empresas e seus usuários. Usuários de empresa entram em `/empresa`.

## 5. Scripts npm

| Script | Descrição |
|---|---|
| `npm run dev` | servidor de desenvolvimento (http://localhost:5173) |
| `npm run build` | checagem de tipos (`tsc -b`) + build de produção em `dist/` |
| `npm run preview` | serve o build de produção localmente |
| `npm run lint` | ESLint |
| `npm test` | testes unitários (Vitest) |
| `npm run typecheck` | apenas checagem de tipos |
| `npm run test:e2e` | testes E2E (Playwright) contra um "Supabase local" sem Docker (`e2e/stack/`) |

Testes SQL: `bash supabase/tests/run.sh`. Detalhes da stack E2E, casos cobertos e bugs corrigidos em [`docs/RELATORIO_TESTES.md`](docs/RELATORIO_TESTES.md).

## Deploy do frontend

O build é estático (`dist/`). Pode ser publicado em Vercel, Netlify, Cloudflare Pages etc. Configure as variáveis `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` no provedor e um *rewrite* de SPA (todas as rotas → `index.html`).
Em **Authentication → URL Configuration** do Supabase, inclua a URL do site publicado.
