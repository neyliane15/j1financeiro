import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeftRight,
  Ban,
  CheckCircle2,
  FilePlus2,
  Landmark,
  Link2,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  IconButton,
  Input,
  Modal,
  PageHeader,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  cn,
  useToast,
} from '@/components/ui'
import { BankModal } from '@/components/cadastros/BankAccounts'
import { BusinessUnitSwitcher } from '@/components/empresa/BusinessUnitSwitcher'
import { AccountFormModal } from '@/components/empresa/AccountsPage'
import { CashTransactionModal } from '@/components/empresa/CashTransactionModal'
import { QueryError, Skeleton, TableSkeleton, friendlyError, useCategories } from '@/components/empresa/shared'
import { UnitName, useBankAccounts } from '@/components/empresa/lookups'
import {
  KIND_LABEL,
  pickAutoMatches,
  reconcileLine,
  setLineStatus,
  useBalances,
  useInvalidateRecon,
  useMatchedInfo,
  useStatementLines,
  useSuggestions,
} from '@/components/empresa/conciliacao/api'
import { ImportStatementModal } from '@/components/empresa/conciliacao/ImportStatementModal'
import { ManualMatchModal } from '@/components/empresa/conciliacao/ManualMatchModal'
import { TransferModal, TransfersTab } from '@/components/empresa/conciliacao/TransfersTab'
import { formatBRL, formatDate, parseISODate } from '@/lib/format'
import { useBusinessUnit } from '@/hooks/useBusinessUnit'
import type { BankAccount, BankAccountBalance, BankStatementLine, ReconciliationSuggestion } from '@/lib/types'
import { differenceInCalendarDays } from 'date-fns'

type LineFilter = 'pendente' | 'conciliado' | 'ignorado' | 'todas'
type CreateKind = 'pagar' | 'receber' | 'avulso' | 'transferencia'

export default function Conciliacao() {
  const [params, setParams] = useSearchParams()
  const bu = useBusinessUnit()
  const tab = params.get('aba') === 'transferencias' ? 'transferencias' : 'extrato'
  const setParam = (k: string, v: string | null) =>
    setParams(
      (prev) => {
        const n = new URLSearchParams(prev)
        if (v) n.set(k, v)
        else n.delete(k)
        return n
      },
      { replace: true },
    )

  const balances = useBalances()
  const bankAccounts = useBankAccounts()
  const visible = useMemo(
    () =>
      (balances.data ?? []).filter(
        (b) =>
          (b.active ?? true) &&
          (!bu.selectedId || !b.business_unit_id || b.business_unit_id === bu.selectedId),
      ),
    [balances.data, bu.selectedId],
  )
  const selectedId = visible.find((b) => b.bank_account_id === params.get('conta'))?.bank_account_id ?? visible[0]?.bank_account_id ?? null
  const selected = visible.find((b) => b.bank_account_id === selectedId) ?? null

  const [importing, setImporting] = useState(false)
  const [newBank, setNewBank] = useState(false)

  return (
    <div className="space-y-5">
      <BankModal open={newBank} onClose={() => setNewBank(false)} bank={null} />
      <BusinessUnitSwitcher />
      <PageHeader
        title="Conciliação bancária"
        subtitle="Importe o extrato do banco e confira com os lançamentos do sistema"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" icon={<Plus size={16} />} onClick={() => setNewBank(true)}>
              Nova conta bancária
            </Button>
            <Link
              to="/cadastros/bancos"
              className="inline-flex h-10 items-center gap-2 rounded-full border border-edge px-4 text-sm font-medium text-fg transition-colors hover:bg-hover"
            >
              <Settings2 size={15} aria-hidden /> Gerenciar bancos
            </Link>
          <div role="tablist" aria-label="Seções da conciliação" className="flex rounded-full border border-edge bg-card p-1">
            {[
              { v: 'extrato', l: 'Extrato', icon: Landmark },
              { v: 'transferencias', l: 'Transferências entre contas', icon: ArrowLeftRight },
            ].map((t) => (
              <button
                key={t.v}
                type="button"
                role="tab"
                aria-selected={tab === t.v}
                onClick={() => setParam('aba', t.v === 'extrato' ? null : t.v)}
                className={cn(
                  'inline-flex h-9 items-center gap-2 rounded-full px-4 text-[13px] font-medium transition-colors',
                  tab === t.v ? 'bg-white text-ink' : 'text-fg/75 hover:text-white',
                )}
              >
                <t.icon size={15} /> {t.l}
              </button>
            ))}
          </div>
          </div>
        }
      />

      {balances.isLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-40 rounded-card" />
          ))}
        </div>
      ) : balances.isError ? (
        <QueryError error={balances.error} onRetry={() => void balances.refetch()} />
      ) : visible.length === 0 ? (
        <Card>
          <EmptyState
            title="Nenhuma conta bancária cadastrada"
            description="Cadastre as contas da empresa (banco, agência, conta e saldo inicial) para importar extratos e conciliar."
            action={
              <Link to="/cadastros/bancos" className="inline-flex h-9 items-center rounded-full bg-brand px-4 text-sm font-medium text-white hover:bg-brand-dark">
                Cadastrar contas bancárias
              </Link>
            }
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" role="list" aria-label="Contas bancárias">
            {visible.map((b) => (
              <AccountCard
                key={b.bank_account_id}
                b={b}
                active={tab === 'extrato' && b.bank_account_id === selectedId}
                onSelect={() => {
                  setParam('conta', b.bank_account_id)
                  if (tab !== 'extrato') setParam('aba', null)
                }}
              />
            ))}
          </div>

          {tab === 'transferencias' ? (
            <TransfersTab accounts={bankAccounts.all} />
          ) : (
            selected && (
              <StatementPanel
                key={selected.bank_account_id}
                account={selected}
                accounts={bankAccounts.all}
                onImport={() => setImporting(true)}
              />
            )
          )}
        </>
      )}

      {importing && selected && (
        <ImportStatementModal
          account={selected}
          accountNumber={bankAccounts.byId.get(selected.bank_account_id)?.account_number}
          onClose={() => setImporting(false)}
        />
      )}
    </div>
  )
}

