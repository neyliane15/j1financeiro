import { useEffect, useId, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { unwrap } from '@/hooks/useSupabaseQuery'
import { todayISO } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { CashType, ClientCashView, ClientView } from '@/lib/types'
import { useInvalidateCliente } from './queries'
import { SegmentedControl } from './SegmentedControl'

export const DEFAULT_CASH_CATEGORIES = [
  'Aporte do cliente',
  'Material',
  'Mão de obra',
  'Serviços',
  'Equipamentos',
  'Taxas',
  'Outros',
]

export interface CashEntryModalProps {
  open: boolean
  onClose: () => void
  client: ClientView
  entry?: ClientCashView | null
  /** categorias já usadas (sugestões) */
  categories: string[]
}

interface FormState {
  entry_date: string
  category: string
  description: string
  type: CashType
  amount: number | null
}

export function CashEntryModal({ open, onClose, client, entry, categories }: CashEntryModalProps) {
  const toast = useToast()
  const invalidate = useInvalidateCliente()
  const listId = useId()
  const [form, setForm] = useState<FormState>({ entry_date: todayISO(), category: '', description: '', type: 'entrada', amount: null })
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})
  const [saving, setSaving] = useState(false)
  const editing = !!entry

  useEffect(() => {
    if (!open) return
    setErrors({})
    setForm(
      entry
        ? {
            entry_date: entry.entry_date,
            category: entry.category,
            description: entry.description ?? '',
            type: entry.type,
            amount: Number(entry.amount),
          }
        : { entry_date: todayISO(), category: '', description: '', type: 'entrada', amount: null },
    )
  }, [open, entry])

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  const suggestions = Array.from(new Set([...DEFAULT_CASH_CATEGORIES, ...categories])).sort((a, b) =>
    a.localeCompare(b, 'pt-BR'),
  )

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    const e: typeof errors = {}
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.entry_date)) e.entry_date = 'Informe a data.'
    if (!form.category.trim()) e.category = 'Informe a categoria.'
    if (!form.amount || form.amount <= 0) e.amount = 'Informe um valor maior que zero.'
    setErrors(e)
    if (Object.keys(e).length) return

    setSaving(true)
    const payload = {
      entry_date: form.entry_date,
      category: form.category.trim(),
      description: form.description.trim() || null,
      type: form.type,
      amount: Math.round(form.amount! * 100) / 100,
    }
    try {
      if (editing) {
        unwrap(await supabase.from('client_cash_entries').update(payload).eq('id', entry!.id).select('id').single())
      } else {
        unwrap(
          await supabase
            .from('client_cash_entries')
            .insert({ ...payload, client_id: client.id, company_id: client.company_id })
            .select('id')
            .single(),
        )
      }
      await invalidate()
      toast.success(editing ? 'Lançamento atualizado.' : 'Lançamento registrado.')
      onClose()
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={editing ? 'Editar lançamento' : 'Novo lançamento'}
      description={`Caixa de ${client.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="cash-entry-form" loading={saving}>
            {editing ? 'Salvar alterações' : 'Registrar'}
          </Button>
        </>
      }
    >
      <form id="cash-entry-form" onSubmit={handleSubmit} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="text-xs font-medium text-muted" id={`${listId}-type`}>
            Tipo<span className="ml-0.5 text-orange">*</span>
          </span>
          <SegmentedControl<CashType>
            label="Tipo do lançamento"
            size="md"
            className="w-full"
            value={form.type}
            onChange={(v) => set('type', v)}
            options={[
              { value: 'entrada', label: 'Entrada', activeClassName: 'bg-positive text-ink' },
              { value: 'saida', label: 'Saída', activeClassName: 'bg-negative text-white' },
            ]}
          />
        </div>
        <Input
          label="Data"
          type="date"
          required
          value={form.entry_date}
          onChange={(e) => set('entry_date', e.target.value)}
          error={errors.entry_date}
        />
        <CurrencyInput
          label="Valor"
          required
          value={form.amount}
          onValueChange={(v) => set('amount', v === null ? null : Math.abs(v))}
          error={errors.amount}
        />
        <Input
          label="Categoria"
          required
          list={listId}
          containerClassName="sm:col-span-2"
          value={form.category}
          onChange={(e) => set('category', e.target.value)}
          error={errors.category}
          placeholder="Ex.: Aporte do cliente, Material..."
          maxLength={80}
          autoComplete="off"
        />
        <datalist id={listId}>
          {suggestions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <Input
          label="Descrição"
          containerClassName="sm:col-span-2"
          value={form.description}
          onChange={(e) => set('description', e.target.value)}
          placeholder="Detalhes do lançamento"
          maxLength={255}
        />
      </form>
    </Modal>
  )
}
