import { useState, type FormEvent } from 'react'
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { Button, CurrencyInput, Input, Modal, Select, cn, useToast } from '@/components/ui'
import { supabase } from '@/lib/supabase'
import { todayISO } from '@/lib/format'
import { unwrap, useActiveCompanyId, useInvalidatingMutation } from '@/hooks/useSupabaseQuery'
import { formUnitDefault, useBusinessUnit } from '@/hooks/useBusinessUnit'
import type { AccountV2Fields, CashTransaction, CashType } from '@/lib/types'
import { FINANCE_KEYS, friendlyError, num, useCategories } from './shared'
import { DEFAULT_SUBCATEGORIES, SUBCATEGORY_ON_ACCOUNTS } from './accounts-model'
import {
  BankAccountSelect,
  BusinessUnitSelect,
  CostCenterSelect,
  PartyCombobox,
  SubcategoryInput,
} from './lookups'

export type TxRow = CashTransaction &
  AccountV2Fields & { supplier?: string | null; categories?: { name: string } | null }

export interface TxInitial {
  type?: CashType
  transaction_date?: string
  description?: string
  amount?: number
  bank_account_id?: string
}

/** Modal de lançamento avulso (cash_transactions) — usado no Fluxo de Caixa e na Conciliação. */
export function CashTransactionModal({
  row,
  initial,
  lockType,
  onClose,
  onSaved,
}: {
  row: TxRow | null
  initial?: TxInitial
  /** impede trocar entrada/saída (ex.: criado a partir de linha do extrato) */
  lockType?: boolean
  onClose: () => void
  onSaved?: (id: string) => void | Promise<void>
}) {
  const toast = useToast()
  const categories = useCategories()
  const bu = useBusinessUnit()
  const [type, setType] = useState<CashType>(row?.type ?? initial?.type ?? 'entrada')
  const [date, setDate] = useState(row?.transaction_date ?? initial?.transaction_date ?? todayISO())
  const [description, setDescription] = useState(row?.description ?? initial?.description ?? '')
  const [categoryId, setCategoryId] = useState(row?.category_id ?? '')
  const [amount, setAmount] = useState<number | null>(row ? num(row.amount) : (initial?.amount ?? null))
  const [unitId, setUnitId] = useState(row ? (row.business_unit_id ?? '') : formUnitDefault(bu.selectedId))
  const [costCenterId, setCostCenterId] = useState(row?.cost_center_id ?? '')
  const [bankAccountId, setBankAccountId] = useState(row?.bank_account_id ?? initial?.bank_account_id ?? '')
  const [subcategory, setSubcategory] = useState(row?.subcategory ?? '')
  const [party, setParty] = useState<{ text: string; partyId: string | null }>({
    text: row?.supplier ?? '',
    partyId: row?.party_id ?? null,
  })
  const hasSubcategory = SUBCATEGORY_ON_ACCOUNTS
  const [errors, setErrors] = useState<{ date?: string; description?: string; amount?: string; unit?: string }>({})

  const catOptions = categories.data.filter((c) => c.type === (type === 'entrada' ? 'receita' : 'despesa'))

  const companyId = useActiveCompanyId()
  const mut = useInvalidatingMutation(async (payload: Record<string, unknown>) => {
    if (row) {
      unwrap(await supabase.from('cash_transactions').update(payload).eq('id', row.id))
      return row.id
    }
    // company_id explícito: o admin não tem empresa no perfil (default current_company_id() = null)
    if (!companyId) throw new Error('Nenhuma empresa selecionada.')
    const created = unwrap<{ id: string }>(
      await supabase.from('cash_transactions').insert({ ...payload, company_id: companyId }).select('id').single(),
    )
    return created.id
  }, FINANCE_KEYS)

  async function submit(ev: FormEvent) {
    ev.preventDefault()
    const e: typeof errors = {}
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) e.date = 'Informe a data.'
    if (!description.trim()) e.description = 'Informe a descrição.'
    if (amount === null || !(amount > 0)) e.amount = 'O valor deve ser maior que zero.'
    if (bu.hasUnits && !unitId) e.unit = 'Selecione a unidade.'
    setErrors(e)
    if (Object.keys(e).length) return
    const payload: Record<string, unknown> = {
      transaction_date: date,
      description: description.trim(),
      category_id: categoryId || null,
      type,
      amount,
      business_unit_id: unitId || null,
      cost_center_id: costCenterId || null,
      bank_account_id: bankAccountId || null,
      supplier: party.text.trim() || null,
      party_id: party.partyId,
    }
    if (hasSubcategory) payload.subcategory = subcategory.trim() || null
    try {
      const id = await mut.mutateAsync(payload)
      await onSaved?.(id)
      toast.success(row ? 'Lançamento atualizado.' : 'Lançamento criado.')
      onClose()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  return (
    <Modal
      open
      onClose={mut.isPending ? () => {} : onClose}
      title={row ? 'Editar lançamento' : 'Novo lançamento avulso'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={mut.isPending}>
            Cancelar
          </Button>
          <Button type="submit" form="tx-form" loading={mut.isPending}>
            {row ? 'Salvar alterações' : 'Cadastrar'}
          </Button>
        </>
      }
    >
      <form id="tx-form" noValidate onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-xs font-medium text-muted">
            Tipo<span className="ml-0.5 text-brand">*</span>
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {(['entrada', 'saida'] as CashType[]).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={type === t}
                disabled={lockType && type !== t}
                onClick={() => {
                  setType(t)
                  setCategoryId('')
                }}
                className={cn(
                  'inline-flex h-11 items-center justify-center gap-2 rounded-field border text-sm font-medium transition-colors',
                  type === t
                    ? t === 'entrada'
                      ? 'border-positive bg-positive-soft text-positive'
                      : 'border-negative bg-negative-soft text-negative'
                    : 'border-edge bg-subtle text-muted hover:text-fg',
                )}
              >
                {t === 'entrada' ? <ArrowUpRight size={16} /> : <ArrowDownLeft size={16} />}
                {t === 'entrada' ? 'Entrada' : 'Saída'}
              </button>
            ))}
          </div>
        </fieldset>
        <Input
          label="Descrição"
          required
          autoFocus
          containerClassName="sm:col-span-2"
          value={description}
          maxLength={200}
          error={errors.description}
          onChange={(e) => {
            setDescription(e.target.value)
            setErrors((x) => ({ ...x, description: undefined }))
          }}
        />
        <Input
          type="date"
          label="Data"
          required
          value={date}
          error={errors.date}
          onChange={(e) => {
            setDate(e.target.value)
            setErrors((x) => ({ ...x, date: undefined }))
          }}
        />
        <CurrencyInput
          label="Valor"
          required
          value={amount}
          error={errors.amount}
          onValueChange={(v) => {
            setAmount(v)
            setErrors((x) => ({ ...x, amount: undefined }))
          }}
        />
        <PartyCombobox
          label="Fornecedor"
          text={party.text}
          partyId={party.partyId}
          onChange={setParty}
          className="sm:col-span-2"
          placeholder="Opcional — cadastro ou texto livre"
        />
        <Select
          label="Categoria"
          containerClassName="sm:col-span-2"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          placeholder="Sem categoria"
          options={catOptions.map((c) => ({ value: c.id, label: c.name }))}
          hint="A categoria define em qual linha da DRE o lançamento aparece."
        />
        <BusinessUnitSelect
          value={unitId}
          required={bu.hasUnits}
          error={errors.unit}
          onChange={(v) => {
            setUnitId(v)
            setErrors((x) => ({ ...x, unit: undefined }))
          }}
        />
        <CostCenterSelect
          value={costCenterId}
          onChange={(id, cc) => {
            setCostCenterId(id)
            if (cc?.business_unit_id && !unitId) setUnitId(cc.business_unit_id)
          }}
        />
        <BankAccountSelect value={bankAccountId} onChange={setBankAccountId} />
        {hasSubcategory && (
          <SubcategoryInput value={subcategory} onChange={setSubcategory} suggestions={DEFAULT_SUBCATEGORIES} />
        )}
      </form>
    </Modal>
  )
}
