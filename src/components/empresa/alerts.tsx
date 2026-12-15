import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlarmClock, Bell, CalendarClock, ChevronDown, ChevronRight, Siren } from 'lucide-react'
import { Button, Card, Modal, cn } from '@/components/ui'
import { formatBRL, formatDate, todayISO } from '@/lib/format'
import { useAuth } from '@/contexts/AuthContext'
import { useBusinessUnit } from '@/hooks/useBusinessUnit'
import { SettleModal } from './AccountsPage'
import { AlertList, useDueAlerts, withUnit, type AlertItem } from './dueAlerts'
import { sumBy } from './shared'

type Group = 'hoje' | 'atrasadas' | 'proximos'

const GROUPS: Record<
  Group,
  { title: string; empty: string; status: string; tone: string; bar: string; icon: typeof Siren }
> = {
  hoje: {
    title: 'Vencem hoje',
    empty: 'Nada vence hoje.',
    status: 'hoje',
    tone: 'text-yellow',
    bar: 'bg-yellow',
    icon: AlarmClock,
  },
  atrasadas: {
    title: 'Em atraso',
    empty: 'Nenhuma conta em atraso.',
    status: 'vencido',
    tone: 'text-negative',
    bar: 'bg-negative',
    icon: Siren,
  },
  proximos: {
    title: 'Pendentes nos próximos 7 dias',
    empty: 'Nada pendente para os próximos 7 dias.',
    status: 'proximos',
    tone: 'text-fg',
    bar: 'bg-white',
    icon: CalendarClock,
  },
}

