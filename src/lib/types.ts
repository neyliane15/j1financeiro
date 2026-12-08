// Tipos das tabelas, views e RPCs do contrato (docs/CONTRATO.md).
// Observação: colunas `numeric` chegam do PostgREST como number (ou string em
// valores muito grandes). Use `Number(x)` ou `formatBRL(x)` ao exibir.

export type UUID = string
/** 'yyyy-MM-dd' */
export type ISODate = string
/** timestamptz ISO */
export type Timestamp = string

// ---------- Enums ----------
export type UserRole = 'admin' | 'company_admin' | 'company_user'
export type CategoryType = 'receita' | 'despesa'
export type DreGroup =
  | 'receita_bruta'
  | 'deducoes'
  | 'custos'
  | 'despesas_operacionais'
  | 'receitas_financeiras'
  | 'despesas_financeiras'
  | 'impostos'
export type CashType = 'entrada' | 'saida'
export type BudgetStatus = 'orcado' | 'comprado' | 'cancelado'
export type PayableStatus = 'pago' | 'vencido' | 'pendente'
export type ReceivableStatus = 'recebido' | 'vencido' | 'pendente'

export const USER_ROLE_LABEL: Record<UserRole, string> = {
  admin: 'Administrador',
  company_admin: 'Admin da empresa',
  company_user: 'Usuário',
}
export const CATEGORY_TYPE_LABEL: Record<CategoryType, string> = { receita: 'Receita', despesa: 'Despesa' }
export const DRE_GROUP_LABEL: Record<DreGroup, string> = {
  receita_bruta: 'Receita bruta',
  deducoes: 'Deduções',
  custos: 'Custos',
  despesas_operacionais: 'Despesas operacionais',
  receitas_financeiras: 'Receitas financeiras',
  despesas_financeiras: 'Despesas financeiras',
  impostos: 'Impostos (IRPJ/CSLL)',
}
export const DRE_GROUP_ORDER: DreGroup[] = [
  'receita_bruta',
  'deducoes',
  'custos',
  'despesas_operacionais',
  'receitas_financeiras',
  'despesas_financeiras',
  'impostos',
]
export const CASH_TYPE_LABEL: Record<CashType, string> = { entrada: 'Entrada', saida: 'Saída' }
export const BUDGET_STATUS_LABEL: Record<BudgetStatus, string> = {
  orcado: 'Orçado',
  comprado: 'Comprado',
  cancelado: 'Cancelado',
}

// ---------- Tabelas ----------
export interface Company {
  id: UUID
  name: string
  document: string | null
  email: string | null
  phone: string | null
  active: boolean
  created_at: Timestamp
}

export interface Profile {
  id: UUID
  company_id: UUID | null
  full_name: string | null
  email: string | null
  role: UserRole
  active: boolean
  created_at: Timestamp
}

export interface Category {
  id: UUID
  company_id: UUID
  name: string
  type: CategoryType
  dre_group: DreGroup
  created_at: Timestamp
}

export interface AccountPayable {
  id: UUID
  company_id: UUID
  description: string
  supplier: string | null
  category_id: UUID | null
  amount: number
  competence_date: ISODate
  due_date: ISODate
  paid_date: ISODate | null
  paid_amount: number | null
  payment_method: string | null
  notes: string | null
  created_by: UUID | null
  created_at: Timestamp
}

export interface AccountPayableView extends AccountPayable {
  category_name: string | null
  dre_group: DreGroup | null
  status: PayableStatus
}

export interface AccountReceivable {
  id: UUID
  company_id: UUID
  description: string
  customer: string | null
  client_id: UUID | null
  category_id: UUID | null
  amount: number
  competence_date: ISODate
  due_date: ISODate
  received_date: ISODate | null
  received_amount: number | null
  payment_method: string | null
  notes: string | null
  created_by: UUID | null
  created_at: Timestamp
}

export interface AccountReceivableView extends AccountReceivable {
  category_name: string | null
  dre_group: DreGroup | null
  status: ReceivableStatus
}

export interface Client {
  id: UUID
  company_id: UUID
  name: string
  document: string | null
  email: string | null
  phone: string | null
  address: string | null
  notes: string | null
  active: boolean
  created_at: Timestamp
}

export interface ClientView extends Client {
  total_entradas: number
  total_saidas: number
  saldo: number
  total_orcado: number
  total_comprado: number
}

export interface ClientCashEntry {
  id: UUID
  company_id: UUID
  client_id: UUID
  entry_date: ISODate
  category: string
  description: string | null
  type: CashType
  amount: number
  budget_item_id: UUID | null
  created_by: UUID | null
  created_at: Timestamp
}

export interface ClientCashView extends ClientCashEntry {
  entrada: number
  saida: number
  valor: number
  caixa: number
}

export interface BudgetItem {
  id: UUID
  company_id: UUID
  client_id: UUID
  item_date: ISODate
  description: string
  category: string
  supplier: string | null
  quantity: number
  unit_price: number
  /** coluna gerada: round(quantity*unit_price, 2) */
  total: number
  status: BudgetStatus
  notes: string | null
  created_by: UUID | null
  created_at: Timestamp
}

