import { useId, useState, type FormEvent, useLayoutEffect } from 'react'
import { Info } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { CurrencyInput } from '@/components/ui/CurrencyInput'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { PartyCombobox, type PartyValue } from '@/components/cadastros/PartyCombobox'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { unwrap } from '@/hooks/useSupabaseQuery'
import { formatBRL, formatNumber, parseNumber, todayISO } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { BudgetItem, BudgetStatus, ClientView } from '@/lib/types'
import { DEFAULT_CASH_CATEGORIES, mergeSuggestions } from './CashEntryModal'
import { DEFAULT_SUBCATEGORIES, PAYMENT_METHODS } from './planilha'
import { BankAccountSelect, useBankAccounts } from '@/components/empresa/lookups'
import { isBankDebit, needsBank } from '@/lib/payment'
import { useInvalidateCliente } from './queries'
import { SegmentedControl } from './SegmentedControl'
import { round2 } from './utils'

export const DEFAULT_BUDGET_CATEGORIES = DEFAULT_CASH_CATEGORIES.filter((c) => c !== 'CRÉDITO')

export interface BudgetItemModalProps {
  open: boolean
  onClose: () => void
  client: ClientView
  item?: BudgetItem | null
  categories: string[]
  suppliers: string[]
  subcategories?: string[]
}

interface FormState {
  item_date: string
  description: string
  category: string
  subcategory: string
  party: PartyValue
  payment_method: string
  bank_account_id: string
  quantity: string
  unit_price: number | null
  status: BudgetStatus
  notes: string
}

const blank = (): FormState => ({
  item_date: todayISO(),
  description: '',
  category: 'MATERIAL',
  subcategory: '',
  party: { partyId: null, name: '' },
  payment_method: '',
  bank_account_id: '',
  quantity: '1',
  unit_price: null,
  status: 'comprado',
  notes: '',
})

const fmtQty = (q: number) =>
  new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(q)

