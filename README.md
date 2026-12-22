# Prumo — Gestão financeira de empresas e obras

Sistema financeiro web para empresas (contas a pagar/receber, fluxo de caixa, DRE e comparativo DRE x Caixa) e para o controle de **clientes/obras** (caixa do cliente e orçamento — itens comprados abatem automaticamente o caixa do cliente).

- **Frontend:** Vite + React 18 + TypeScript + Tailwind CSS 3, react-router-dom 6, TanStack Query 5, recharts, lucide-react, date-fns.
- **Backend:** Supabase (Postgres + Auth + RLS + Edge Functions em Deno).
- **Design:** tema escuro inspirado no FinPoint (navegação em pílulas no topo, cards `#18181A`, acento verde `#009D71`, fonte Inter).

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

## Colocando em produção (Supabase + Vercel) — passo a passo

Siga **na ordem**. Tempo estimado: 20–30 minutos. Você precisa de uma conta no
[Supabase](https://supabase.com), uma na [Vercel](https://vercel.com) e o código
deste projeto num repositório do GitHub.

### Passo 1 — Criar o projeto no Supabase

1. No painel do Supabase clique em **New project**, escolha um nome, uma senha
   forte para o banco e a região **South America (São Paulo)**.
2. Aguarde o projeto ficar pronto (1–2 minutos).
3. Em **Project Settings → API** (ou **API Keys**) anote:
   - **Project URL** (ex.: `https://abcd1234.supabase.co`);
   - a chave **anon public** (ou a *publishable key* `sb_publishable_...`).
   Essas duas são públicas (vão para o navegador). **Nunca** use a `service_role`
   / *secret key* no frontend.

### Passo 2 — Criar o banco (migrations)

As migrations ficam em `supabase/migrations/` e devem ser aplicadas **uma única
vez, em ordem**: `0001_core.sql` → `0002_empresa.sql` → `0003_cliente.sql` →
`0004_relatorios.sql` → `0005_v2.sql`.

> **Já usa o Prumo (versão 1)?** Não rode `instalar_tudo.sql` de novo: siga
> [Atualizando para a Versão 2](#atualizando-para-a-versão-2).

**Opção A — arquivo único (mais simples):** abra **SQL Editor → New query**,
cole **todo** o conteúdo de `supabase/instalar_tudo.sql` (as 12 migrations juntas,
já na ordem) e clique em **Run**. Pronto — pule para o Passo 3.

**Opção A2 — pelo painel, arquivo por arquivo:**
1. Abra **SQL Editor → New query**.
2. Abra o arquivo `supabase/migrations/0001_core.sql` no GitHub/editor, copie
   **todo** o conteúdo, cole no SQL Editor e clique em **Run**. Deve aparecer
   "Success. No rows returned".
3. Repita (nova query) para `0002`, `0003`, `0004`, `0005`, `0006`, `0007`, `0008`, `0009`, `0010`, `0011` e `0012`, nessa ordem.
4. Se algum arquivo der erro, **não** siga adiante: confira se a ordem foi
   respeitada. Rodar o mesmo arquivo duas vezes dá erro "already exists" (é
   esperado — cada arquivo só roda uma vez).

**Opção B — Supabase CLI:**
```bash
npx supabase login
npx supabase link --project-ref SEU_PROJECT_REF   # o "abcd1234" da Project URL
npx supabase db push                              # aplica 0001..0012 em ordem
```

Opcional: rode `supabase/seed.sql` no SQL Editor para criar a empresa de
demonstração "J1 Construções Demo" (veja o cabeçalho do arquivo para vincular um
usuário a ela). Não rode em produção real se não quiser dados de exemplo.

> O "hoje" do sistema (status **vencido**, datas padrão, cards do mês) é calculado
> no fuso de **Brasília** pela função `public.today_br()` — o banco do Supabase roda
> em UTC, mas uma conta que vence hoje só fica "vencida" amanhã, no horário do Brasil.

### Passo 3 — Publicar a Edge Function `admin-users`

É ela que cria empresas e usuários a partir da tela **Admin** (precisa da chave
*service role*, que existe apenas no servidor do Supabase). Pelo terminal, na
pasta do projeto:

```bash
npx supabase login                                # se ainda não fez
npx supabase link --project-ref SEU_PROJECT_REF
npx supabase functions deploy admin-users
```

**Sem terminal (pelo painel):** em **Edge Functions → Deploy a new function →
Via Editor**: na lista **FILES** o arquivo deve se chamar **`index.ts`** (não
renomeie); apague o código de exemplo dele e cole todo o conteúdo de
`supabase/functions/admin-users/index.ts`. No campo **Function name** (embaixo,
ao lado do botão) troque o nome sugerido por **`admin-users`** e clique em
**Deploy function**. (Erro "Entrypoint path does not exist" = o arquivo não se
chama `index.ts`.)
Depois, nos detalhes da função, desligue **Verify JWT with legacy secret**
(equivale ao `verify_jwt = false` do `config.toml`).

- `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` são injetadas
  automaticamente pelo Supabase — **não** é preciso cadastrar segredos.
- O arquivo `supabase/config.toml` já define `verify_jwt = false` para essa
  função: a própria função valida o token do usuário e exige que ele seja
  **admin** ativo (qualquer outro recebe 401/403). Isso a deixa compatível com as
  chaves novas e legadas do Supabase.
- Confira em **Edge Functions** no painel que `admin-users` aparece como *Active*.

### Passo 4 — Configurar a autenticação

Em **Authentication**:
1. **Sign In / Providers → Email**: mantenha *Email* habilitado e **desligue
   "Allow new users to sign up"** (cadastro público). Os usuários são criados
   apenas pelo administrador, na tela Admin.
2. **URL Configuration**: preencha **Site URL** com o endereço do site na Vercel
   (ex.: `https://prumo.vercel.app`) — você o terá no Passo 6; volte aqui depois.
   Se usar domínio próprio, adicione-o também em **Redirect URLs**.

### Passo 5 — Criar o primeiro administrador

1. **Authentication → Users → Add user → Create new user**: informe e-mail e
   senha (mínimo 8 caracteres) e marque **Auto Confirm User**.
2. Abra `supabase/bootstrap_admin.sql`, troque `admin@exemplo.com.br` pelo e-mail
   do passo anterior, cole no **SQL Editor** e clique em **Run**. O resultado
   mostra o usuário com `role = admin`.

### Passo 6 — Publicar o frontend na Vercel

1. Na Vercel: **Add New → Project** e importe o repositório do GitHub.
2. *Framework Preset*: **Vite** (detectado automaticamente; o `vercel.json` do
   projeto já define build `npm run build`, saída `dist` e o *rewrite* de SPA
   para que links como `/empresa/dre` funcionem ao recarregar a página).
3. Em **Environment Variables** cadastre (para *Production* e *Preview*):

   | Nome | Valor |
   |---|---|
   | `VITE_SUPABASE_URL` | Project URL do Passo 1 |
   | `VITE_SUPABASE_ANON_KEY` | chave anon / publishable do Passo 1 |

4. Clique em **Deploy**. Ao terminar, copie a URL do site e coloque-a no
   **Site URL** do Supabase (Passo 4.2).
   > Variáveis `VITE_*` são lidas **no build**: se alterá-las depois, faça um
   > *Redeploy* na Vercel.

### Passo 7 — Primeiro acesso

1. Abra o site, entre com o administrador → você cai em **Admin → Empresas &
   Usuários**.
2. Clique em **Nova empresa**, preencha os dados da empresa e do primeiro usuário
   (perfil *Administrador da empresa*). A senha gerada aparece uma única vez —
   copie e envie ao usuário.
3. O usuário da empresa entra no mesmo site e vai direto para **Empresa → Visão
   geral**. Cada empresa só enxerga os próprios dados (garantido pelo banco, via RLS).
4. **O administrador pode ver (e operar) o financeiro de qualquer empresa.** Ele
   tem as abas **Empresa**, **Cliente** e **Admin**; no topo aparece a pílula
   **"Visualizando: <empresa>"** — clique nela para buscar e escolher qualquer
   empresa cadastrada (as inativas aparecem marcadas). Tudo o que o admin vê ou
   lança (contas, caixa, clientes, orçamento) vale para a empresa selecionada. Na
   tela Admin, o botão **Ver financeiro** de cada empresa faz o mesmo atalho. A
   escolha fica salva no navegador; por padrão é a primeira empresa ativa em
   ordem alfabética. Sem nenhuma empresa cadastrada, as telas de Empresa/Cliente
   pedem para cadastrar uma em Admin.
   > Atualização sem SQL: essa mudança é só no frontend (faça o *Redeploy* na
   > Vercel). O banco já aplicado com `instalar_tudo.sql` não precisa ser alterado.

![Seletor de empresa do administrador](docs/screenshots/15-admin-seletor-empresa.png)

### Problemas comuns

| Sintoma | Causa provável |
|---|---|
| Tela de login avisa "Supabase não configurado" | Variáveis `VITE_*` ausentes na Vercel (ou sem *Redeploy* após cadastrá-las). |
| "E-mail ou senha inválidos." | Senha errada, ou o usuário não foi confirmado (marque *Auto Confirm User*). |
| "Perfil não encontrado" ao entrar | Usuário criado **antes** das migrations: rode o `bootstrap_admin.sql` (para o admin) ou recrie-o pela tela Admin. |
| Tela Admin mostra "Não foi possível contactar o servidor" | A Edge Function `admin-users` não foi publicada (Passo 3). |
| Recarregar uma página dá 404 na Vercel | O `vercel.json` não foi enviado ao repositório. |

## Atualização "Mover saídas do caixa para o Orçamento" (dez/2026)

- Na Caixa da Obra e no Orçamento aparece o aviso **"Saídas fora do Orçamento"** quando há saídas lançadas direto no caixa (ex.: planilha importada antes da mudança).
- O botão **Mover para o Orçamento** transforma todas essas saídas em itens **comprados**, com os mesmos dados. O saldo do caixa não muda.

Rode **uma vez** [`supabase/atualizar_saidas_para_orcamento.sql`](supabase/atualizar_saidas_para_orcamento.sql) no SQL Editor (cole tudo → Run).

## Atualização "Tipo do cliente: Projeto ou Obra" (dez/2026)

- O cadastro de cliente tem o campo **Tipo**:
  - **Projeto** vai direto para a unidade **J1 Arquitetura** e não tem Caixa Nº. Fica só em Cadastros → Clientes.
  - **Obra** vai direto para a unidade **J1 Engenharia** e entra automaticamente na **Caixa da Obra**, com o próximo Caixa Nº.
- O **Novo cliente** da Caixa da Obra cadastra sempre como Obra.
- Cadastros → Clientes ganhou a coluna **Tipo** e o filtro por tipo.
- Clientes que já existiam ficam como **Obra**.
- **Contas a Receber → Parcelas:** a 1ª parcela vence no "1º vencimento"; as demais têm a data escolhida pelo usuário (o sistema sugere uma por mês). Excluir uma parcela exclui todas as parcelas do mesmo recebimento (e o saldo do cliente em Cadastros → Clientes acompanha).
- **Cadastros → Clientes:** a coluna **Saldo a receber** mostra o que o cliente ainda deve no Contas a Receber (em aberto, recebido de total e vencido).
- **Importar planilha (Caixa da Obra):** as **entradas** vão para o caixa e as **saídas** viram itens **comprados** no **Orçamento**, que abatem o caixa automaticamente.
- **Caixa da Obra → Relatório:** gera o PDF **"Resumo de Caixa de Obra"** (logo da J1, Caixa Nº, cliente, obra, início e data) com todos os lançamentos, o saldo acumulado e os totais, pronto para enviar ao cliente. Créditos saem em negrito e saldo negativo em vermelho, como na planilha.

Quem já tem a atualização "Estrelas dos fornecedores" roda **uma vez**
[`supabase/atualizar_tipo_cliente.sql`](supabase/atualizar_tipo_cliente.sql) no SQL Editor (cole tudo → Run).

## Atualização "Estrelas, totais filtrados e entradas simples" (dez/2026)

- **Estrelas dos fornecedores:** em Cadastros → Fornecedores (e Prestadores/Colaboradores), avalie de 1 a 5 estrelas direto na lista ou no cadastro.
  - A lista abre em **Ranking** (melhor avaliado primeiro). Também dá para ordenar por total pago ou por nome.
  - O seletor de fornecedor (Contas a Pagar, Orçamento) mostra os melhores avaliados primeiro, com as estrelas.
  - Na lista do Contas a Pagar, as estrelas aparecem abaixo do fornecedor.
- **Contas a Pagar / Receber:** novo filtro de **Subcategoria**. Ao filtrar por categoria, subcategoria, fornecedor, centro de custo ou busca, os cards de cima mostram **só os valores filtrados** ("Total filtrado").
- **Orçamento (comprados) da Caixa da Obra:** filtros de **Categoria** e **Subcategoria**. Com filtro, aparece acima da tabela o **total comprado filtrado**, a quantidade de itens e o % do total comprado.
- **Entradas da Caixa da Obra:** o formulário pede só **Tipo de entrada**, **Valor**, **Data** e **Forma em que foi creditado** (com o **Banco creditado**). Não há mais parcelas no caixa.
  - Parcelas já lançadas no Contas a Receber continuam no quadro **Parcelas a receber** e entram no caixa quando recebidas.

Quem já tem a atualização "Caixa da Obra: entradas em parcelas" roda **uma vez**
[`supabase/atualizar_avaliacao_fornecedores.sql`](supabase/atualizar_avaliacao_fornecedores.sql) no SQL Editor (cole tudo → Run).

## Atualização "Caixa da Obra: entradas em parcelas" (dez/2026)

- O **Novo lançamento** da Caixa da Obra passa a ser só de **entrada**. As saídas vêm dos itens **comprados** do Orçamento.
- Saídas manuais lançadas antes desta mudança continuam no caixa e podem ser editadas.
- **Entrada com 1 parcela:** entra direto no caixa, como antes.
- **Entrada com 2 ou mais parcelas:** vira contas no **Contas a Receber**, vinculadas à obra.
  - Cada parcela entra no caixa da obra quando é **recebida**. Se o recebimento for estornado ou a conta excluída, ela sai do caixa.
  - A Caixa da Obra mostra o quadro **Parcelas a receber**.
  - A entrada gerada aparece com a etiqueta **Contas a Receber**. Ela só muda pelo Contas a Receber.

Quem já tem a atualização "Parcelas no Contas a Receber" roda **uma vez**
[`supabase/atualizar_caixa_obra_parcelas.sql`](supabase/atualizar_caixa_obra_parcelas.sql) no SQL Editor (cole tudo → Run).

## Atualização "Parcelas no Contas a Receber" (dez/2026)

- **Parcelas:** ao criar uma conta a receber, informe o número de **Parcelas**, o **Valor total** e o **1º vencimento**.
  - O sistema cria uma conta por parcela, com vencimentos mensais e a descrição "… (1/3)".
  - Todas as parcelas guardam a **mesma competência**. Assim, o valor total do projeto entra na **DRE** no mês de competência.
  - Cada parcela entra no **Fluxo de Caixa** quando vence (projetado) ou quando é recebida (realizado).
- Novas subcategorias de receita: **Serviços › Projeto** e **Serviços › Vistoria**.
- O campo **Cliente** do Contas a Receber não mostra mais fornecedores e prestadores de serviço. Ele sugere os clientes das obras e os nomes já usados.
- O **centro de custo** saiu do Contas a Receber (formulário, filtro e coluna).
- **Caixa da Obra → Novo cliente:** ao digitar o nome, aparecem os clientes que já existem no sistema. Ao escolher um, o CPF/CNPJ, o telefone e o e-mail são copiados.

Quem já tem a atualização "Plano de contas" roda **uma vez** [`supabase/atualizar_parcelas_receber.sql`](supabase/atualizar_parcelas_receber.sql)
no SQL Editor (cole tudo → Run).

## Atualização "Plano de contas" (dez/2026)

Contas a Pagar, DRE e Fluxo de Caixa passam a usar **categorias com subcategorias**:

| Categoria | Subcategorias |
| --- | --- |
| 1 Operacionais | Manutenção, Limpeza e Descartáveis, Papelaria, Insumos de Cozinha, Aluguel de Impressora, Rastreamento Veículo |
| 2 Administrativas | Pro Labore, Certificação, Domínio, Anuidade Crea |
| 3 Marketing | Publicidade e Propaganda |
| 4 Financeiros | Tarifas Bancárias, Impostos |
| 5 Pessoal | Salário, 13º Terceiro, Ajuda de Custo, FGTS, INSS, Rescisão |
| 6 Cto | Aluguel |
| 7 Utilities | Internet, Plano Celular |
| 8 Terceiros | Contabilidade, Assessoria de Advocacia, Prestador de Serviço |

- No lançamento escolhe-se a **Categoria** e depois a **Subcategoria**.
- A DRE abre cada categoria nas subcategorias. O Fluxo de Caixa ganhou o quadro **Por categoria**.
- As categorias podem ser editadas em **Cadastros → Configurações → Categorias**.
- Lançamentos das categorias antigas são movidos para as novas:
  - Aluguel → Cto › Aluguel
  - Salários → Pessoal › Salário
  - Juros e tarifas → Financeiros › Tarifas Bancárias
  - Impostos sobre vendas e IRPJ/CSLL → Financeiros › Impostos
- **Impostos** entra na DRE como **Deduções**.
- Materiais, Mão de obra e as receitas (Vendas, Serviços, Rendimentos) continuam.
- O **banco** passa a ser pedido em qualquer forma de pagamento, menos Dinheiro, quando a empresa tem bancos cadastrados.

Quem já tem a atualização "Débito em conta" roda **uma vez** [`supabase/atualizar_plano_de_contas.sql`](supabase/atualizar_plano_de_contas.sql)
no SQL Editor (cole tudo → Run). Rodar de novo não causa problema.

## Atualização "Débito em conta" (dez/2026)

Forma de pagamento **Débito em conta**: ao escolhê-la, o sistema pede o **banco** (cadastrado em Cadastros → Bancos)
e mostra o banco nas listas de Contas a Pagar/Receber, na **Caixa da Obra** e no **Orçamento**. Nesta mesma versão o
status "Orçado" saiu do orçamento (todo item lançado é uma compra e abate no caixa) e o menu "Cliente" passou a se
chamar **Caixa da Obra**.

Quem já tem a Versão 2 roda **uma vez** [`supabase/atualizar_debito_em_conta.sql`](supabase/atualizar_debito_em_conta.sql)
no SQL Editor (cole tudo → Run). É aditivo e pode ser rodado de novo. A conta bancária da caixa da obra é informativa:
não entra no saldo dos bancos nem na conciliação.

## Atualizando para a Versão 2

A Versão 2 traz **unidades de negócio** (J1 Engenharia / J1 Arquitetura), **centros de custo** (custos da J1
alocados na obra), **contas bancárias e conciliação bancária**, **cadastros** (fornecedores, colaboradores,
prestadores), **status e arquivo de obras**, a **caixinha no formato da planilha** (com importação/exportação
Excel) e os **alertas do dia** no Dashboard. Se você já usa o sistema (rodou o `instalar_tudo.sql` antigo), faça
**uma vez**, nesta ordem:

**1. Atualizar o banco (obrigatório, ~1 minuto)**
1. No Supabase, abra **SQL Editor → New query**.
2. Abra o arquivo [`supabase/atualizar_v2.sql`](supabase/atualizar_v2.sql), copie **todo** o conteúdo, cole no
   editor e clique em **Run**.
3. Deve aparecer *"Success. No rows returned"*. Avisos (NOTICE) do tipo *"... does not exist, skipping"* são
   normais. Se aparecer um **erro** (ERROR), nada foi alterado (a atualização roda inteira ou não roda) — anote a
   mensagem e veja a tabela abaixo.

   A atualização **não apaga nem altera** contas, clientes, caixas e orçamentos já cadastrados: só cria tabelas e
   colunas novas, recria os relatórios e cria os centros de custo ("Administrativo", "Comercial" e um
   "Obra – <cliente>" para cada cliente). Rodar de novo por engano não causa problema.

**2. Criar as unidades J1 Engenharia e J1 Arquitetura (opcional)**
1. Nova query no SQL Editor; cole o conteúdo de [`supabase/j1_unidades.sql`](supabase/j1_unidades.sql).
2. No topo do script, troque `'J1'` em `v_nome_empresa` por um trecho do **nome da sua empresa** como está
   cadastrado (ex.: `'J1 Constru'`). Se quiser que as obras atuais **não** sejam ligadas à J1 Arquitetura, troque
   `v_atribuir_obras` para `false`.
3. **Run.** A mensagem final diz quantas obras foram ligadas à J1 Arquitetura. (Dá para criar/editar unidades
   também pela tela **Cadastros → Configurações → Unidades de negócio**.)

**3. Publicar o site novo** — a Vercel publica sozinha quando o código novo chega ao GitHub. Se não publicar, em
**Vercel → Deployments** clique nos três pontinhos do último deploy → **Redeploy**.

**4. Recarregar o navegador** — abra o site e aperte **Ctrl+F5** (no Mac, **Cmd+Shift+R**) para não ficar com a
versão antiga em cache. No celular, feche e abra a aba.

**5. Primeiros passos na V2**
1. **Cadastros → Bancos** (ou **Conciliação → Nova conta bancária**): cadastre cada conta (banco, agência, conta, PIX) com o
   **saldo inicial** e a **data** desse saldo (ex.: o saldo do extrato no dia 1º). É a base da conciliação.
2. **Cadastros → Configurações → Unidades de negócio:** confira J1 Engenharia / J1 Arquitetura (passo 2).
3. **Cadastros → Fornecedores / Colaboradores / Prestadores de Serviço:** cadastre quem você paga (CPF/CNPJ, PIX,
   dados bancários). Nas contas a pagar e na caixinha você passa a escolher o cadastro.
4. **Cliente → Caixa do Cliente → Importar:** importe a planilha "RESUMO DE CAIXA DE OBRA" (.xlsx ou .csv). O
   sistema acha o cabeçalho (FAVORECIDO, CATEGORIA, SUB-CATEGORIA, DESCRIÇÃO, PGTº, CRÉDITO, DÉBITO), ignora
   títulos, linhas vazias e a linha TOTAL, aceita valores como "R$ 45.000,00" e mostra uma pré-visualização antes
   de gravar.
5. **Empresa → Conciliação → Importar extrato:** importe o extrato do banco (OFX ou CSV) e concilie as linhas com
   as contas pagas/recebidas.

> **"Todas" × "Sem unidade":** no seletor de unidade, **Todas** soma as unidades **e** os lançamentos sem
> unidade. Depois da atualização, tudo que já existia fica "sem unidade"; a pílula **Sem unidade** mostra
> exatamente esses registros (para você classificar aos poucos, editando a conta e escolhendo a unidade). Ela some
> quando não houver mais nada sem unidade.

> **Edge Function:** a `admin-users` **não** muda na V2 — não precisa publicar de novo.

### Problemas comuns na V2

| Sintoma | Causa provável / solução |
|---|---|
| Telas novas (Conciliação, Cadastros, Arquivo) mostram erro "relation ... does not exist" ou "Could not find the table" | O `atualizar_v2.sql` ainda não foi rodado (passo 1). |
| Erro "column ... does not exist" logo depois de atualizar | O site carregou antes do banco: aguarde 1 minuto e aperte **Ctrl+F5**. |
| O seletor "Unidade" não aparece no topo | A empresa ainda não tem unidades: rode o `j1_unidades.sql` (passo 2) ou crie em Cadastros → Configurações. |
| Ao rodar `j1_unidades.sql`: "Nenhuma empresa com ... no nome" ou "Mais de uma empresa" | Ajuste `v_nome_empresa` com um trecho do nome que identifique só a sua empresa. |
| Valores de J1 Engenharia + J1 Arquitetura não batem com "Todas" | Há lançamentos sem unidade (normal depois da atualização) — veja a pílula **Sem unidade**. |
| Ao salvar uma conta: "Registro relacionado (...) inválido para esta empresa" | O fornecedor/banco/centro de custo escolhido é de outra empresa (admin com outra empresa selecionada). Selecione a empresa certa no topo. |
| Importar planilha: "Cabeçalho não encontrado" | A planilha não tem a linha com CRÉDITO/DÉBITO e pelo menos mais duas colunas (FAVORECIDO, CATEGORIA, DESCRIÇÃO...). Formato `.xls` antigo não é aceito: salve como `.xlsx` ou `.csv`. |
| Conciliação: diferença entre "Saldo sistema" e "Saldo extrato" | Saldo inicial/data da conta diferente do extrato, ou lançamentos ainda não conciliados/sem conta bancária. |
| O "Resumo do dia" não abre | Ele abre **uma vez por dia** e só quando há contas vencendo hoje ou atrasadas. O sino do topo mostra a mesma lista a qualquer hora. |

## Desenvolvimento local

Requisitos: Node.js 18+ (recomendado 20/22).

```bash
npm install
cp .env.example .env      # preencha com a URL e a anon key de um projeto Supabase
npm run dev
```

> Sem essas variáveis a aplicação abre, mas a tela de login exibe um aviso e o
> acesso fica desabilitado.

## Scripts npm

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

Outros provedores (Netlify, Cloudflare Pages): o build é estático (`dist/`); configure as mesmas variáveis `VITE_*` e um *rewrite* de SPA (todas as rotas → `index.html`).
