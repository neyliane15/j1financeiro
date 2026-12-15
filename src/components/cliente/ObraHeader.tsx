import { useState, type ReactNode } from 'react'
import { Lock, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { UnitBadge } from '@/components/cadastros/UnitBadge'
import { useBusinessUnits } from '@/components/cadastros/queries'
import { formatDate, todayISO } from '@/lib/format'
import type { ClientView } from '@/lib/types'
import { ConcludeObraDialog, ObraStatusMenu, clientStatus, isOpenStatus, useSetClientStatus } from './status'

/** true quando a obra está concluída/inativa (caixa e orçamento somente leitura). */
export function isReadOnlyClient(c: ClientView | null | undefined): boolean {
  return !!c && !isOpenStatus(clientStatus(c))
}

/** Banner "Obra concluída em dd/MM/aaaa — somente leitura" com "Reabrir obra". */
export function ReadOnlyBanner({ client }: { client: ClientView }) {
  const setStatus = useSetClientStatus()
  const [busy, setBusy] = useState(false)
  const status = clientStatus(client)
  if (isOpenStatus(status)) return null
  const text =
    status === 'concluido'
      ? `Obra concluída${client.end_date ? ` em ${formatDate(client.end_date)}` : ''} — somente leitura`
      : 'Obra inativa — somente leitura'
  return (
    <div
      role="status"
      className="mb-5 flex flex-col gap-3 rounded-sub border border-yellow/30 bg-yellow-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <span className="flex items-center gap-2 text-sm font-medium text-yellow">
        <Lock size={16} aria-hidden="true" /> {text}
      </span>
      <Button
        size="sm"
        variant="light"
        icon={<RotateCcw size={14} />}
        loading={busy}
        onClick={async () => {
          setBusy(true)
          await setStatus(client, 'em_andamento')
          setBusy(false)
        }}
      >
        Reabrir obra
      </Button>
    </div>
  )
}

function Cell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 truncate text-sm font-medium text-fg">{children}</dd>
    </div>
  )
}

/** Cabeçalho estilo planilha: Cliente, Obra, Início, Caixa Nº, Data, Status (+ unidade). */
export function ObraPlanilhaHeader({ client, extra }: { client: ClientView; extra?: ReactNode }) {
  const units = useBusinessUnits()
  const unit = client.business_unit_id ? units.data?.find((u) => u.id === client.business_unit_id) : undefined
  const [concluding, setConcluding] = useState(false)
  return (
    <Card className="mb-5 !py-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <span className="text-xs font-semibold tracking-[0.18em] text-muted">RESUMO DE CAIXA DE OBRA</span>
        <div className="flex items-center gap-2">
          {unit && <UnitBadge unit={unit} />}
          {extra}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 pt-3 sm:grid-cols-3 xl:grid-cols-6">
        <Cell label="Cliente">
          <span title={client.name}>{client.name}</span>
        </Cell>
        <Cell label="Obra">{client.obra_name || <span className="text-muted">—</span>}</Cell>
        <Cell label="Início">
          <span className="tabular-nums">{client.start_date ? formatDate(client.start_date) : <span className="text-muted">—</span>}</span>
        </Cell>
        <Cell label="Caixa Nº">
          <span className="tabular-nums">{client.cash_number || <span className="text-muted">—</span>}</span>
        </Cell>
        <Cell label="Data">
          <span className="tabular-nums">{formatDate(todayISO())}</span>
        </Cell>
        <div>
          <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">Status</dt>
          <dd className="mt-1">
            <ObraStatusMenu client={client} onConclude={() => setConcluding(true)} />
          </dd>
        </div>
      </dl>
      <ConcludeObraDialog client={concluding ? client : null} onClose={() => setConcluding(false)} />
    </Card>
  )
}
