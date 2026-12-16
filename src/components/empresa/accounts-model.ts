import { num } from './shared'
import type { AccountPayableView, AccountReceivableView, AccountV2Fields } from '@/lib/types'

/** Modelo comum de Contas a Pagar/Receber (sem dependências de UI — usado também pelo sino do topo). */
export type AccountsKind = 'pagar' | 'receber'

export interface KindConfig {
  table: 'accounts_payable' | 'accounts_receivable'
  view: 'accounts_payable_view' | 'accounts_receivable_view'
  partyField: 'supplier' | 'customer'
  settledDateField: 'paid_date' | 'received_date'
  settledAmountField: 'paid_amount' | 'received_amount'
  settledStatus: 'pago' | 'recebido'
  categoryType: 'despesa' | 'receita'
  title: string
  subtitle: string
  partyLabel: string
  entity: string
  newLabel: string
  settleVerb: string
  settleTitle: string
  settledLabel: string
  settledDateLabel: string
  settledAmountLabel: string
  undoLabel: string
  withClient: boolean
}

export const ACCOUNTS_CONFIG: Record<AccountsKind, KindConfig> = {
  pagar: {
    table: 'accounts_payable',
    view: 'accounts_payable_view',
    partyField: 'supplier',
    settledDateField: 'paid_date',
    settledAmountField: 'paid_amount',
    settledStatus: 'pago',
    categoryType: 'despesa',
    title: 'Contas a Pagar',
    subtitle: 'Controle de despesas, vencimentos e pagamentos',
    partyLabel: 'Fornecedor',
    entity: 'conta a pagar',
    newLabel: 'Nova conta a pagar',
    settleVerb: 'Pagar',
    settleTitle: 'Baixar pagamento',
    settledLabel: 'Pago',
    settledDateLabel: 'Data do pagamento',
    settledAmountLabel: 'Valor pago',
    undoLabel: 'Estornar pagamento',
    withClient: false,
  },
  receber: {
    table: 'accounts_receivable',
    view: 'accounts_receivable_view',
    partyField: 'customer',
    settledDateField: 'received_date',
    settledAmountField: 'received_amount',
    settledStatus: 'recebido',
    categoryType: 'receita',
    title: 'Contas a Receber',
    subtitle: 'Controle de receitas, vencimentos e recebimentos',
    partyLabel: 'Cliente',
    entity: 'conta a receber',
    newLabel: 'Nova conta a receber',
    settleVerb: 'Receber',
    settleTitle: 'Registrar recebimento',
    settledLabel: 'Recebido',
    settledDateLabel: 'Data do recebimento',
    settledAmountLabel: 'Valor recebido',
    undoLabel: 'Estornar recebimento',
    withClient: true,
  },
}

/** Linha normalizada (pagar/receber). */
export interface AccountRow {
  id: string
  description: string
  party: string | null
  party_id: string | null
  client_id: string | null
  category_id: string | null
  category_name: string | null
  amount: number
  competence_date: string
  due_date: string
  settled_date: string | null
  settled_amount: number | null
  payment_method: string | null
  notes: string | null
  status: 'pago' | 'recebido' | 'pendente' | 'vencido'
  business_unit_id: string | null
  cost_center_id: string | null
  bank_account_id: string | null
  subcategory: string | null
  /** a view/tabela expõe a coluna subcategory (V2) */
  hasSubcategory: boolean
  vence_hoje: boolean | null
  dias_atraso: number | null
  /** parcela N de M (só Contas a Receber) */
  installment_group: string | null
  installment_number: number | null
  installment_count: number | null
}

export type AnyAccountView = (AccountPayableView | AccountReceivableView) & AccountV2Fields

export function normalizeAccount(kind: AccountsKind, r: AnyAccountView): AccountRow {
  const v2 = {
    party_id: r.party_id ?? null,
    business_unit_id: r.business_unit_id ?? null,
    cost_center_id: r.cost_center_id ?? null,
    bank_account_id: r.bank_account_id ?? null,
    subcategory: r.subcategory ?? null,
    hasSubcategory: 'subcategory' in r,
    vence_hoje: r.vence_hoje ?? null,
    dias_atraso: r.dias_atraso ?? null,
    client_id: r.client_id ?? null,
    installment_group: null as string | null,
    installment_number: null as number | null,
    installment_count: null as number | null,
  }
  if (kind === 'pagar') {
    const p = r as AccountPayableView & AccountV2Fields
    return {
      id: p.id,
      description: p.description,
      party: p.supplier,
      category_id: p.category_id,
      category_name: p.category_name,
      amount: num(p.amount),
      competence_date: p.competence_date,
      due_date: p.due_date,
      settled_date: p.paid_date,
      settled_amount: p.paid_amount === null ? null : num(p.paid_amount),
      payment_method: p.payment_method,
      notes: p.notes,
      status: p.status,
      ...v2,
    }
  }
  const c = r as AccountReceivableView & AccountV2Fields
  return {
    id: c.id,
    description: c.description,
    party: c.customer,
    category_id: c.category_id,
    category_name: c.category_name,
    amount: num(c.amount),
    competence_date: c.competence_date,
    due_date: c.due_date,
    settled_date: c.received_date,
    settled_amount: c.received_amount === null ? null : num(c.received_amount),
    payment_method: c.payment_method,
    notes: c.notes,
    status: c.status,
    ...v2,
    installment_group: c.installment_group ?? null,
    installment_number: c.installment_number ?? null,
    installment_count: c.installment_count ?? null,
  }
}

/** Subcategorias padrão (CONTRATO_V2 §6) — sugestões; o campo é livre. */
export const DEFAULT_SUBCATEGORIES = [
  'CAIXA',
  'LEGALIZAÇÃO',
  'FERRO',
  'BRUTO',
  'MADEIRA',
  'DIVERSOS',
  'MÃO DE OBRA',
  'ELÉTRICA',
  'HIDRÁULICA',
  'ACABAMENTO',
  'ADM DE OBRA',
  'SUPERVISÃO DE OBRA',
]

/** Subcategorias a mais no Contas a Receber (somadas às de cima). */
export const RECEIVABLE_SUBCATEGORIES = ['PROJETO', 'VISTORIA']


/**
 * accounts_payable/accounts_receivable/cash_transactions têm a coluna `subcategory` (0005_v2.sql):
 * campo no formulário + envio no payload.
 */
export const SUBCATEGORY_ON_ACCOUNTS = true
