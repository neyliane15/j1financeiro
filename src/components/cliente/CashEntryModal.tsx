import { useId, useState, type FormEvent, useLayoutEffect } from 'react'
import { Button } from '@/components/ui/Button'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { PartyCombobox, type PartyValue } from '@/components/cadastros/PartyCombobox'
import { useToast } from '@/components/ui/Toast'
import { unwrap } from '@/hooks/useSupabaseQuery'
import { todayISO } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { CashType, ClientCashView, ClientView } from '@/lib/types'
import { BankAccountSelect, useBankAccounts } from '@/components/empresa/lookups'
import { isBankDebit, needsBank } from '@/lib/payment'
import { useInvalidateCliente } from './queries'
import { SegmentedControl } from './SegmentedControl'
import { DEFAULT_CASH_CATEGORIES_V2, DEFAULT_SUBCATEGORIES, PAYMENT_METHODS } from './planilha'

/** Categorias padrão (planilha RESUMO DE CAIXA DE OBRA). */
export const DEFAULT_CASH_CATEGORIES = DEFAULT_CASH_CATEGORIES_V2

/** Junta sugestões padrão + já usadas, sem repetir (ignora caixa/acentos). */
export function mergeSuggestions(defaults: string[], used: (string | null | undefined)[]): string[] {
  const seen = new Map<string, string>()
  for (const v of [...defaults, ...used]) {
    const t = (v ?? '').trim()
    if (!t) continue
    const k = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    if (!seen.has(k)) seen.set(k, t)
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, 'pt-BR'))
}

export interface CashEntryModalProps {
  open: boolean
  onClose: () => void
  client: ClientView
  entry?: ClientCashView | null
  /** categorias já usadas (sugestões) */
  categories: string[]
  /** subcategorias já usadas (sugestões) */
  subcategories?: string[]
  /** favorecidos já usados em texto livre (sugestões) */
  suppliers?: string[]
}

interface FormState {
  entry_date: string
  category: string
  subcategory: string
  description: string
  type: CashType
  amount: number | null
  party: PartyValue
  payment_method: string
  bank_account_id: string
  notes: string
}

const blankForm = (): FormState => ({
  entry_date: todayISO(),
  category: '',
  subcategory: '',
  description: '',
  type: 'entrada',
  amount: null,
  party: { partyId: null, name: '' },
  payment_method: '',
  bank_account_id: '',
  notes: '',
})

export function CashEntryModal({ open, onClose, client, entry, categories, subcategories = [], suppliers = [] }: CashEntryModalProps) {
  const toast = useToast()
  const invalidate = useInvalidateCliente()
  const listId = useId()
  const subListId = useId()
  const [form, setForm] = useState<FormState>(blankForm)
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})
  const [saving, setSaving] = useState(false)
  const editing = !!entry

  // layout effect: o formulário é reiniciado antes do 1º paint do modal (nada digitado se perde)
  useLayoutEffect(() => {
    if (!open) return
    setErrors({})
    setForm(
      entry
        ? {
            entry_date: entry.entry_date,
            category: entry.category,
            subcategory: entry.subcategory ?? '',
            description: entry.description ?? '',
            type: entry.type,
            amount: Number(entry.amount),
            party: { partyId: entry.party_id ?? null, name: entry.supplier ?? '' },
            payment_method: entry.payment_method ?? '',
            bank_account_id: entry.bank_account_id ?? '',
            notes: entry.notes ?? '',
          }
        : blankForm(),
    )
  }, [open, entry])

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  const suggestions = mergeSuggestions(DEFAULT_CASH_CATEGORIES, categories)
  const subSuggestions = mergeSuggestions(DEFAULT_SUBCATEGORIES, subcategories)
  const payOptions = mergeSuggestions(PAYMENT_METHODS, [form.payment_method])
  const bankAccounts = useBankAccounts()
  // banco pedido para toda forma de pagamento (menos dinheiro); obrigatório se a empresa tem contas
  const bankShown = needsBank(form.payment_method)
  const bankRequired = bankShown && bankAccounts.all.some((a) => a.active)
  const bankDebit = isBankDebit(form.payment_method)

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    const e: typeof errors = {}
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.entry_date)) e.entry_date = 'Informe a data.'
    if (!form.category.trim()) e.category = 'Informe a categoria.'
    if (!form.amount || form.amount <= 0) e.amount = 'Informe um valor maior que zero.'
    if (bankRequired && !form.bank_account_id) e.bank_account_id = 'Selecione a conta bancária.'
    setErrors(e)
    if (Object.keys(e).length) return

    setSaving(true)
    const payload = {
      entry_date: form.entry_date,
      category: form.category.trim(),
      description: form.description.trim() || null,
      type: form.type,
      amount: Math.round(form.amount! * 100) / 100,
      subcategory: form.subcategory.trim() || null,
      supplier: form.party.name.trim() || null,
      party_id: form.party.partyId,
      payment_method: form.payment_method || null,
      // conta só é enviada quando usada (compatível com bancos sem a migration 0006)
      ...(bankShown || entry?.bank_account_id ? { bank_account_id: bankShown ? form.bank_account_id || null : null } : {}),
      notes: form.notes.trim() || null,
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
      size="lg"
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
          <span className="text-xs font-medium text-muted">
            Tipo<span className="ml-0.5 text-brand">*</span>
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
        <PartyCombobox
          label="Favorecido (fornecedor)"
          containerClassName="sm:col-span-2"
          value={form.party}
          onChange={(v) => set('party', v)}
          freeSuggestions={suppliers}
          placeholder={form.type === 'entrada' ? 'Ex.: o próprio cliente' : 'Fornecedor, colaborador ou prestador'}
        />
        <Input
          label="Categoria"
          required
          list={listId}
          value={form.category}
          onChange={(e) => set('category', e.target.value)}
          error={errors.category}
          placeholder="Ex.: CRÉDITO, MATERIAL..."
          maxLength={80}
          autoComplete="off"
        />
        <datalist id={listId}>
          {suggestions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <Input
          label="Sub-categoria"
          list={subListId}
          value={form.subcategory}
          onChange={(e) => set('subcategory', e.target.value)}
          placeholder="Ex.: FERRO, MÃO DE OBRA..."
          maxLength={80}
          autoComplete="off"
        />
        <datalist id={subListId}>
          {subSuggestions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <Input
          label="Descrição"
          value={form.description}
          onChange={(e) => set('description', e.target.value)}
          placeholder="Detalhes do lançamento"
          maxLength={255}
        />
        <Select
          label="Forma de pagamento"
          value={form.payment_method}
          onChange={(e) => set('payment_method', e.target.value)}
          placeholder="—"
          options={payOptions.map((p) => ({ value: p, label: p }))}
        />
        {bankShown && (
          <BankAccountSelect
            label={
              bankDebit
                ? form.type === 'entrada'
                  ? 'Banco creditado'
                  : 'Banco debitado'
                : form.type === 'entrada'
                  ? 'Banco do recebimento'
                  : 'Banco do pagamento'
            }
            required={bankRequired}
            className="sm:col-span-2"
            value={form.bank_account_id}
            error={errors.bank_account_id}
            hint="Cadastre novas contas em Cadastros → Bancos."
            onChange={(id) => set('bank_account_id', id)}
          />
        )}
        <Textarea
          label="Observação"
          containerClassName="sm:col-span-2"
          value={form.notes}
          onChange={(e) => set('notes', e.target.value)}
          rows={2}
          maxLength={500}
        />
      </form>
    </Modal>
  )
}
