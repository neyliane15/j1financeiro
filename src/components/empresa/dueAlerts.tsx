import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlarmClock, ArrowDownLeft, ArrowUpRight, Bell, CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { IconButton } from '@/components/ui/Button'
import { cn } from '@/components/ui/cn'
import { supabase } from '@/lib/supabase'
import { formatBRL, formatDate, todayISO } from '@/lib/format'
import { useAuth } from '@/contexts/AuthContext'
import { applyUnitFilter, useBusinessUnit } from '@/hooks/useBusinessUnit'
import { unwrap } from '@/hooks/useSupabaseQuery'
import { ACCOUNTS_CONFIG, normalizeAccount, type AccountRow, type AccountsKind, type AnyAccountView } from './accounts-model'
import { addDaysISO, atrasoLabel, dueInfo, type DueInfo } from './due'
import { UnitName, useParties } from './lookups'

export interface AlertItem {
  kind: AccountsKind
  row: AccountRow
  info: DueInfo
}

export interface DueAlerts {
  hoje: AlertItem[]
  atrasadas: AlertItem[]
  proximos: AlertItem[]
}

const EMPTY: DueAlerts = { hoje: [], atrasadas: [], proximos: [] }

/**
 * Contas em aberto (pagar + receber) que vencem hoje, estão em atraso ou vencem nos próximos 7 dias,
 * respeitando a unidade de negócio selecionada. Chave sob ['empresa'] (invalidada por FINANCE_KEYS).
 */
export function useDueAlerts() {
  const { activeCompanyId } = useAuth()
  const { selectedId } = useBusinessUnit()
  const today = todayISO()
  const q = useQuery({
    queryKey: ['empresa', 'alertas', activeCompanyId, selectedId, today],
    enabled: !!activeCompanyId,
    queryFn: async () => {
      const limit = addDaysISO(today, 7)
      const fetch = (view: string, settledField: string) => {
        let b = supabase
          .from(view)
          .select('*')
          .eq('company_id', activeCompanyId!)
          .is(settledField, null)
          .lte('due_date', limit)
        b = applyUnitFilter(b, selectedId)
        return b.order('due_date').order('id').limit(500)
      }
      const [p, r] = await Promise.all([
        fetch('accounts_payable_view', 'paid_date'),
        fetch('accounts_receivable_view', 'received_date'),
      ])
      type V = AnyAccountView
      const items: AlertItem[] = [
        ...unwrap<V[]>(p).map((x) => ({ kind: 'pagar' as const, row: normalizeAccount('pagar', x) })),
        ...unwrap<V[]>(r).map((x) => ({ kind: 'receber' as const, row: normalizeAccount('receber', x) })),
      ].map((x) => ({ ...x, info: dueInfo({ ...x.row, settled: false }, today) }))
      const out: DueAlerts = { hoje: [], atrasadas: [], proximos: [] }
      for (const it of items) {
        if (it.info.venceHoje) out.hoje.push(it)
        else if (it.info.diasAtraso > 0 || it.row.status === 'vencido') out.atrasadas.push(it)
        else if (it.info.proximos7) out.proximos.push(it)
      }
      out.hoje.sort((a, b) => b.row.amount - a.row.amount)
      out.atrasadas.sort((a, b) => b.info.diasAtraso - a.info.diasAtraso || b.row.amount - a.row.amount)
      out.proximos.sort((a, b) => a.row.due_date.localeCompare(b.row.due_date))
      return out
    },
  })
  return { ...q, alerts: q.data ?? EMPTY }
}

export function withUnit(path: string, unitId: string | null) {
  return unitId ? `${path}&unidade=${unitId}` : path
}

