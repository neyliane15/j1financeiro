import { useState, type FormEvent } from 'react'
import { ArrowRight, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  CurrencyInput,
  EmptyState,
  IconButton,
  Input,
  Modal,
  Select,
  Table,
  TBody,
  TD,
  TFoot,
  TH,
  THead,
  TR,
  useToast,
} from '@/components/ui'
import { supabase } from '@/lib/supabase'
import { formatBRL, formatDate, todayISO } from '@/lib/format'
import { unwrap, useActiveCompanyId, useInvalidatingMutation, useTable } from '@/hooks/useSupabaseQuery'
import type { BankAccount, BankTransfer } from '@/lib/types'
import { QueryError, TableSkeleton, friendlyError, num, sumBy } from '../shared'
import { ALL_RECON_KEYS } from './api'

/** Aba "Transferências entre contas" (CRUD de bank_transfers). */
export function TransfersTab({ accounts }: { accounts: BankAccount[] }) {
  const toast = useToast()
  const list = useTable<BankTransfer>('bank_transfers', {
    order: [{ column: 'transfer_date', ascending: false }, { column: 'created_at', ascending: false }],
  })
  const [editing, setEditing] = useState<BankTransfer | 'new' | null>(null)
  const [deleting, setDeleting] = useState<BankTransfer | null>(null)
  const del = useInvalidatingMutation(
    async (id: string) => unwrap(await supabase.from('bank_transfers').delete().eq('id', id)),
    ALL_RECON_KEYS,
  )
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? '—'
  const rows = list.data ?? []

  return (
    <Card>
      <CardHeader
        title="Transferências entre contas"
        subtitle="Movimentações entre contas da própria empresa — não entram na DRE nem no fluxo consolidado; afetam o saldo de cada conta."
        actions={
          <Button size="sm" icon={<Plus size={15} />} disabled={accounts.length < 2} onClick={() => setEditing('new')}>
            Nova transferência
          </Button>
        }
      />
      {list.isLoading ? (
        <TableSkeleton rows={4} />
      ) : list.isError ? (
        <QueryError error={list.error} onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nenhuma transferência registrada"
          description={
            accounts.length < 2 ? 'Cadastre ao menos duas contas bancárias para registrar transferências.' : 'Registre aqui as transferências entre as contas da empresa.'
          }
        />
      ) : (
        <Table aria-label="Transferências entre contas">
          <THead>
            <tr>
              <TH>Data</TH>
              <TH>Origem</TH>
              <TH />
              <TH>Destino</TH>
              <TH>Descrição</TH>
              <TH align="right">Valor</TH>
              <TH>
                <span className="sr-only">Ações</span>
              </TH>
            </tr>
          </THead>
          <TBody>
            {rows.map((t) => (
              <TR key={t.id}>
                <TD className="whitespace-nowrap tabular-nums">{formatDate(t.transfer_date)}</TD>
                <TD className="font-medium">{name(t.from_account_id)}</TD>
                <TD className="w-6 text-muted">
                  <ArrowRight size={14} />
                </TD>
                <TD className="font-medium">{name(t.to_account_id)}</TD>
                <TD className="text-muted">{t.description || '—'}</TD>
                <TD numeric className="font-medium">
                  {formatBRL(t.amount)}
                </TD>
                <TD align="right">
                  <div className="flex justify-end gap-1.5">
                    <IconButton size="sm" label="Editar" icon={<Pencil size={14} />} onClick={() => setEditing(t)} />
                    <IconButton
                      size="sm"
                      label="Excluir"
                      icon={<Trash2 size={14} />}
                      className="hover:border-negative/50 hover:text-negative"
                      onClick={() => setDeleting(t)}
                    />
                  </div>
                </TD>
              </TR>
            ))}
          </TBody>
          <TFoot>
            <tr>
              <TD colSpan={5} className="text-muted">
                {rows.length} {rows.length === 1 ? 'transferência' : 'transferências'}
              </TD>
              <TD numeric>{formatBRL(sumBy(rows, (r) => r.amount))}</TD>
              <TD />
            </tr>
          </TFoot>
        </Table>
      )}
      {editing && (
        <TransferModal row={editing === 'new' ? null : editing} accounts={accounts} onClose={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Excluir transferência"
        message={
          deleting && (
            <>
              Excluir a transferência de {formatBRL(deleting.amount)} de {name(deleting.from_account_id)} para{' '}
              {name(deleting.to_account_id)}? Linhas de extrato conciliadas com ela voltam a ficar pendentes.
            </>
          )
        }
        confirmLabel="Excluir"
        loading={del.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return
          try {
            await del.mutateAsync(deleting.id)
            toast.success('Transferência excluída.')
            setDeleting(null)
          } catch (e) {
            toast.error(friendlyError(e))
          }
        }}
      />
    </Card>
  )
}

export function TransferModal({
  row,
  accounts,
  initial,
  onClose,
  onSaved,
}: {
  row: BankTransfer | null
  accounts: BankAccount[]
  initial?: Partial<Pick<BankTransfer, 'from_account_id' | 'to_account_id' | 'transfer_date' | 'amount' | 'description'>>
  onClose: () => void
  onSaved?: (id: string) => void | Promise<void>
}) {
  const toast = useToast()
  const companyId = useActiveCompanyId()
  const [from, setFrom] = useState(row?.from_account_id ?? initial?.from_account_id ?? '')
  const [to, setTo] = useState(row?.to_account_id ?? initial?.to_account_id ?? '')
  const [date, setDate] = useState(row?.transfer_date ?? initial?.transfer_date ?? todayISO())
  const [amount, setAmount] = useState<number | null>(row ? num(row.amount) : (initial?.amount ?? null))
  const [description, setDescription] = useState(row?.description ?? initial?.description ?? '')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})

  const mut = useInvalidatingMutation(async (payload: Record<string, unknown>) => {
    if (row) {
      unwrap(await supabase.from('bank_transfers').update(payload).eq('id', row.id))
      return row.id
    }
    const r = unwrap<{ id: string }>(
      await supabase.from('bank_transfers').insert({ ...payload, company_id: companyId }).select('id').single(),
    )
    return r.id
  }, ALL_RECON_KEYS)

  async function submit(ev: FormEvent) {
    ev.preventDefault()
    const e: Record<string, string> = {}
    if (!from) e.from = 'Selecione a conta de origem.'
    if (!to) e.to = 'Selecione a conta de destino.'
    else if (to === from) e.to = 'A conta de destino deve ser diferente da origem.'
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) e.date = 'Informe a data.'
    if (amount === null || !(amount > 0)) e.amount = 'O valor deve ser maior que zero.'
    setErrors(e)
    if (Object.keys(e).length) return
    try {
      const id = await mut.mutateAsync({
        from_account_id: from,
        to_account_id: to,
        transfer_date: date,
        amount,
        description: description.trim() || null,
      })
      await onSaved?.(id)
      toast.success(row ? 'Transferência atualizada.' : 'Transferência registrada.')
      onClose()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  const opts = (other: string) =>
    accounts.filter((a) => (a.active || a.id === from || a.id === to) && a.id !== other).map((a) => ({ value: a.id, label: a.name }))

  return (
    <Modal
      open
      onClose={mut.isPending ? () => {} : onClose}
      title={row ? 'Editar transferência' : 'Nova transferência'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancelar
          </Button>
          <Button type="submit" form="transfer-form" loading={mut.isPending}>
            {row ? 'Salvar alterações' : 'Registrar'}
          </Button>
        </>
      }
    >
      <form id="transfer-form" noValidate onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select label="Conta de origem" required value={from} error={errors.from} placeholder="Selecione" options={opts(to)} onChange={(e) => setFrom(e.target.value)} />
        <Select label="Conta de destino" required value={to} error={errors.to} placeholder="Selecione" options={opts(from)} onChange={(e) => setTo(e.target.value)} />
        <Input type="date" label="Data" required value={date} error={errors.date} onChange={(e) => setDate(e.target.value)} />
        <CurrencyInput label="Valor" required value={amount} error={errors.amount} onValueChange={setAmount} />
        <Input
          label="Descrição"
          containerClassName="sm:col-span-2"
          value={description}
          maxLength={200}
          placeholder="Opcional"
          onChange={(e) => setDescription(e.target.value)}
        />
      </form>
    </Modal>
  )
}