function AccountCard({ b, active, onSelect }: { b: BankAccountBalance; active: boolean; onSelect: () => void }) {
  const ok = Math.abs(b.diferenca) < 0.005
  return (
    <button
      type="button"
      role="listitem"
      aria-pressed={active}
      aria-label={`Conta ${b.name}`}
      onClick={onSelect}
      className={cn(
        'flex flex-col gap-4 rounded-card border bg-card p-5 text-left transition-colors',
        active ? 'border-brand ring-1 ring-brand/40' : 'border-line hover:border-white/20',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-full', active ? 'bg-brand text-white' : 'bg-subtle text-fg')}>
            <Landmark size={18} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-medium">{b.name}</p>
            <p className="truncate text-xs text-muted">
              {b.bank_name || 'Banco não informado'}
              {b.business_unit_id && (
                <>
                  {' · '}
                  <UnitName id={b.business_unit_id} />
                </>
              )}
            </p>
          </div>
        </div>
        {b.linhas_pendentes > 0 ? (
          <Badge variant="pendente">
            {b.linhas_pendentes} {b.linhas_pendentes === 1 ? 'pendente' : 'pendentes'}
          </Badge>
        ) : (
          <Badge variant="success" icon={<CheckCircle2 size={12} />}>
            Em dia
          </Badge>
        )}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Mini label="Saldo sistema" value={formatBRL(b.saldo_sistema)} bar="bg-brand" />
        <Mini label="Saldo extrato" value={formatBRL(b.saldo_extrato)} bar="bg-yellow" />
        <Mini
          label="Diferença"
          value={formatBRL(b.diferenca)}
          bar={ok ? 'bg-positive' : 'bg-negative'}
          valueClass={ok ? 'text-positive' : 'text-negative'}
        />
      </div>
      <p className="text-[11px] text-muted">
        {b.ultima_importacao ? `Última importação em ${formatDate(String(b.ultima_importacao).slice(0, 10))}` : 'Nenhum extrato importado'}
      </p>
    </button>
  )
}

function Mini({ label, value, bar, valueClass }: { label: string; value: string; bar: string; valueClass?: string }) {
  return (
    <div className="min-w-0 rounded-sub bg-subtle px-3 py-2.5">
      <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
        <span className={cn('h-2.5 w-[2px] rounded-full', bar)} />
        {label}
      </span>
      <p className={cn('mt-1 truncate text-[13px] font-medium tabular-nums', valueClass)} title={value}>
        {value}
      </p>
    </div>
  )
}

function StatementPanel({
  account,
  accounts,
  onImport,
}: {
  account: BankAccountBalance
  accounts: BankAccount[]
  onImport: () => void
}) {
  const toast = useToast()
  const accountNames = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts])
  const lines = useStatementLines(account.bank_account_id)
  const suggestions = useSuggestions(account.bank_account_id)
  const matched = useMatchedInfo(lines.data)
  const invalidate = useInvalidateRecon()
  const categories = useCategories()
  const [filter, setFilter] = useState<LineFilter>('pendente')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [manual, setManual] = useState<BankStatementLine | null>(null)
  const [creating, setCreating] = useState<BankStatementLine | null>(null)
  const [createKind, setCreateKind] = useState<{ line: BankStatementLine; kind: CreateKind } | null>(null)
  const [auto, setAuto] = useState(false)

  const all = useMemo(() => lines.data ?? [], [lines.data])
  const counts = useMemo(
    () => ({
      pendente: all.filter((l) => l.status === 'pendente').length,
      conciliado: all.filter((l) => l.status === 'conciliado').length,
      ignorado: all.filter((l) => l.status === 'ignorado').length,
      todas: all.length,
    }),
    [all],
  )
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return all
      .filter((l) => filter === 'todas' || l.status === filter)
      .filter((l) => !q || `${l.description} ${l.document ?? ''} ${formatBRL(l.amount)}`.toLowerCase().includes(q))
  }, [all, filter, search])

  const autoPicks = useMemo(() => pickAutoMatches(all, suggestions.byLine), [all, suggestions.byLine])

  async function run(key: string, fn: () => Promise<unknown>, msg: string) {
    setBusy(key)
    try {
      await fn()
      await invalidate()
      toast.success(msg)
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setBusy(null)
    }
  }

  async function runAuto() {
    setAuto(true)
    let ok = 0
    let fail = 0
    for (const p of autoPicks) {
      try {
        await reconcileLine(p.lineId, p.kind, p.recordId)
        ok++
      } catch {
        fail++
      }
    }
    await invalidate()
    setAuto(false)
    if (ok) toast.success(`${ok} ${ok === 1 ? 'linha conciliada' : 'linhas conciliadas'} automaticamente.`)
    if (fail) toast.error(`${fail} ${fail === 1 ? 'linha não pôde' : 'linhas não puderam'} ser conciliada${fail === 1 ? '' : 's'}.`)
    if (!ok && !fail) toast.info('Nenhuma sugestão exata para conciliar automaticamente.')
  }

  const reconcileAfterCreate = (line: BankStatementLine, kind: 'payable' | 'receivable' | 'cash_transaction' | 'transfer') => async (id: string) => {
    await reconcileLine(line.id, kind, id)
    await invalidate()
  }

  return (
    <Card>
      <CardHeader
        title={`Extrato · ${account.name}`}
        subtitle={`${counts.pendente} pendentes · ${counts.conciliado} conciliadas · ${counts.ignorado} ignoradas`}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              icon={<Wand2 size={15} />}
              disabled={!autoPicks.length || auto}
              loading={auto}
              onClick={() => void runAuto()}
              title="Aceita as sugestões com valor e data exatos (sem empate)"
            >
              Conciliar automaticamente{autoPicks.length ? ` (${autoPicks.length})` : ''}
            </Button>
            <Button size="sm" icon={<Upload size={15} />} onClick={onImport}>
              Importar extrato
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Filtrar linhas" className="flex flex-wrap gap-1 rounded-full border border-edge p-1">
          {(
            [
              ['pendente', 'Pendentes'],
              ['conciliado', 'Conciliadas'],
              ['ignorado', 'Ignoradas'],
              ['todas', 'Todas'],
            ] as [LineFilter, string][]
          ).map(([v, l]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={filter === v}
              onClick={() => setFilter(v)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
                filter === v ? 'bg-white text-ink' : 'text-muted hover:text-fg',
              )}
            >
              {l}
              <span className={cn('tabular-nums', filter === v ? 'text-ink/60' : 'text-muted/70')}>{counts[v]}</span>
            </button>
          ))}
        </div>
        <Input
          aria-label="Buscar no extrato"
          placeholder="Buscar descrição, documento ou valor"
          leftIcon={<Search size={16} />}
          containerClassName="min-w-[220px] flex-1"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {lines.isLoading ? (
        <TableSkeleton />
      ) : lines.isError ? (
        <QueryError error={lines.error} onRetry={() => void lines.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState
          title="Nenhum extrato importado"
          description="Importe um arquivo OFX ou CSV exportado do internet banking."
          action={
            <Button size="sm" icon={<Upload size={15} />} onClick={onImport}>
              Importar extrato
            </Button>
          }
        />
      ) : (
        <Table aria-label="Linhas do extrato">
          <THead>
            <tr>
              <TH>Data</TH>
              <TH>Descrição</TH>
              <TH align="right">Valor</TH>
              <TH align="center">Status</TH>
              <TH>Lançamento no sistema</TH>
              <TH align="right">
                <span className="sr-only">Ações</span>
              </TH>
            </tr>
          </THead>
          <TBody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-10 text-center text-sm text-muted">
                  {filter === 'pendente' && !search ? 'Tudo conciliado nesta conta.' : 'Nenhuma linha corresponde ao filtro.'}
                </td>
              </tr>
            ) : (
              rows.map((l) => {
                const sug = suggestions.byLine.get(l.id) ?? []
                const top = sug[0]
                const info = l.matched_kind && l.matched_id ? matched.data?.get(`${l.matched_kind}:${l.matched_id}`) : undefined
                return (
                  <TR key={l.id}>
                    <TD className="whitespace-nowrap tabular-nums">{formatDate(l.line_date)}</TD>
                    <TD className="min-w-[200px]">
                      <p className="font-medium">{l.description}</p>
                      {l.document && <p className="text-xs text-muted">Doc. {l.document}</p>}
                    </TD>
                    <TD numeric tone={l.amount > 0 ? 'positive' : 'negative'} className="font-medium">
                      {l.amount > 0 ? '+' : '−'}
                      {formatBRL(Math.abs(l.amount))}
                    </TD>
                    <TD align="center">
                      {l.status === 'conciliado' ? (
                        <Badge variant="success" icon={<CheckCircle2 size={12} />}>
                          Conciliado
                        </Badge>
                      ) : l.status === 'ignorado' ? (
                        <Badge variant="neutral">Ignorado</Badge>
                      ) : (
                        <Badge variant="pendente">Pendente</Badge>
                      )}
                    </TD>
                    <TD className="min-w-[220px]">
                      {l.status === 'conciliado' ? (
                        <span className="text-[13px]">
                          <span className="text-muted">{l.matched_kind ? KIND_LABEL[l.matched_kind] : ''}: </span>
                          {info?.description ?? '…'}
                          {info?.party && <span className="text-muted"> · {info.party}</span>}
                        </span>
                      ) : l.status === 'pendente' && top ? (
                        <SuggestionCell s={top} lineDate={l.line_date} more={sug.length - 1} />
                      ) : l.status === 'pendente' ? (
                        <span className="text-xs text-muted">Sem sugestão</span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </TD>
                    <TD align="right">
                      <div className="flex items-center justify-end gap-1.5">
                        {l.status === 'pendente' ? (
                          <>
                            {top && (
                              <Button
                                size="sm"
                                variant="light"
                                className="h-8 px-3"
                                icon={<Link2 size={14} />}
                                loading={busy === `ok:${l.id}`}
                                disabled={!!busy}
                                aria-label={`Conciliar: ${l.description}`}
                                onClick={() => void run(`ok:${l.id}`, () => reconcileLine(l.id, top.kind, top.record_id), 'Linha conciliada.')}
                              >
                                Conciliar
                              </Button>
                            )}
                            <IconButton size="sm" label="Buscar manualmente" icon={<Search size={14} />} onClick={() => setManual(l)} />
                            <IconButton size="sm" label="Criar lançamento a partir da linha" icon={<FilePlus2 size={14} />} onClick={() => setCreating(l)} />
                            <IconButton
                              size="sm"
                              label="Ignorar"
                              icon={<Ban size={14} />}
                              disabled={!!busy}
                              onClick={() => void run(`ig:${l.id}`, () => setLineStatus(l.id, 'ignorado'), 'Linha ignorada.')}
                            />
                          </>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 px-3"
                            icon={<RotateCcw size={14} />}
                            loading={busy === `undo:${l.id}`}
                            disabled={!!busy}
                            aria-label={`Desfazer: ${l.description}`}
                            onClick={() =>
                              void run(
                                `undo:${l.id}`,
                                () => setLineStatus(l.id, 'pendente'),
                                l.status === 'conciliado' ? 'Conciliação desfeita.' : 'Linha voltou para pendente.',
                              )
                            }
                          >
                            Desfazer
                          </Button>
                        )}
                      </div>
                    </TD>
                  </TR>
                )
              })
            )}
          </TBody>
        </Table>
      )}

      {manual && <ManualMatchModal line={manual} accountNames={accountNames} onClose={() => setManual(null)} />}

      {creating && (
        <Modal open size="sm" onClose={() => setCreating(null)} title="Criar lançamento" description={`${formatDate(creating.line_date)} · ${creating.description} · ${formatBRL(creating.amount)}`}>
          <div className="flex flex-col gap-2">
            {(creating.amount < 0
              ? ([
                  ['pagar', 'Conta a pagar (já paga)', 'Despesa com fornecedor, entra na DRE e no fluxo.'],
                  ['avulso', 'Lançamento avulso de saída', 'Tarifas, retiradas e outras saídas diretas.'],
                  ['transferencia', 'Transferência para outra conta', 'Movimentação entre contas da empresa.'],
                ] as [CreateKind, string, string][])
              : ([
                  ['receber', 'Conta a receber (já recebida)', 'Receita de cliente, entra na DRE e no fluxo.'],
                  ['avulso', 'Lançamento avulso de entrada', 'Aportes, rendimentos e outras entradas diretas.'],
                  ['transferencia', 'Transferência de outra conta', 'Movimentação entre contas da empresa.'],
                ] as [CreateKind, string, string][])
            ).map(([k, title, desc]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setCreateKind({ line: creating, kind: k })
                  setCreating(null)
                }}
                className="flex items-start gap-3 rounded-sub border border-edge bg-subtle px-4 py-3 text-left transition-colors hover:border-brand/60 hover:bg-hover"
              >
                <Sparkles size={16} className="mt-0.5 shrink-0 text-brand" />
                <span>
                  <span className="block text-sm font-medium">{title}</span>
                  <span className="block text-xs text-muted">{desc}</span>
                </span>
              </button>
            ))}
          </div>
        </Modal>
      )}

      {createKind && (createKind.kind === 'pagar' || createKind.kind === 'receber') && (
        <AccountFormModal
          kind={createKind.kind}
          row={null}
          categories={categories.data.filter((c) => c.type === (createKind.kind === 'pagar' ? 'despesa' : 'receita'))}
          clients={[]}
          initial={{
            description: createKind.line.description.slice(0, 200),
            amount: Math.abs(createKind.line.amount),
            competence_date: createKind.line.line_date,
            due_date: createKind.line.line_date,
            bank_account_id: account.bank_account_id,
            business_unit_id: account.business_unit_id ?? undefined,
            settled_date: createKind.line.line_date,
            settled_amount: Math.abs(createKind.line.amount),
          }}
          onSaved={reconcileAfterCreate(createKind.line, createKind.kind === 'pagar' ? 'payable' : 'receivable')}
          onClose={() => setCreateKind(null)}
        />
      )}
      {createKind?.kind === 'avulso' && (
        <CashTransactionModal
          row={null}
          lockType
          initial={{
            type: createKind.line.amount > 0 ? 'entrada' : 'saida',
            transaction_date: createKind.line.line_date,
            description: createKind.line.description.slice(0, 200),
            amount: Math.abs(createKind.line.amount),
            bank_account_id: account.bank_account_id,
          }}
          onSaved={reconcileAfterCreate(createKind.line, 'cash_transaction')}
          onClose={() => setCreateKind(null)}
        />
      )}
      {createKind?.kind === 'transferencia' && (
        <TransferModal
          row={null}
          accounts={accounts}
          initial={{
            from_account_id: createKind.line.amount < 0 ? account.bank_account_id : undefined,
            to_account_id: createKind.line.amount > 0 ? account.bank_account_id : undefined,
            transfer_date: createKind.line.line_date,
            amount: Math.abs(createKind.line.amount),
            description: createKind.line.description.slice(0, 200),
          }}
          onSaved={reconcileAfterCreate(createKind.line, 'transfer')}
          onClose={() => setCreateKind(null)}
        />
      )}
    </Card>
  )
}

function SuggestionCell({ s, lineDate, more }: { s: ReconciliationSuggestion; lineDate: string; more: number }) {
  const a = parseISODate(s.record_date)
  const b = parseISODate(lineDate)
  const diff = a && b ? differenceInCalendarDays(a, b) : 0
  return (
    <div className="text-[13px]">
      <p className="flex flex-wrap items-center gap-1.5">
        <Badge variant={diff === 0 ? 'brand' : 'warning'} className="px-2 py-0.5 text-[10px]">
          {diff === 0 ? 'Sugestão exata' : `Sugestão · ${diff > 0 ? '+' : '−'}${Math.abs(diff)}d`}
        </Badge>
        <span className="text-muted">{KIND_LABEL[s.kind]}</span>
      </p>
      <p className="mt-0.5 break-words">
        {s.description}
        {s.party && <span className="text-muted"> · {s.party}</span>}
        <span className="text-muted"> · {formatDate(s.record_date)}</span>
      </p>
      {more > 0 && <p className="text-[11px] text-muted">+{more} {more === 1 ? 'outra sugestão' : 'outras sugestões'}</p>}
    </div>
  )
}
