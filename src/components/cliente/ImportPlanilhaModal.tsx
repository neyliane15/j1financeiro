import { useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Switch } from '@/components/ui/Switch'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/components/ui/cn'
import { useParties } from '@/components/cadastros/queries'
import { formatBRL, formatDate, todayISO } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { ClientView } from '@/lib/types'
import { readSpreadsheet } from './excel'
import { FIELD_LABEL, parsePlanilha, type ParsePlanilhaResult, type PlanilhaField } from './planilha'
import { useInvalidateCliente } from './queries'
import { normalizeText } from './utils'

export interface ImportPlanilhaModalProps {
  open: boolean
  onClose: () => void
  client: ClientView
  /** saldo atual do caixa (para mostrar o saldo após a importação) */
  currentBalance: number
}

const CHUNK = 200

export function ImportPlanilhaModal({ open, onClose, client, currentBalance }: ImportPlanilhaModalProps) {
  const toast = useToast()
  const invalidate = useInvalidateCliente()
  const parties = useParties()
  const fileId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [rawRows, setRawRows] = useState<unknown[][] | null>(null)
  const [fileName, setFileName] = useState('')
  const [defaultDate, setDefaultDate] = useState(todayISO())
  const [linkParties, setLinkParties] = useState(true)
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)

  const result: ParsePlanilhaResult | null = useMemo(
    () => (rawRows ? parsePlanilha(rawRows, { defaultDate }) : null),
    [rawRows, defaultDate],
  )
  const valid = useMemo(() => (result?.rows ?? []).filter((r) => !r.errors.length && r.type), [result])
  const invalid = (result?.rows.length ?? 0) - valid.length
  const partyByName = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of parties.data ?? []) if (p.active) m.set(normalizeText(p.name), p.id)
    return m
  }, [parties.data])
  const linkedCount = linkParties ? valid.filter((r) => r.supplier && partyByName.has(normalizeText(r.supplier))).length : 0

  function reset() {
    setRawRows(null)
    setFileName('')
    setReadError(null)
    setDefaultDate(todayISO())
    if (inputRef.current) inputRef.current.value = ''
  }

  function close() {
    if (saving) return
    reset()
    onClose()
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    setReading(true)
    setReadError(null)
    setRawRows(null)
    setFileName(file.name)
    try {
      const rows = await readSpreadsheet(file)
      setRawRows(rows)
    } catch (err) {
      setReadError(
        err instanceof Error && /xls|suportado/i.test(err.message)
          ? err.message
          : `Não foi possível ler o arquivo (${getErrorMessage(err)}). Use .xlsx ou .csv.`,
      )
    } finally {
      setReading(false)
    }
  }

  // entradas vão para o caixa; saídas viram itens COMPRADOS do Orçamento (que abatem o caixa)
  const entradas = valid.filter((r) => r.type === 'entrada')
  const saidas = valid.filter((r) => r.type === 'saida')

  async function handleImport() {
    if (!valid.length) return
    setSaving(true)
    const partyOf = (r: (typeof valid)[number]) =>
      linkParties && r.supplier ? (partyByName.get(normalizeText(r.supplier)) ?? null) : null
    const cashPayload = entradas.map((r) => ({
      company_id: client.company_id,
      client_id: client.id,
      entry_date: r.entry_date!,
      type: 'entrada' as const,
      amount: r.amount,
      category: r.category,
      subcategory: r.subcategory || null,
      description: r.description || null,
      supplier: r.supplier || null,
      party_id: partyOf(r),
      payment_method: r.payment_method || null,
      notes: r.notes || null,
    }))
    const budgetPayload = saidas.map((r) => ({
      company_id: client.company_id,
      client_id: client.id,
      item_date: r.entry_date!,
      // planilha exportada pelo sistema já traz "Orçamento: …": sem repetir o prefixo
      description: r.description.replace(/^or[çc]amento:\s*/i, '').trim() || r.subcategory || r.category,
      category: r.category,
      subcategory: r.subcategory || null,
      supplier: r.supplier || null,
      party_id: partyOf(r),
      payment_method: r.payment_method || null,
      notes: r.notes || null,
      quantity: 1,
      unit_price: r.amount,
      status: 'comprado' as const,
    }))
    let doneCash = 0
    let doneBudget = 0
    try {
      for (let i = 0; i < cashPayload.length; i += CHUNK) {
        const { error } = await supabase.from('client_cash_entries').insert(cashPayload.slice(i, i + CHUNK))
        if (error) throw error
        doneCash += Math.min(CHUNK, cashPayload.length - i)
      }
      for (let i = 0; i < budgetPayload.length; i += CHUNK) {
        const { error } = await supabase.from('budget_items').insert(budgetPayload.slice(i, i + CHUNK))
        if (error) throw error
        doneBudget += Math.min(CHUNK, budgetPayload.length - i)
      }
      await invalidate()
      toast.success(importMessage(doneCash, doneBudget))
      reset()
      onClose()
    } catch (err) {
      if (doneCash || doneBudget) await invalidate()
      toast.error(`${doneCash || doneBudget ? `${importMessage(doneCash, doneBudget)} ` : ''}Erro: ${getErrorMessage(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const hasDateColumn = result?.columns.data !== undefined
  const detected = result?.ok
    ? (Object.keys(result.columns) as PlanilhaField[]).map((f) => FIELD_LABEL[f]).join(' · ')
    : ''

  return (
    <Modal
      open={open}
      onClose={close}
      title="Importar planilha"
      description={`Caixa de ${client.name} — arquivo .xlsx ou .csv no layout "RESUMO DE CAIXA DE OBRA"`}
      size="xl"
      closeOnOverlay={false}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={saving}>
            Cancelar
          </Button>
          <Button
            icon={<Upload size={16} />}
            onClick={() => void handleImport()}
            loading={saving}
            disabled={!valid.length || reading}
          >
            {valid.length ? `Importar ${valid.length} lançamento(s)` : 'Importar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_220px]">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={fileId} className="text-xs font-medium text-muted">
              Arquivo da planilha
            </label>
            <label
              className={cn(
                'flex h-11 cursor-pointer items-center gap-3 rounded-field border border-dashed border-edge bg-subtle px-4 text-sm transition-colors hover:border-brand',
                reading && 'opacity-60',
              )}
            >
              <FileSpreadsheet size={16} className="shrink-0 text-brand" aria-hidden="true" />
              <span className={cn('truncate', !fileName && 'text-muted')}>
                {reading ? 'Lendo…' : fileName || 'Escolher arquivo .xlsx ou .csv'}
              </span>
              <input
                ref={inputRef}
                id={fileId}
                type="file"
                accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                className="sr-only"
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
            </label>
          </div>
          <Input
            label="Data dos lançamentos"
            type="date"
            value={defaultDate}
            onChange={(e) => setDefaultDate(e.target.value)}
            hint={hasDateColumn ? 'Usada só nas linhas sem data' : 'A planilha não tem coluna DATA'}
          />
        </div>

        <p className="text-xs text-muted">
          Colunas reconhecidas: FAVORECIDO, CATEGORIA, SUB-CATEGORIA, DESCRIÇÃO, PGTº, CRÉDITO, DÉBITO (DATA e OBSERVAÇÃO
          opcionais). Linhas de título (RESUMO DE CAIXA DE OBRA, CLIENTE:, OBRA:), totais e linhas vazias são ignoradas.
        </p>

        {readError && (
          <p role="alert" className="rounded-sub border border-negative/30 bg-negative-soft px-3 py-2 text-sm text-negative">
            {readError}
          </p>
        )}
        {result && !result.ok && (
          <p role="alert" className="rounded-sub border border-negative/30 bg-negative-soft px-3 py-2 text-sm text-negative">
            {result.error}
          </p>
        )}

        {result?.ok && (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Válidos" value={String(valid.length)} tone="text-positive" />
              <Stat label="Com erro" value={String(invalid)} tone={invalid ? 'text-negative' : 'text-fg'} />
              <Stat label="Créditos" value={formatBRL(result.totals.credito)} tone="text-positive" />
              <Stat label="Débitos" value={formatBRL(result.totals.debito)} tone="text-negative" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-sub bg-subtle px-4 py-3 text-xs text-muted">
              <span>
                Cabeçalho na linha {result.headerRow + 1}: <span className="text-fg/90">{detected}</span>
                {result.skipped > 0 && ` · ${result.skipped} linha(s) ignorada(s)`}
              </span>
              {(result.meta.cliente || result.meta.obra) && (
                <span>
                  Planilha de <span className="text-fg/90">{result.meta.cliente ?? '—'}</span>
                  {result.meta.obra && ` · Obra ${result.meta.obra}`}
                  {result.meta.caixa && ` · Caixa ${result.meta.caixa}`}
                </span>
              )}
              <span>
                Saldo do caixa após importar:{' '}
                <strong className={cn('tabular-nums', currentBalance + result.totals.saldo < 0 ? 'text-negative' : 'text-fg')}>
                  {formatBRL(currentBalance + result.totals.saldo)}
                </strong>
              </span>
            </div>
            <p className="rounded-sub border border-brand/40 bg-brand-soft px-4 py-2.5 text-sm text-fg" data-testid="destino-importacao">
              <strong>{entradas.length}</strong> entrada(s) vão para o <strong>caixa</strong> e{' '}
              <strong>{saidas.length}</strong> saída(s) vão para o <strong>Orçamento</strong> como itens{' '}
              <strong>comprados</strong> (e abatem o caixa).
            </p>
            <Switch
              checked={linkParties}
              onChange={setLinkParties}
              label="Vincular favorecidos aos cadastros com o mesmo nome"
              description={linkParties ? `${linkedCount} lançamento(s) serão vinculados a cadastros.` : undefined}
            />

            <div className="max-h-[42vh] overflow-auto rounded-sub border border-line">
              <table className="w-full border-collapse text-xs" aria-label="Pré-visualização da importação">
                <thead className="sticky top-0 bg-card">
                  <tr className="border-b border-line text-left text-muted">
                    {['Linha', 'Data', 'Favorecido', 'Categoria', 'Sub-categoria', 'Descrição', 'Pgto', 'Crédito', 'Débito', 'Saldo'].map(
                      (h, i) => (
                        <th key={i} className={cn('whitespace-nowrap px-2.5 py-2 font-medium', i >= 7 && i <= 9 && 'text-right')}>
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r) => {
                    const bad = r.errors.length > 0
                    return (
                      <tr key={r.line} className={cn('border-b border-line', bad && 'bg-negative-soft')}>
                        <td className="whitespace-nowrap px-2.5 py-2 tabular-nums text-muted">
                          <span className="inline-flex items-center gap-1">
                            {bad ? (
                              <AlertTriangle size={13} className="text-negative" aria-label="Com erro" />
                            ) : r.warnings.length ? (
                              <AlertTriangle size={13} className="text-yellow" aria-label="Com aviso" />
                            ) : (
                              <CheckCircle2 size={13} className="text-positive" aria-label="OK" />
                            )}
                            {r.line}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2 tabular-nums">{r.entry_date ? formatDate(r.entry_date) : '—'}</td>
                        <td className="px-2.5 py-2">{r.supplier || <span className="text-muted">—</span>}</td>
                        <td className="whitespace-nowrap px-2.5 py-2">{r.category || '—'}</td>
                        <td className="whitespace-nowrap px-2.5 py-2">{r.subcategory || <span className="text-muted">—</span>}</td>
                        <td className="min-w-[160px] px-2.5 py-2">
                          {r.description || <span className="text-muted">—</span>}
                          {bad && <span className="mt-0.5 block font-medium text-negative">{r.errors.join(' ')}</span>}
                          {!bad && r.warnings.length > 0 && (
                            <span className="mt-0.5 block text-yellow">{r.warnings.join(' ')}</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2">{r.payment_method || <span className="text-muted">—</span>}</td>
                        <td className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums text-positive">
                          {r.type === 'entrada' ? formatBRL(r.amount) : ''}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums text-negative">
                          {r.type === 'saida' ? formatBRL(r.amount) : ''}
                        </td>
                        <td className={cn('whitespace-nowrap px-2.5 py-2 text-right tabular-nums', r.saldo < 0 && 'text-negative')}>
                          {bad ? '' : formatBRL(r.saldo)}
                        </td>
                      </tr>
                    )
                  })}
                  {result.rows.length === 0 && (
                    <tr>
                      <td colSpan={10} className="px-3 py-8 text-center text-muted">
                        Nenhum lançamento encontrado abaixo do cabeçalho.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {invalid > 0 && (
              <p className="text-xs text-muted">Linhas com erro não serão importadas. Corrija a planilha e importe de novo se precisar.</p>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-sub bg-subtle px-4 py-3">
      <span className="text-xs text-muted">{label}</span>
      <p className={cn('mt-1 text-lg font-semibold tabular-nums', tone)}>{value}</p>
    </div>
  )
}

/** "2 entrada(s) no caixa e 3 saída(s) no Orçamento (comprado)." */
export function importMessage(entradas: number, saidas: number): string {
  const parts = [
    entradas ? `${entradas} entrada(s) no caixa` : '',
    saidas ? `${saidas} saída(s) no Orçamento (comprado)` : '',
  ].filter(Boolean)
  return `${parts.join(' e ')} importada(s).`
}
