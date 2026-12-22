import { useLayoutEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, FileDown } from 'lucide-react'
import { Button, IconButton, Input, Modal, Select, useToast } from '@/components/ui'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { useAuth } from '@/contexts/AuthContext'
import { useActiveCompanyId } from '@/hooks/useSupabaseQuery'
import { formatDate, todayISO } from '@/lib/format'
import { bankLabel } from '@/lib/payment'
import { buildPayablesPdf, weekOf, type PayablePdfRow } from '@/lib/payablesPdf'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { AccountPayableView } from '@/lib/types'
import { addDaysISO } from './due'
import { useBankAccounts, useParties } from './lookups'

type Mode = 'data' | 'semana'
type Situacao = 'todas' | 'aberto' | 'pago'

const ISO = /^\d{4}-\d{2}-\d{2}$/

/** Baixar PDF das contas a pagar: por intervalo de datas ou por semana (segunda a domingo). */
export function PayablesPdfModal({
  open,
  onClose,
  defaultStart,
  defaultEnd,
  unitFilter,
  unitName,
}: {
  open: boolean
  onClose: () => void
  defaultStart: string
  defaultEnd: string
  /** filtro de unidade da tela (business_unit_id) */
  unitFilter?: Record<string, string | null>
  unitName?: string
}) {
  const toast = useToast()
  const companyId = useActiveCompanyId()
  const { company, companies } = useAuth()
  const parties = useParties()
  const banks = useBankAccounts()
  const [mode, setMode] = useState<Mode>('semana')
  const [start, setStart] = useState(defaultStart)
  const [end, setEnd] = useState(defaultEnd)
  const [weekDay, setWeekDay] = useState(todayISO())
  const [situacao, setSituacao] = useState<Situacao>('todas')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useLayoutEffect(() => {
    if (!open) return
    setStart(defaultStart)
    setEnd(defaultEnd)
    setWeekDay(todayISO())
    setError('')
  }, [open, defaultStart, defaultEnd])

  const week = useMemo(() => weekOf(ISO.test(weekDay) ? weekDay : todayISO()), [weekDay])
  const range = mode === 'semana' ? week : { start, end }

  async function download() {
    if (!ISO.test(range.start) || !ISO.test(range.end)) return setError('Informe as datas.')
    if (range.start > range.end) return setError('A data inicial deve ser antes da final.')
    setError('')
    setBusy(true)
    try {
      let q = supabase
        .from('accounts_payable_view')
        .select('*')
        .eq('company_id', companyId!)
        .gte('due_date', range.start)
        .lte('due_date', range.end)
        .order('due_date')
        .order('description')
      for (const [k, v] of Object.entries(unitFilter ?? {})) q = v === null ? q.is(k, null) : q.eq(k, v)
      if (situacao === 'pago') q = q.eq('status', 'pago')
      if (situacao === 'aberto') q = q.neq('status', 'pago')
      const { data, error: err } = await q
      if (err) throw err
      const rows: PayablePdfRow[] = ((data ?? []) as (AccountPayableView & Record<string, unknown>)[]).map((r) => {
        const partyId = (r.party_id as string | null) ?? null
        const bankId = (r.bank_account_id as string | null) ?? null
        const sub = (r.subcategory as string | null) ?? null
        return {
          due_date: r.due_date,
          description: r.description,
          party: (partyId ? parties.byId.get(partyId)?.name : null) ?? r.supplier ?? '',
          category: [r.category_name, sub].filter(Boolean).join(' › '),
          payment: [r.payment_method, bankId ? bankLabel(banks.byId.get(bankId)) : ''].filter(Boolean).join(' · '),
          amount: Number(r.amount),
          status: r.status,
          paid_date: r.paid_date,
          paid_amount: r.paid_amount === null ? null : Number(r.paid_amount),
        }
      })
      const companyName = company?.name ?? companies.find((c) => c.id === companyId)?.name ?? ''
      const periodLabel =
        mode === 'semana'
          ? `Semana de ${formatDate(range.start)} a ${formatDate(range.end)}`
          : `Vencimento de ${formatDate(range.start)} a ${formatDate(range.end)}`
      const filterLabel = [
        situacao === 'pago' ? 'Só pagas' : situacao === 'aberto' ? 'Só em aberto' : '',
        unitName ? `Unidade: ${unitName}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
      const doc = await buildPayablesPdf({ company: companyName, periodLabel, filterLabel, groupByDay: mode === 'semana', rows })
      const name =
        mode === 'semana'
          ? `contas-a-pagar-semana-${range.start}-a-${range.end}.pdf`
          : `contas-a-pagar-${range.start}-a-${range.end}.pdf`
      doc.save(name)
      toast.success(rows.length ? `PDF gerado com ${rows.length} conta(s).` : 'PDF gerado (nenhuma conta no período).')
      onClose()
    } catch (e) {
      toast.error(getErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title="Baixar PDF das contas a pagar"
      description="Escolha o período pelo vencimento"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button icon={<FileDown size={16} />} loading={busy} onClick={() => void download()}>
            Baixar PDF
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <SegmentedControl<Mode>
          label="Período do PDF"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'semana', label: 'Por semana' },
            { value: 'data', label: 'Por data' },
          ]}
        />
        {mode === 'semana' ? (
          <div className="grid gap-2">
            <div className="flex items-end gap-2">
              <IconButton label="Semana anterior" icon={<ChevronLeft size={16} />} onClick={() => setWeekDay(addDaysISO(week.start, -7))} />
              <Input
                label="Qualquer dia da semana"
                type="date"
                value={weekDay}
                onChange={(e) => setWeekDay(e.target.value)}
                containerClassName="flex-1"
              />
              <IconButton label="Próxima semana" icon={<ChevronRight size={16} />} onClick={() => setWeekDay(addDaysISO(week.start, 7))} />
            </div>
            <p className="rounded-sub bg-subtle px-4 py-2.5 text-sm" data-testid="semana-escolhida">
              Semana de <b>{formatDate(week.start)}</b> (segunda) a <b>{formatDate(week.end)}</b> (domingo)
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Input label="De" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            <Input label="Até" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
        )}
        <Select label="Situação" value={situacao} onChange={(e) => setSituacao(e.target.value as Situacao)}>
          <option value="todas">Todas (pagas e em aberto)</option>
          <option value="aberto">Só em aberto (a pagar e vencidas)</option>
          <option value="pago">Só pagas</option>
        </Select>
        {error && (
          <p role="alert" className="text-sm text-negative">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