export interface CashTransaction {
  id: UUID
  company_id: UUID
  transaction_date: ISODate
  description: string
  category_id: UUID | null
  type: CashType
  amount: number
  created_by: UUID | null
  created_at: Timestamp
}

// ---------- Inserts (campos com default omitidos/opcionais) ----------
type AutoFields = 'id' | 'company_id' | 'created_by' | 'created_at'
export type Insert<T, Optional extends keyof T = never> = Omit<T, AutoFields | Optional> &
  Partial<Pick<T, Extract<AutoFields, keyof T> | Optional>>

export type CompanyInsert = Omit<Company, 'id' | 'created_at' | 'active'> & { active?: boolean }
export type CategoryInsert = Insert<Category>
export type AccountPayableInsert = Insert<
  AccountPayable,
  'supplier' | 'category_id' | 'competence_date' | 'paid_date' | 'paid_amount' | 'payment_method' | 'notes'
>
export type AccountReceivableInsert = Insert<
  AccountReceivable,
  | 'customer'
  | 'client_id'
  | 'category_id'
  | 'competence_date'
  | 'received_date'
  | 'received_amount'
  | 'payment_method'
  | 'notes'
>
export type ClientInsert = Insert<Client, 'document' | 'email' | 'phone' | 'address' | 'notes' | 'active'>
export type ClientCashEntryInsert = Insert<ClientCashEntry, 'entry_date' | 'description' | 'budget_item_id'>
export type BudgetItemInsert = Omit<Insert<BudgetItem, 'item_date' | 'category' | 'supplier' | 'quantity' | 'status' | 'notes'>, 'total'>
export type CashTransactionInsert = Insert<CashTransaction, 'category_id'>

// ---------- RPCs ----------
export interface ReportParams {
  p_start: ISODate
  p_end: ISODate
  p_company_id?: UUID | null
}

export interface CashFlowRow {
  month: ISODate
  entradas: number
  saidas: number
  saldo: number
  saldo_acumulado: number
}

export interface CashFlowProjectionRow extends CashFlowRow {
  entradas_previstas: number
  saidas_previstas: number
}

export interface DreRow {
  month: ISODate
  dre_group: DreGroup
  category_name: string
  total: number
}

export interface DreSummaryRow {
  month: ISODate
  receita_bruta: number
  deducoes: number
  receita_liquida: number
  custos: number
  lucro_bruto: number
  despesas_operacionais: number
  resultado_operacional: number
  resultado_financeiro: number
  impostos: number
  resultado_liquido: number
}

export interface DreVsCashRow {
  month: ISODate
  resultado_dre: number
  saldo_caixa: number
  diferenca: number
}

export interface CompanyDashboard {
  a_pagar_mes: number
  a_receber_mes: number
  vencidos_pagar: number
  vencidos_receber: number
  saldo_caixa_total: number
  total_clientes: number
  /** quantidade de contas a pagar vencidas (extra do backend) */
  qtd_vencidos_pagar?: number
  /** quantidade de contas a receber vencidas (extra do backend) */
  qtd_vencidos_receber?: number
}

export type RpcName =
  | 'rpc_cash_flow'
  | 'rpc_cash_flow_projection'
  | 'rpc_dre'
  | 'rpc_dre_summary'
  | 'rpc_dre_vs_cash'
  | 'rpc_company_dashboard'

export interface RpcReturns {
  rpc_cash_flow: CashFlowRow[]
  rpc_cash_flow_projection: CashFlowProjectionRow[]
  rpc_dre: DreRow[]
  rpc_dre_summary: DreSummaryRow[]
  rpc_dre_vs_cash: DreVsCashRow[]
  rpc_company_dashboard: CompanyDashboard
}

export interface RpcArgs {
  rpc_cash_flow: ReportParams
  rpc_cash_flow_projection: ReportParams
  rpc_dre: ReportParams
  rpc_dre_summary: ReportParams
  rpc_dre_vs_cash: ReportParams
  rpc_company_dashboard: { p_company_id?: UUID | null }
}

// ---------- Edge Function admin-users ----------
export type AdminUsersRequest =
  | {
      action: 'create_company_user'
      company?: { name: string; document?: string; email?: string; phone?: string }
      company_id?: UUID
      user: { email: string; password: string; full_name: string; role: 'company_admin' | 'company_user' }
    }
  | { action: 'list_users' }
  | {
      action: 'update_user'
      user_id: UUID
      full_name?: string
      role?: UserRole
      active?: boolean
      password?: string
      company_id?: UUID | null
    }
  | { action: 'delete_user'; user_id: UUID }
  | { action: 'set_company_active'; company_id: UUID; active: boolean }
  | { action: 'delete_company'; company_id: UUID }

export interface AdminUserListItem extends Profile {
  company?: Pick<Company, 'id' | 'name' | 'active'> | null
  companies?: Pick<Company, 'id' | 'name' | 'active'> | null
  company_name?: string | null
}

export interface CreateCompanyUserResponse {
  company_id: UUID
  user_id: UUID
}
