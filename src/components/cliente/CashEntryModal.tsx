import { useId, useMemo, useState, type FormEvent, useLayoutEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/Button'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { PartyCombobox, type PartyValue } from '@/components/cadastros/PartyCombobox'
import { useToast } from '@/components/ui/Toast'
import { unwrap } from '@/hooks/useSupabaseQuery'
import { formatBRL, formatDate, todayISO } from '@/lib/format'
import { installmentPlan } from '@/lib/installments'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { CashType, ClientCashView, ClientView } from '@/lib/types'
import { BankAccountSelect, useBankAccounts } from '@/components/empresa/lookups'
import { isBankDebit, needsBank } from '@/lib/payment'
import { useInvalidateCliente } from './queries'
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
  const queryClient = useQueryClient()
  const invalidate = useInvalidateCliente()
  const listId = useId()
  const subListId = useId()
  const [form, setForm] = useState<FormState>(blankForm)
  const [errors, setErrors] = useState<Partial<Record<keyof FormState | 'installments', string>>>({})
  const [saving, setSaving] = useState(false)
  const [installments, setInstallments] = useState('1')
  const editing = !!entry
  // novos lançamentos são só ENTRADAS (saídas vêm do Orçamento comprado);
  // entrada em várias parcelas vai para o Contas a Receber
  const nInst = editing ? 1 : Math.trunc(Number(installments))
  const parcelado = !editing && nInst > 1
  const plan = useMemo(
    () =>
      parcelado && form.amount && form.amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(form.entry_date)
        ? installmentPlan(form.amount, nInst, form.entry_date)
        : [],
    [parcelado, nInst, form.amount, form.entry_date],
  )

  // layout effect: o formulário é reiniciado antes do 1º paint do modal (nada digitado se perde)
  useLayoutEffect(() => {
    if (!open) return
    setErrors({})
    setInstallments('1')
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
    if (!editing && !(Number.isInteger(Number(installments)) && nInst >= 1 && nInst <= 120))
      e.installments = 'Informe de 1 a 120 parcelas.'
    setErrors(e)
    if (Object.keys(e).length) return

    if (plan.length > 1) {
      setSaving(true)
      try {
        const group = crypto.randomUUID()
        const base = form.description.trim() || `Caixa da obra – ${client.obra_name || client.name}`
        unwrap(
          await supabase.from('accounts_receivable').insert(
            plan.map((p, i) => ({
              company_id: client.company_id,
              client_id: client.id,
              business_unit_id: client.business_unit_id ?? null,
              customer: form.party.name.trim() || client.name,
              description: `${base} (${i + 1}/${plan.length})`,
              amount: p.amount,
              competence_date: form.entry_date,
              due_date: p.due_date,
              payment_method: form.payment_method || null,
              ...(bankShown ? { bank_account_id: form.bank_account_id || null } : {}),
              subcategory: form.subcategory.trim() || null,
              notes: form.notes.trim() || null,
              client_cash_category: form.category.trim(),
              installment_group: group,
              installment_number: i + 1,
              installment_count: plan.length,
            })),
          ),
        )
        await invalidate()
        await queryClient.invalidateQueries({ queryKey: ['accounts_receivable_view'] })
        toast.success(`${plan.length} parcelas lançadas no Contas a Receber.`)
        onClose()
      } catch (err) {
        toast.error(getErrorMessage(err))
      } finally {
        setSaving(false)
      }
      return
    }

    setSaving(true)
    const payload = {
      entry_date: form.entry_date,
      category: form.category.trim(),
      description: form.description.trim() || null,
      // novo lançamento é sempre entrada; saídas antigas mantêm o tipo ao editar
      type: editing ? form.type : ('entrada' as CashType),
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
            {editing ? 'Salvar alterações' : parcelado ? 'Lançar parcelas' : 'Registrar'}
          </Button>
        </>
      }
    >
      <form id="cash-entry-form" onSubmit={handleSubmit} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <p className="rounded-sub bg-subtle px-4 py-2.5 text-xs text-muted sm:col-span-2">
          {editing && form.type === 'saida' ? (
            <>
              <strong className="text-negative">Saída</strong> lançada antes da mudança. Novas saídas entram pelo{' '}
              <strong className="text-fg">Orçamento</strong> (itens comprados).
            </>
          ) : (
            <>
              <strong className="text-positive">Entrada</strong> no caixa da obra. As saídas entram pelo{' '}
              <strong className="text-fg">Orçamento</strong> (itens comprados).
            </>
          )}
        </p>
        {!editing && (
          <Input
            type="number"
            label="Parcelas"
            min={1}
            max={120}
            step={1}
            value={installments}
            error={errors.installments}
            containerClassName="sm:col-span-2"
            hint="Com 2 ou mais, as parcelas vão para o Contas a Receber e cada uma entra no caixa quando for recebida."
            onChange={(e) => {
              setInstallments(e.target.value)
              setErrors((x) => ({ ...x, installments: undefined }))
            }}
          />
        )}
        <Input
          label={parcelado ? '1º vencimento' : 'Data'}
          type="date"
          required
          value={form.entry_date}
          onChange={(e) => set('entry_date', e.target.value)}
          error={errors.entry_date}
        />
        <CurrencyInput
          label={parcelado ? 'Valor total' : 'Valor'}
          required
          value={form.amount}
          onValueChange={(v) => set('amount', v === null ? null : Math.abs(v))}
          error={errors.amount}
        />
        <PartyCombobox
          label={form.type === 'saida' ? 'Favorecido (fornecedor)' : 'Favorecido'}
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
        {plan.length > 1 && (
          <div className="rounded-sub bg-subtle px-4 py-3 sm:col-span-2" role="group" aria-label="Parcelas">
            <p className="mb-2 text-sm text-muted">
              {plan.length}× no Contas a Receber · total {formatBRL(form.amount ?? 0)}
            </p>
            <ul className="grid grid-cols-1 gap-x-6 gap-y-1 text-[13px] tabular-nums sm:grid-cols-2" data-testid="plano-parcelas">
              {plan.map((p, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span className="text-muted">
                    {i + 1}/{plan.length} · {formatDate(p.due_date)}
                  </span>
                  <span>{formatBRL(p.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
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