/** Lista compacta de contas (usada na faixa, no sino e no resumo do dia). */
export function AlertList({
  items,
  onSettle,
  compact,
  max,
}: {
  items: AlertItem[]
  onSettle?: (i: AlertItem) => void
  compact?: boolean
  max?: number
}) {
  const parties = useParties()
  const shown = max ? items.slice(0, max) : items
  if (items.length === 0) return <p className="px-3 py-4 text-sm text-muted">Nenhuma conta.</p>
  return (
    <ul className="flex flex-col">
      {shown.map((it) => {
        const cfg = ACCOUNTS_CONFIG[it.kind]
        const party = (it.row.party_id ? parties.byId.get(it.row.party_id)?.name : null) ?? it.row.party
        return (
          <li
            key={`${it.kind}-${it.row.id}`}
            className="flex items-center gap-3 border-b border-line px-2 py-2.5 last:border-0"
            aria-label={`${it.row.description} ${formatBRL(it.row.amount)}`}
          >
            <span
              aria-hidden
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
                it.kind === 'pagar' ? 'bg-negative text-white' : 'bg-white text-ink',
              )}
            >
              {it.kind === 'pagar' ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium text-fg">
                {party ? <span className="text-white">{party}</span> : null}
                {party ? <span className="text-muted"> · </span> : null}
                {it.row.description}
              </span>
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                <span>{it.kind === 'pagar' ? 'A pagar' : 'A receber'}</span>
                <span>Venc. {formatDate(it.row.due_date)}</span>
                {it.info.diasAtraso > 0 && !it.info.venceHoje && (
                  <span className="font-medium text-negative">{atrasoLabel(it.info.diasAtraso)}</span>
                )}
                {it.info.venceHoje && <span className="font-medium text-yellow">Vence hoje</span>}
                {!compact && it.row.business_unit_id && <UnitName id={it.row.business_unit_id} />}
              </span>
            </span>
            <span className="shrink-0 text-[13px] font-medium tabular-nums">{formatBRL(it.row.amount)}</span>
            {onSettle && (
              <Button
                size="sm"
                variant="light"
                className="h-8 px-3"
                icon={<CheckCircle2 size={14} />}
                aria-label={`${cfg.settleVerb}: ${it.row.description}`}
                onClick={() => onSettle(it)}
              >
                {cfg.settleVerb}
              </Button>
            )}
          </li>
        )
      })}
      {max && items.length > max && (
        <li className="px-3 py-2 text-xs text-muted">+ {items.length - max} outras contas</li>
      )}
    </ul>
  )
}

/** Sino do topo: contador (hoje + atrasadas) e a mesma lista. */
export function AlertsBell() {
  const { activeCompanyId } = useAuth()
  const { alerts, isLoading } = useDueAlerts()
  const { selectedId } = useBusinessUnit()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const count = alerts.hoje.length + alerts.atrasadas.length

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const label = count > 0 ? `Notificações: ${count} ${count === 1 ? 'conta' : 'contas'} hoje ou em atraso` : 'Notificações'
  const close = () => setOpen(false)

  return (
    <div ref={ref} className="relative">
      <IconButton label={label} icon={<Bell size={17} />} onClick={() => setOpen((o) => !o)} />
      {count > 0 && (
        <span
          data-testid="alerts-count"
          aria-hidden
          className="pointer-events-none absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-negative px-1 text-[10px] font-semibold text-white ring-2 ring-frame"
        >
          {count > 99 ? '99+' : count}
        </span>
      )}
      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-[min(92vw,400px)] rounded-[18px] border border-edge bg-canvas p-2 shadow-pop animate-pop-in">
          <div className="flex items-center justify-between px-3 pb-1 pt-2">
            <p className="text-sm font-medium">Alertas</p>
            {count > 0 && <span className="text-xs text-muted">{count} hoje / em atraso</span>}
          </div>
          {!activeCompanyId ? (
            <p className="px-3 py-4 text-sm text-muted">Selecione uma empresa para ver os alertas.</p>
          ) : isLoading ? (
            <p className="px-3 py-4 text-sm text-muted">Carregando…</p>
          ) : count === 0 ? (
            <p className="flex items-center gap-2 px-3 py-4 text-sm text-muted">
              <CheckCircle2 size={16} className="text-positive" /> Nenhuma conta vence hoje ou está em atraso.
            </p>
          ) : (
            <div className="max-h-[360px] overflow-y-auto">
              {alerts.hoje.length > 0 && (
                <>
                  <p className="px-3 pt-2 text-[11px] font-semibold uppercase tracking-wider text-yellow">Vencem hoje</p>
                  <AlertList items={alerts.hoje} compact max={6} />
                </>
              )}
              {alerts.atrasadas.length > 0 && (
                <>
                  <p className="px-3 pt-2 text-[11px] font-semibold uppercase tracking-wider text-negative">Em atraso</p>
                  <AlertList items={alerts.atrasadas} compact max={6} />
                </>
              )}
            </div>
          )}
          <div className="mt-1 grid grid-cols-2 gap-1 border-t border-line pt-2">
            <Link
              to={withUnit('/empresa/contas-pagar?status=vencido', selectedId)}
              onClick={close}
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs hover:bg-hover"
            >
              <span className="h-2 w-2 rounded-full bg-negative" /> Contas a pagar vencidas
            </Link>
            <Link
              to={withUnit('/empresa/contas-receber?status=vencido', selectedId)}
              onClick={close}
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs hover:bg-hover"
            >
              <span className="h-2 w-2 rounded-full bg-yellow" /> Contas a receber vencidas
            </Link>
            <Link
              to={withUnit('/empresa/contas-pagar?status=hoje', selectedId)}
              onClick={close}
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs hover:bg-hover"
            >
              <AlarmClock size={13} className="text-yellow" /> Vencem hoje (pagar)
            </Link>
            <Link
              to={withUnit('/empresa/contas-receber?status=hoje', selectedId)}
              onClick={close}
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs hover:bg-hover"
            >
              <AlarmClock size={13} className="text-yellow" /> Vencem hoje (receber)
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
