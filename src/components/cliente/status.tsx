import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, ChevronDown, CirclePause, Hammer, RotateCcw } from 'lucide-react'
import { Badge, type BadgeVariant } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/components/ui/cn'
import { formatDate, todayISO } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import { CLIENT_STATUS_LABEL, type Client, type ClientStatus } from '@/lib/types'
import { useInvalidateCliente } from './queries'

/** Status efetivo (compatível com bancos sem a coluna status: usa active). */
export function clientStatus(c: Pick<Client, 'active'> & { status?: ClientStatus | null }): ClientStatus {
  return c.status ?? (c.active ? 'ativo' : 'inativo')
}

/** Obra "aberta" (aparece na página principal e aceita lançamentos). */
export const isOpenStatus = (s: ClientStatus) => s === 'ativo' || s === 'em_andamento'

const STATUS_BADGE: Record<ClientStatus, { variant: BadgeVariant; className?: string }> = {
  ativo: { variant: 'brand' },
  em_andamento: { variant: 'warning' },
  concluido: { variant: 'light' },
  inativo: { variant: 'neutral' },
}

export function ClientStatusBadge({ status, className }: { status: ClientStatus; className?: string }) {
  const s = STATUS_BADGE[status]
  return (
    <Badge variant={s.variant} className={cn(s.className, className)}>
      {CLIENT_STATUS_LABEL[status]}
    </Badge>
  )
}

/** Atualiza o status da obra (e a data de conclusão, quando informada). */
export function useSetClientStatus() {
  const toast = useToast()
  const invalidate = useInvalidateCliente()
  return async (client: Pick<Client, 'id' | 'name'>, status: ClientStatus, endDate?: string | null) => {
    const patch: Record<string, unknown> = { status }
    if (status === 'concluido') patch.end_date = endDate || todayISO()
    if (status === 'em_andamento' || status === 'ativo') patch.end_date = null
    try {
      const { error } = await supabase.from('clients').update(patch).eq('id', client.id)
      if (error) throw error
      await invalidate()
      const msg: Record<ClientStatus, string> = {
        ativo: `Obra "${client.name}" reativada.`,
        em_andamento: `Obra "${client.name}" em andamento.`,
        concluido: `Obra "${client.name}" concluída.`,
        inativo: `Obra "${client.name}" inativada.`,
      }
      toast.success(msg[status])
      return true
    } catch (err) {
      toast.error(getErrorMessage(err))
      return false
    }
  }
}

/** Diálogo "Concluir obra" com a data de conclusão. */
export function ConcludeObraDialog({
  client,
  onClose,
}: {
  client: (Pick<Client, 'id' | 'name' | 'start_date'> & { end_date?: string | null }) | null
  onClose: () => void
}) {
  const setStatus = useSetClientStatus()
  const [date, setDate] = useState(todayISO())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (client) {
      setDate(client.end_date || todayISO())
      setError(null)
    }
  }, [client])

  async function confirm() {
    if (!client) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError('Informe a data de conclusão.')
    if (client.start_date && date < client.start_date)
      return setError(`A conclusão não pode ser antes do início (${formatDate(client.start_date)}).`)
    setBusy(true)
    const ok = await setStatus(client, 'concluido', date)
    setBusy(false)
    if (ok) onClose()
  }

  return (
    <Modal
      open={!!client}
      onClose={busy ? () => {} : onClose}
      title="Concluir obra"
      description={client?.name}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button onClick={() => void confirm()} loading={busy} icon={<CheckCircle2 size={16} />}>
            Concluir obra
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm text-muted">
        <p>
          A obra sai da página de clientes e vai para o <strong className="text-fg">Arquivo de obras</strong>. O caixa e o
          orçamento ficam em modo somente leitura (é possível reabrir depois).
        </p>
        <Input
          label="Data de conclusão"
          type="date"
          required
          value={date}
          onChange={(e) => {
            setDate(e.target.value)
            setError(null)
          }}
          error={error}
        />
      </div>
    </Modal>
  )
}

/** Menu de ações de status (Em andamento, Concluir, Inativar, Reativar). */
export function ObraStatusMenu({
  client,
  onConclude,
  className,
  compact,
}: {
  client: Pick<Client, 'id' | 'name' | 'active'> & { status?: ClientStatus | null }
  /** abre o diálogo de conclusão (data) */
  onConclude: () => void
  className?: string
  compact?: boolean
}) {
  const status = clientStatus(client)
  const setStatus = useSetClientStatus()
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const open = !!pos
  const ref = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const setOpen = (v: boolean | ((o: boolean) => boolean)) => {
    const next = typeof v === 'function' ? v(open) : v
    if (!next || !ref.current) return setPos(null)
    // menu em portal (position: fixed) para não ser cortado por tabelas com overflow
    const r = ref.current.getBoundingClientRect()
    const width = 208
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) })
  }

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t) || menuRef.current?.contains(t)) return
      setPos(null)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPos(null)
    const onScroll = () => setPos(null)
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', onScroll)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onScroll)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  const actions: { key: string; label: string; icon: JSX.Element; run: () => void; show: boolean }[] = [
    {
      key: 'andamento',
      label: 'Em andamento',
      icon: <Hammer size={15} />,
      run: () => void setStatus(client, 'em_andamento'),
      show: status === 'ativo',
    },
    {
      key: 'concluir',
      label: 'Concluir obra',
      icon: <CheckCircle2 size={15} />,
      run: onConclude,
      show: status === 'ativo' || status === 'em_andamento',
    },
    {
      key: 'reabrir',
      label: 'Reabrir obra',
      icon: <RotateCcw size={15} />,
      run: () => void setStatus(client, 'em_andamento'),
      show: status === 'concluido',
    },
    {
      key: 'inativar',
      label: 'Inativar',
      icon: <CirclePause size={15} />,
      run: () => void setStatus(client, 'inativo'),
      show: status !== 'inativo',
    },
    {
      key: 'reativar',
      label: 'Reativar',
      icon: <RotateCcw size={15} />,
      run: () => void setStatus(client, 'ativo'),
      show: status === 'inativo',
    },
  ]

  return (
    <div ref={ref} className={cn('relative', className)}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Status da obra ${client.name}: ${CLIENT_STATUS_LABEL[status]}`}
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'inline-flex items-center gap-1 rounded-full transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60',
          compact ? '' : 'pr-1',
        )}
      >
        <ClientStatusBadge status={status} />
        <ChevronDown size={14} className="text-muted" aria-hidden="true" />
      </button>
      {pos &&
        createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Ações de status de ${client.name}`}
          style={{ top: pos.top, left: pos.left }}
          className="fixed z-[60] w-52 rounded-[16px] border border-edge bg-canvas p-1.5 shadow-pop animate-pop-in"
        >
          {actions
            .filter((a) => a.show)
            .map((a) => (
              <button
                key={a.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  a.run()
                }}
                className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-fg hover:bg-hover"
              >
                <span className="text-muted">{a.icon}</span>
                {a.label}
              </button>
            ))}
        </div>,
          document.body,
        )}
    </div>
  )
}