export function BudgetItemModal({ open, onClose, client, item, categories, suppliers, subcategories = [] }: BudgetItemModalProps) {
  const toast = useToast()
  const invalidate = useInvalidateCliente()
  const catList = useId()
  const subList = useId()
  const [form, setForm] = useState<FormState>(blank)
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})
  const [saving, setSaving] = useState(false)
  const editing = !!item

  // layout effect: o formulário é reiniciado antes do 1º paint do modal (nada digitado se perde)
  useLayoutEffect(() => {
    if (!open) return
    setErrors({})
    setForm(
      item
        ? {
            item_date: item.item_date,
            description: item.description,
            category: item.category,
            subcategory: item.subcategory ?? '',
            party: { partyId: item.party_id ?? null, name: item.supplier ?? '' },
            payment_method: item.payment_method ?? '',
            bank_account_id: item.bank_account_id ?? '',
            quantity: fmtQty(Number(item.quantity)),
            unit_price: Number(item.unit_price),
            status: item.status,
            notes: item.notes ?? '',
          }
        : blank(),
    )
  }, [open, item])

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  const qty = parseNumber(form.quantity)
  const qtyValid = Number.isFinite(qty) && qty > 0
  const total = qtyValid && form.unit_price !== null ? round2(qty * form.unit_price) : 0

  const catSuggestions = mergeSuggestions(DEFAULT_BUDGET_CATEGORIES, categories)
  const subSuggestions = mergeSuggestions(DEFAULT_SUBCATEGORIES, subcategories)
  const payOptions = mergeSuggestions(PAYMENT_METHODS, [form.payment_method])
  const bankAccounts = useBankAccounts()
  // banco pedido para toda forma de pagamento (menos dinheiro); obrigatório se a empresa tem contas
  const bankShown = needsBank(form.payment_method)
  const bankRequired = bankShown && bankAccounts.all.some((a) => a.active)
  const bankDebit = isBankDebit(form.payment_method)
  // legado: itens "Pendente" (antigo Orçado) continuam editáveis com o status atual
  const legacyPending = item?.status === 'orcado'

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    const e: typeof errors = {}
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.item_date)) e.item_date = 'Informe a data.'
    if (!form.description.trim()) e.description = 'Descreva o item.'
    if (!form.category.trim()) e.category = 'Informe a categoria.'
    if (!qtyValid) e.quantity = 'Quantidade deve ser maior que zero.'
    else if (Math.round(qty * 1000) / 1000 !== qty) e.quantity = 'Use no máximo 3 casas decimais.'
    if (form.unit_price === null || form.unit_price < 0) e.unit_price = 'Informe o valor unitário.'
    if (bankRequired && !form.bank_account_id)
      e.bank_account_id = bankDebit ? 'Selecione a conta debitada.' : 'Selecione o banco do pagamento.'
    if (form.status === 'comprado' && total <= 0 && !e.unit_price)
      e.unit_price = 'Item comprado precisa ter valor para abater no caixa.'
    setErrors(e)
    if (Object.keys(e).length) return

    setSaving(true)
    const payload = {
      item_date: form.item_date,
      description: form.description.trim(),
      category: form.category.trim(),
      supplier: form.party.name.trim() || null,
      party_id: form.party.partyId,
      subcategory: form.subcategory.trim() || null,
      payment_method: form.payment_method || null,
      // conta só é enviada quando usada (compatível com bancos sem a migration 0006)
      ...(bankShown || item?.bank_account_id ? { bank_account_id: bankShown ? form.bank_account_id || null : null } : {}),
      quantity: qty,
      unit_price: round2(form.unit_price!),
      status: form.status,
      notes: form.notes.trim() || null,
    }
    try {
      if (editing) {
        unwrap(await supabase.from('budget_items').update(payload).eq('id', item!.id).select('id').single())
      } else {
        unwrap(
          await supabase
            .from('budget_items')
            .insert({ ...payload, client_id: client.id, company_id: client.company_id })
            .select('id')
            .single(),
        )
      }
      await invalidate()
      toast.success(
        editing
          ? 'Item atualizado.'
          : form.status === 'comprado'
            ? 'Item registrado e abatido no caixa da obra.'
            : 'Item registrado.',
      )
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
      title={editing ? 'Editar item do orçamento' : 'Novo item do orçamento'}
      description={`Orçamento de ${client.name}`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="budget-item-form" loading={saving}>
            {editing ? 'Salvar alterações' : 'Adicionar item'}
          </Button>
        </>
      }
    >
      <form id="budget-item-form" onSubmit={handleSubmit} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="text-xs font-medium text-muted">
            Status<span className="ml-0.5 text-brand">*</span>
          </span>
          <SegmentedControl<BudgetStatus>
            label="Status do item"
            size="md"
            className="w-full"
            value={form.status}
            onChange={(v) => set('status', v)}
            options={[
              { value: 'comprado', label: 'Comprado', activeClassName: 'bg-brand text-white' },
              ...(legacyPending
                ? [{ value: 'orcado' as const, label: 'Pendente', activeClassName: 'bg-white text-ink' }]
                : []),
              { value: 'cancelado', label: 'Cancelado', activeClassName: 'bg-white/15 text-fg line-through' },
            ]}
          />
          <p className="mt-1 flex items-start gap-2 rounded-sub border border-brand/30 bg-brand-soft px-3 py-2 text-xs text-fg">
            <Info size={14} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />
            <span>
              Itens <strong>Comprado</strong> abatem automaticamente no caixa da obra (uma saída é criada e mantida em
              sincronia). Itens <strong>Cancelado</strong> não afetam o caixa.
            </span>
          </p>
        </div>
        <Input
          label="Item / descrição"
          required
          autoFocus
          containerClassName="sm:col-span-2"
          value={form.description}
          onChange={(e) => set('description', e.target.value)}
          error={errors.description}
          placeholder="Ex.: Cimento CP-II 50kg"
          maxLength={200}
        />
        <Input
          label="Data"
          type="date"
          required
          value={form.item_date}
          onChange={(e) => set('item_date', e.target.value)}
          error={errors.item_date}
        />
        <Input
          label="Categoria"
          required
          list={catList}
          value={form.category}
          onChange={(e) => set('category', e.target.value)}
          error={errors.category}
          autoComplete="off"
          maxLength={80}
        />
        <datalist id={catList}>
          {catSuggestions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <Input
          label="Sub-categoria"
          list={subList}
          value={form.subcategory}
          onChange={(e) => set('subcategory', e.target.value)}
          autoComplete="off"
          maxLength={80}
          placeholder="Ex.: FERRO, ACABAMENTO..."
        />
        <datalist id={subList}>
          {subSuggestions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <Select
          label="Forma de pagamento"
          value={form.payment_method}
          onChange={(e) => set('payment_method', e.target.value)}
          placeholder="—"
          options={payOptions.map((p) => ({ value: p, label: p }))}
        />
        {bankShown && (
          <BankAccountSelect
            label={bankDebit ? 'Banco debitado' : 'Banco do pagamento'}
            required={bankRequired}
            value={form.bank_account_id}
            error={errors.bank_account_id}
            hint="Conta de onde o valor saiu. Cadastre novas contas em Cadastros → Bancos."
            onChange={(id) => set('bank_account_id', id)}
          />
        )}
        <PartyCombobox
          label="Fornecedor"
          containerClassName="sm:col-span-2"
          value={form.party}
          onChange={(v) => set('party', v)}
          types={['fornecedor', 'prestador', 'colaborador']}
          freeSuggestions={suppliers}
          placeholder="Opcional — busque no cadastro ou digite"
        />
        <Input
          label="Quantidade"
          required
          inputMode="decimal"
          value={form.quantity}
          onChange={(e) => set('quantity', e.target.value.replace(/[^\d.,]/g, ''))}
          onBlur={() => qtyValid && set('quantity', fmtQty(qty))}
          error={errors.quantity}
          className="text-right tabular-nums"
        />
        <CurrencyInput
          label="Valor unitário"
          required
          value={form.unit_price}
          onValueChange={(v) => set('unit_price', v === null ? null : Math.abs(v))}
          error={errors.unit_price}
        />
        <div
          className="flex items-center justify-between rounded-sub bg-subtle px-4 py-3 sm:col-span-2"
          aria-live="polite"
        >
          <span className="text-sm text-muted">
            Total {qtyValid && form.unit_price !== null ? `(${fmtQty(qty)} × ${formatNumber(form.unit_price)})` : ''}
          </span>
          <span className="text-xl font-semibold tabular-nums text-fg">{formatBRL(total)}</span>
        </div>
        <Textarea
          label="Observações"
          containerClassName="sm:col-span-2"
          value={form.notes}
          onChange={(e) => set('notes', e.target.value)}
          rows={2}
        />
      </form>
    </Modal>
  )
}