/** Faixa "Atenção hoje" do Dashboard (CONTRATO_V2 §8). */
export function AttentionStrip() {
  const { alerts, isLoading, isError } = useDueAlerts()
  const { selectedId } = useBusinessUnit()
  const [open, setOpen] = useState<Group | null>(null)
  const [settling, setSettling] = useState<AlertItem | null>(null)
  const total = alerts.hoje.length + alerts.atrasadas.length + alerts.proximos.length
  if (isLoading || isError || total === 0) return null

  return (
    <section aria-label="Atenção hoje" className="rounded-card border border-line bg-card p-4 sm:p-5">
      <div className="mb-3 flex items-center gap-2 px-1">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-yellow text-ink">
          <Bell size={14} />
        </span>
        <h2 className="text-[15px] font-medium">Atenção hoje</h2>
        <span className="text-xs text-muted">· {formatDate(todayISO())}</span>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {(Object.keys(GROUPS) as Group[]).map((g) => {
          const cfg = GROUPS[g]
          const items = alerts[g]
          const pagar = items.filter((i) => i.kind === 'pagar')
          const receber = items.filter((i) => i.kind === 'receber')
          const Icon = cfg.icon
          const expanded = open === g
          const highlight = items.length > 0 && g !== 'proximos'
          return (
            <button
              key={g}
              type="button"
              aria-expanded={expanded}
              aria-controls="attention-list"
              onClick={() => setOpen(expanded ? null : g)}
              disabled={items.length === 0}
              className={cn(
                'group relative flex flex-col gap-2 overflow-hidden rounded-sub border p-4 text-left transition-colors',
                expanded ? 'border-white/25 bg-hover' : 'border-transparent bg-subtle hover:bg-hover',
                g === 'atrasadas' && items.length > 0 && 'border-negative/30',
                g === 'hoje' && items.length > 0 && 'border-yellow/30',
                items.length === 0 && 'cursor-default opacity-70 hover:bg-subtle',
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs text-muted">
                  <span className={cn('h-3 w-[2px] rounded-full', cfg.bar)} />
                  {cfg.title}
                </span>
                <Icon size={16} className={cn(highlight ? cfg.tone : 'text-muted')} />
              </span>
              <span className={cn('text-xl font-medium tabular-nums tracking-tight', highlight && cfg.tone)}>
                {items.length} {items.length === 1 ? 'conta' : 'contas'}
              </span>
              <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-muted">
                <span>
                  A pagar <b className="font-medium text-fg tabular-nums">{formatBRL(sumBy(pagar, (i) => i.row.amount))}</b>
                </span>
                {receber.length > 0 && (
                  <span>
                    A receber{' '}
                    <b className="font-medium text-fg tabular-nums">{formatBRL(sumBy(receber, (i) => i.row.amount))}</b>
                  </span>
                )}
              </span>
              {items.length > 0 && (
                <span className="inline-flex items-center gap-1 text-[12px] text-fg/80">
                  {expanded ? 'Ocultar lista' : 'Ver lista'}
                  <ChevronDown size={13} className={cn('transition-transform', expanded && 'rotate-180')} />
                </span>
              )}
            </button>
          )
        })}
      </div>

      {open && (
        <div id="attention-list" className="mt-3 rounded-sub border border-line bg-canvas/40 p-2">
          <AlertList items={alerts[open]} onSettle={setSettling} />
          <div className="flex flex-wrap gap-2 px-2 pb-1 pt-3">
            <Link
              to={withUnit(`/empresa/contas-pagar?status=${GROUPS[open].status}`, selectedId)}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-edge px-3 text-xs text-fg hover:bg-hover"
            >
              Ver contas a pagar <ChevronRight size={13} />
            </Link>
            <Link
              to={withUnit(`/empresa/contas-receber?status=${GROUPS[open].status}`, selectedId)}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-edge px-3 text-xs text-fg hover:bg-hover"
            >
              Ver contas a receber <ChevronRight size={13} />
            </Link>
          </div>
        </div>
      )}

      {settling && <SettleModal kind={settling.kind} row={settling.row} onClose={() => setSettling(null)} />}
    </section>
  )
}

export function dailySummaryKey(userId: string, companyId: string) {
  return `prumo.dailySummary.${userId}.${companyId}`
}

/** Modal "Resumo do dia": abre sozinho 1x por dia por usuário+empresa quando há contas hoje/atrasadas. */
export function DailySummaryModal() {
  const { session, activeCompanyId } = useAuth()
  const { alerts, isSuccess } = useDueAlerts()
  const { selectedId } = useBusinessUnit()
  const [open, setOpen] = useState(false)
  const [settling, setSettling] = useState<AlertItem | null>(null)
  const checked = useRef<string | null>(null)
  const userId = session?.user.id
  const count = alerts.hoje.length + alerts.atrasadas.length

  useEffect(() => {
    if (!isSuccess || !userId || !activeCompanyId) return
    const key = dailySummaryKey(userId, activeCompanyId)
    if (checked.current === key) return
    checked.current = key
    if (count === 0) return
    const today = todayISO()
    try {
      if (localStorage.getItem(key) === today) return
      localStorage.setItem(key, today)
    } catch {
      /* ignore */
    }
    setOpen(true)
  }, [isSuccess, userId, activeCompanyId, count])

  const items = useMemo(() => [...alerts.hoje, ...alerts.atrasadas], [alerts])
  const pagar = items.filter((i) => i.kind === 'pagar')
  const receber = items.filter((i) => i.kind === 'receber')

  return (
    <>
      <Modal
        open={open && !settling}
        onClose={() => setOpen(false)}
        title="Resumo do dia"
        description={`${formatDate(todayISO())} · contas que vencem hoje ou estão em atraso`}
        size="lg"
        footer={
          <>
            <Link
              to={withUnit('/empresa/contas-pagar?status=aberto', selectedId)}
              onClick={() => setOpen(false)}
              className="mr-auto text-sm text-muted hover:text-fg"
            >
              Ver todas as contas em aberto
            </Link>
            <Button onClick={() => setOpen(false)}>Entendi</Button>
          </>
        }
      >
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <SummaryStat label="Vencem hoje" value={String(alerts.hoje.length)} tone="text-yellow" />
          <SummaryStat label="Em atraso" value={String(alerts.atrasadas.length)} tone="text-negative" />
          <SummaryStat label="A pagar" value={formatBRL(sumBy(pagar, (i) => i.row.amount))} />
          <SummaryStat label="A receber" value={formatBRL(sumBy(receber, (i) => i.row.amount))} />
        </div>
        <div className="max-h-[50vh] overflow-y-auto rounded-sub border border-line">
          <AlertList items={items} onSettle={setSettling} />
        </div>
      </Modal>
      {settling && <SettleModal kind={settling.kind} row={settling.row} onClose={() => setSettling(null)} />}
    </>
  )
}

function SummaryStat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <Card variant="subtle" className="p-3">
      <p className="text-[11px] text-muted">{label}</p>
      <p className={cn('mt-1 whitespace-nowrap text-[15px] font-medium tabular-nums sm:text-base', tone)}>{value}</p>
    </Card>
  )
}

