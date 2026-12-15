import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, FileUp, Upload } from 'lucide-react'
import { Badge, Button, Modal, Select, Table, TBody, TD, TH, THead, TR, cn, useToast } from '@/components/ui'
import { supabase } from '@/lib/supabase'
import { formatBRL, formatDate } from '@/lib/format'
import { useAuth } from '@/contexts/AuthContext'
import { unwrap } from '@/hooks/useSupabaseQuery'
import type { BankAccountBalance } from '@/lib/types'
import { friendlyError } from '../shared'
import {
  applyCsvMapping,
  decodeStatementFile,
  descriptionExtends,
  sameDescription,
  guessCsvMapping,
  isOfx,
  parseOFX,
  splitCsv,
  type CsvMapping,
  type StatementLine,
} from '../statement-parsers'
import { useInvalidateRecon } from './api'

type Parsed =
  | { kind: 'ofx'; fileName: string; lines: StatementLine[]; errors: string[]; accountId: string | null; ledgerBalance: number | null }
  | { kind: 'csv'; fileName: string; rows: string[][]; mapping: CsvMapping }

const MAX_PREVIEW = 300

interface ExistingLine {
  id: string
  fitid: string | null
  line_date: string
  amount: number
  description: string
}

export function ImportStatementModal({
  account,
  accountNumber,
  onClose,
}: {
  account: BankAccountBalance
  accountNumber?: string | null
  onClose: () => void
}) {
  const toast = useToast()
  const { activeCompanyId } = useAuth()
  const invalidate = useInvalidateRecon()
  const inputRef = useRef<HTMLInputElement>(null)
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [existingLines, setExistingLines] = useState<ExistingLine[]>([])
  const [saving, setSaving] = useState(false)

  async function onFile(file: File) {
    setReadError(null)
    try {
      const text = decodeStatementFile(await file.arrayBuffer())
      if (isOfx(text)) {
        const r = parseOFX(text)
        setParsed({ kind: 'ofx', fileName: file.name, lines: r.lines, errors: r.errors, accountId: r.accountId, ledgerBalance: r.ledgerBalance })
      } else {
        const rows = splitCsv(text)
        if (!rows.length) throw new Error('Arquivo vazio.')
        setParsed({ kind: 'csv', fileName: file.name, rows, mapping: guessCsvMapping(rows) })
      }
      // fitids já importados nesta conta (para marcar duplicatas na prévia)
      const ex = unwrap<ExistingLine[]>(
        await supabase
          .from('bank_statement_lines')
          .select('id,fitid,line_date,amount,description')
          .eq('bank_account_id', account.bank_account_id)
          .limit(20000),
      )
      setExistingLines((ex ?? []).map((x) => ({ ...x, amount: Number(x.amount) })))
    } catch (e) {
      setParsed(null)
      setReadError(friendlyError(e))
    }
  }

  const result = useMemo(() => {
    if (!parsed) return null
    if (parsed.kind === 'ofx') return { lines: parsed.lines, errors: parsed.errors.map((m) => ({ row: 0, message: m })) }
    return applyCsvMapping(parsed.rows, parsed.mapping)
  }, [parsed])

  // Reimportação: linha já existente (mesmo fitid, ou mesma data/valor com a mesma descrição ou uma que a
  // nova completa — ex.: extrato importado em OFX e depois em CSV)
  // não é duplicada; se a descrição nova for mais completa, a antiga é atualizada.
  const { newLines, toComplete } = useMemo(() => {
    const byFitid = new Map(existingLines.filter((e) => e.fitid).map((e) => [e.fitid!, e]))
    const used = new Set<string>()
    const fresh: StatementLine[] = []
    const complete: { id: string; description: string }[] = []
    for (const l of result?.lines ?? []) {
      let ex = byFitid.get(l.fitid)
      if (!ex)
        ex = existingLines.find(
          (e) =>
            !used.has(e.id) &&
            e.line_date === l.date &&
            Math.abs(e.amount - l.amount) < 0.005 &&
            (descriptionExtends(e.description, l.description) || sameDescription(e.description, l.description)),
        )
      if (!ex) {
        fresh.push(l)
        continue
      }
      used.add(ex.id)
      if (descriptionExtends(ex.description, l.description)) complete.push({ id: ex.id, description: l.description.slice(0, 500) })
    }
    return { newLines: fresh, toComplete: complete }
  }, [result, existingLines])
  const newFitids = useMemo(() => new Set(newLines.map((l) => l.fitid)), [newLines])
  const dupCount = (result?.lines.length ?? 0) - newLines.length
  const credits = newLines.filter((l) => l.amount > 0).reduce((a, l) => a + l.amount, 0)
  const debits = newLines.filter((l) => l.amount < 0).reduce((a, l) => a + l.amount, 0)

  const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')
  const accountMismatch =
    parsed?.kind === 'ofx' &&
    parsed.accountId &&
    digits(accountNumber) &&
    !digits(parsed.accountId).includes(digits(accountNumber)) &&
    !digits(accountNumber).includes(digits(parsed.accountId))

  async function handleImport() {
    if (!newLines.length && !toComplete.length) return
    setSaving(true)
    try {
      for (const c of toComplete) {
        unwrap(await supabase.from('bank_statement_lines').update({ description: c.description }).eq('id', c.id))
      }
      const batch = crypto.randomUUID()
      let inserted = 0
      for (let i = 0; i < newLines.length; i += 500) {
        const chunk = newLines.slice(i, i + 500).map((l) => ({
          company_id: activeCompanyId,
          bank_account_id: account.bank_account_id,
          line_date: l.date,
          description: l.description.slice(0, 500),
          amount: l.amount,
          fitid: l.fitid,
          document: l.document,
          balance: l.balance,
          import_batch: batch,
        }))
        const r = unwrap<{ id: string }[]>(
          await supabase
            .from('bank_statement_lines')
            .upsert(chunk, { onConflict: 'bank_account_id,fitid', ignoreDuplicates: true })
            .select('id'),
        )
        inserted += r.length
      }
      await invalidate()
      const skipped = newLines.length - inserted + dupCount - toComplete.length
      const parts = [
        inserted || !toComplete.length ? `${inserted} ${inserted === 1 ? 'linha importada' : 'linhas importadas'}` : '',
        toComplete.length
          ? `${toComplete.length} ${toComplete.length === 1 ? 'descrição completada' : 'descrições completadas'}`
          : '',
        skipped > 0 ? `${skipped} já existente${skipped === 1 ? '' : 's'} ignorada${skipped === 1 ? '' : 's'}` : '',
      ].filter(Boolean)
      toast.success(`${parts.join(' · ')}.`)
      onClose()
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setSaving(false)
    }
  }

  const setMapping = (patch: Partial<CsvMapping>) =>
    setParsed((p) => (p && p.kind === 'csv' ? { ...p, mapping: { ...p.mapping, ...patch } } : p))

  return (
    <Modal
      open
      size="xl"
      onClose={saving ? () => {} : onClose}
      title="Importar extrato"
      description={`${account.name}${account.bank_name ? ` · ${account.bank_name}` : ''} — arquivos OFX ou CSV`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button icon={<Upload size={16} />} loading={saving} disabled={!newLines.length && !toComplete.length} onClick={() => void handleImport()}>
            {newLines.length
              ? `Importar ${newLines.length} ${newLines.length === 1 ? 'linha' : 'linhas'}`
              : toComplete.length
                ? `Completar ${toComplete.length} ${toComplete.length === 1 ? 'descrição' : 'descrições'}`
                : 'Importar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <label
          className={cn(
            'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-sub border border-dashed border-edge bg-subtle px-6 py-6 text-center transition-colors hover:border-brand/60',
          )}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const f = e.dataTransfer.files?.[0]
            if (f) void onFile(f)
          }}
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-soft text-brand">
            <FileUp size={18} />
          </span>
          <span className="text-sm font-medium">{parsed ? parsed.fileName : 'Selecione ou arraste o arquivo do extrato'}</span>
          <span className="text-xs text-muted">OFX (Money/Quicken) ou CSV (separado por ; ou ,). Datas dd/MM/aaaa, valores 1.234,56.</span>
          <input
            ref={inputRef}
            type="file"
            aria-label="Arquivo do extrato"
            accept=".ofx,.csv,.txt,.qfx,text/csv,application/x-ofx"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void onFile(f)
              e.target.value = ''
            }}
          />
        </label>

        {readError && (
          <p role="alert" className="text-sm text-negative">
            Não foi possível ler o arquivo: {readError}
          </p>
        )}

        {parsed?.kind === 'csv' && <CsvMappingEditor rows={parsed.rows} mapping={parsed.mapping} onChange={setMapping} />}

        {accountMismatch && (
          <p className="flex items-center gap-2 rounded-sub bg-yellow-soft px-3 py-2 text-xs text-yellow">
            <AlertTriangle size={14} /> O arquivo é da conta {parsed.kind === 'ofx' ? parsed.accountId : ''}, diferente da conta selecionada ({accountNumber}).
          </p>
        )}

        {result && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="brand">{newLines.length} novas</Badge>
              {dupCount > 0 && <Badge variant="neutral">{dupCount} já importadas</Badge>}
              {toComplete.length > 0 && (
                <Badge variant="info">
                  {toComplete.length} {toComplete.length === 1 ? 'descrição será completada' : 'descrições serão completadas'}
                </Badge>
              )}
              {result.errors.length > 0 && <Badge variant="danger">{result.errors.length} com erro</Badge>}
              <span className="ml-auto text-muted">
                Créditos <b className="text-positive">{formatBRL(credits)}</b> · Débitos{' '}
                <b className="text-negative">{formatBRL(debits)}</b>
              </span>
            </div>
            {result.errors.length > 0 && (
              <ul className="max-h-24 overflow-y-auto rounded-sub border border-negative/25 bg-negative/[0.06] px-3 py-2 text-xs text-negative">
                {result.errors.slice(0, 50).map((e, i) => (
                  <li key={i}>{e.row ? `Linha ${e.row}: ${e.message}` : e.message}</li>
                ))}
              </ul>
            )}
            {result.lines.length > 0 && (
              <div className="max-h-[40vh] overflow-y-auto rounded-sub border border-line">
                <Table aria-label="Prévia do extrato">
                  <THead>
                    <tr>
                      <TH>Data</TH>
                      <TH>Descrição</TH>
                      <TH>Documento</TH>
                      <TH align="right">Valor</TH>
                      <TH align="center">Situação</TH>
                    </tr>
                  </THead>
                  <TBody>
                    {result.lines.slice(0, MAX_PREVIEW).map((l) => {
                      const dup = !newFitids.has(l.fitid)
                      return (
                        <TR key={l.fitid} className={cn(dup && 'opacity-50')}>
                          <TD className="whitespace-nowrap tabular-nums">{formatDate(l.date)}</TD>
                          <TD className="min-w-[200px]">{l.description}</TD>
                          <TD className="text-muted">{l.document ?? '—'}</TD>
                          <TD numeric tone={l.amount > 0 ? 'positive' : 'negative'}>
                            {formatBRL(l.amount)}
                          </TD>
                          <TD align="center">
                            {dup ? <Badge variant="neutral">Já importada</Badge> : <Badge variant="success">Nova</Badge>}
                          </TD>
                        </TR>
                      )
                    })}
                  </TBody>
                </Table>
                {result.lines.length > MAX_PREVIEW && (
                  <p className="px-3 py-2 text-xs text-muted">… e mais {result.lines.length - MAX_PREVIEW} linhas.</p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

function CsvMappingEditor({
  rows,
  mapping,
  onChange,
}: {
  rows: string[][]
  mapping: CsvMapping
  onChange: (p: Partial<CsvMapping>) => void
}) {
  const width = Math.max(...rows.slice(0, 20).map((r) => r.length))
  const header = mapping.headerRow >= 0 ? rows[mapping.headerRow] : undefined
  const colOptions = [
    { value: '-1', label: '—' },
    ...Array.from({ length: width }, (_, i) => ({
      value: String(i),
      label: `${String.fromCharCode(65 + (i % 26))}${header?.[i] ? ` · ${header[i]}` : ''}`,
    })),
  ]
  const useSplit = mapping.amount < 0
  const col = (k: keyof CsvMapping, label: string) => (
    <Select
      label={label}
      value={String(mapping[k] ?? -1)}
      options={colOptions}
      onChange={(e) => onChange({ [k]: Number(e.target.value) } as Partial<CsvMapping>)}
    />
  )
  return (
    <div className="space-y-3 rounded-sub bg-subtle p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Colunas do CSV</p>
        <div role="radiogroup" aria-label="Formato do valor" className="flex rounded-full border border-edge p-0.5 text-xs">
          {[
            { v: false, l: 'Valor com sinal' },
            { v: true, l: 'Crédito / Débito' },
          ].map((o) => (
            <button
              key={o.l}
              type="button"
              role="radio"
              aria-checked={useSplit === o.v}
              onClick={() =>
                o.v
                  ? onChange({ amount: -1, credit: mapping.credit >= 0 ? mapping.credit : 0, debit: mapping.debit >= 0 ? mapping.debit : 0 })
                  : onChange({ amount: mapping.amount >= 0 ? mapping.amount : 0, credit: -1, debit: -1 })
              }
              className={cn('h-7 rounded-full px-3', useSplit === o.v ? 'bg-white text-ink' : 'text-muted hover:text-fg')}
            >
              {o.l}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Select
          label="Cabeçalho na linha"
          value={String(mapping.headerRow)}
          onChange={(e) => onChange({ headerRow: Number(e.target.value) })}
          options={[
            { value: '-1', label: 'Sem cabeçalho' },
            ...rows.slice(0, 10).map((r, i) => ({ value: String(i), label: `${i + 1}: ${r.slice(0, 3).join(' | ').slice(0, 40)}` })),
          ]}
        />
        {col('date', 'Data')}
        {col('description', 'Descrição')}
        {col('description2', 'Complemento da descrição')}
        {useSplit ? (
          <>
            {col('credit', 'Crédito')}
            {col('debit', 'Débito')}
          </>
        ) : (
          col('amount', 'Valor')
        )}
        {col('document', 'Documento')}
        {col('balance', 'Saldo')}
      </div>
    </div>
  )
}
