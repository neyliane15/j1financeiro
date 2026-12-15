import { useMemo, useState, type FormEvent, useLayoutEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CirclePause, Landmark, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  CurrencyInput,
  EmptyState,
  IconButton,
  Input,
  Modal,
  PageSpinner,
  Select,
  Switch,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  useToast,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { QueryError } from '@/components/cliente/QueryError'
import { UnitBadge } from '@/components/cadastros/UnitBadge'
import { useBankAccounts, useBusinessUnits, useInvalidateCadastros } from '@/components/cadastros/queries'
import { useAuth } from '@/contexts/AuthContext'
import { unwrap, useActiveCompanyId } from '@/hooks/useSupabaseQuery'
import { formatBRL, formatDate, todayISO } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { BankAccount, BankAccountBalance } from '@/lib/types'

const orNull = (s: string) => (s.trim() ? s.trim() : null)

/** Principais bancos do Brasil (código COMPE + nome) para sugerir no cadastro. */
export const BANCOS_BR = [
  '001 – Banco do Brasil',
  '033 – Santander',
  '104 – Caixa Econômica Federal',
  '237 – Bradesco',
  '341 – Itaú Unibanco',
  '077 – Banco Inter',
  '260 – Nubank',
  '336 – C6 Bank',
  '756 – Sicoob',
  '748 – Sicredi',
  '422 – Safra',
  '208 – BTG Pactual',
  '212 – Banco Original',
  '290 – PagBank',
  '323 – Mercado Pago',
  '380 – PicPay',
  '197 – Stone',
  '403 – Cora',
  '070 – BRB',
  '004 – Banco do Nordeste',
  '041 – Banrisul',
  '021 – Banestes',
  '085 – Ailos',
  '136 – Unicred',
  '655 – Banco Votorantim',
]

// ---------------------------------------------------------------- Bancos
function useBankBalances() {
  const companyId = useActiveCompanyId()
  return useQuery({
    queryKey: ['bank_account_balances_view', 'cadastros', companyId],
    enabled: !!companyId,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.from('bank_account_balances_view').select('*').eq('company_id', companyId!)
      if (error) return new Map<string, BankAccountBalance>()
      return new Map((data as BankAccountBalance[]).map((b) => [b.bank_account_id, b]))
    },
  })
}

export function BanksSection() {
  const toast = useToast()
  const banks = useBankAccounts()
  const units = useBusinessUnits()
  const balances = useBankBalances()
  const invalidate = useInvalidateCadastros()
  const [editing, setEditing] = useState<BankAccount | null>(null)
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState<BankAccount | null>(null)
  const [busy, setBusy] = useState(false)
  const unitById = useMemo(() => new Map((units.data ?? []).map((u) => [u.id, u])), [units.data])

  async function toggle(b: BankAccount) {
    try {
      const { error } = await supabase.from('bank_accounts').update({ active: !b.active }).eq('id', b.id)
      if (error) throw error
      await invalidate()
      toast.success(b.active ? 'Conta inativada.' : 'Conta reativada.')
    } catch (err) {
      toast.error(getErrorMessage(err))
    }
  }
  async function remove() {
    if (!deleting) return
    setBusy(true)
    try {
      const { error } = await supabase.from('bank_accounts').delete().eq('id', deleting.id)
      if (error) throw error
      await invalidate()
      toast.success('Conta excluída.')
      setDeleting(null)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const list = banks.data ?? []
  return (
    <Card>
      <CardHeader
        title="Contas bancárias"
        subtitle="Contas usadas para pagar e receber; o saldo inicial é a base da conciliação bancária"
        actions={
          <Button
            icon={<Plus size={16} />}
            onClick={() => {
              setEditing(null)
              setOpen(true)
            }}
          >
            Nova conta
          </Button>
        }
      />
      {banks.isError ? (
        <QueryError error={banks.error} onRetry={() => void banks.refetch()} />
      ) : banks.isLoading ? (
        <PageSpinner />
      ) : list.length === 0 ? (
        <EmptyState
          icon={<Landmark size={22} />}
          title="Nenhuma conta bancária"
          description="Cadastre as contas da empresa com o saldo inicial para acompanhar saldos e conciliar extratos."
        />
      ) : (
        <Table aria-label="Contas bancárias">
          <THead>
            <tr>
              <TH>Conta</TH>
              <TH>Banco / agência / conta</TH>
              <TH>Chave PIX</TH>
              <TH>Unidade</TH>
              <TH align="right">Saldo inicial</TH>
              <TH align="right">Saldo no sistema</TH>
              <TH>Situação</TH>
              <TH align="right">
                <span className="sr-only">Ações</span>
              </TH>
            </tr>
          </THead>
          <TBody>
            {list.map((b) => {
              const u = b.business_unit_id ? unitById.get(b.business_unit_id) : undefined
              const bal = balances.data?.get(b.id)
              return (
                <TR key={b.id} className={cn(!b.active && 'text-muted')}>
                  <TD className="font-medium">{b.name}</TD>
                  <TD className="whitespace-nowrap text-xs">
                    {[b.bank_name, b.agency && `ag. ${b.agency}`, b.account_number && `cc ${b.account_number}`]
                      .filter(Boolean)
                      .join(' · ') || <span className="text-muted">—</span>}
                  </TD>
                  <TD className="text-xs">{b.pix_key || <span className="text-muted">—</span>}</TD>
                  <TD>{u ? <UnitBadge unit={u} /> : <span className="text-muted">—</span>}</TD>
                  <TD numeric>
                    {formatBRL(b.initial_balance)}
                    <span className="block text-xs text-muted">em {formatDate(b.initial_balance_date)}</span>
                  </TD>
                  <TD numeric className={cn('font-semibold', bal && Number(bal.saldo_sistema) < 0 && 'text-negative')}>
                    {bal ? formatBRL(bal.saldo_sistema) : <span className="text-muted">—</span>}
                  </TD>
                  <TD>
                    <Badge variant={b.active ? 'success' : 'neutral'}>{b.active ? 'Ativa' : 'Inativa'}</Badge>
                  </TD>
                  <TD align="right" className="whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <IconButton
                        size="sm"
                        label={`Editar ${b.name}`}
                        icon={<Pencil size={14} />}
                        onClick={() => {
                          setEditing(b)
                          setOpen(true)
                        }}
                      />
                      <IconButton
                        size="sm"
                        label={b.active ? `Inativar ${b.name}` : `Reativar ${b.name}`}
                        icon={b.active ? <CirclePause size={14} /> : <RotateCcw size={14} />}
                        onClick={() => void toggle(b)}
                      />
                      <IconButton
                        size="sm"
                        label={`Excluir ${b.name}`}
                        icon={<Trash2 size={14} />}
                        onClick={() => setDeleting(b)}
                        className="hover:border-negative/50 hover:text-negative"
                      />
                    </div>
                  </TD>
                </TR>
              )
            })}
          </TBody>
        </Table>
      )}
      <BankModal open={open} onClose={() => setOpen(false)} bank={editing} />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={remove}
        loading={busy}
        title="Excluir conta bancária"
        confirmLabel="Excluir"
        message={
          <p>
            Excluir <strong className="text-fg">{deleting?.name}</strong>? As linhas de extrato importadas desta conta
            também serão apagadas e os lançamentos ficam sem conta. Para manter o histórico, prefira inativar.
          </p>
        }
      />
    </Card>
  )
}

export function BankModal({ open, onClose, bank }: { open: boolean; onClose: () => void; bank: BankAccount | null }) {
  const toast = useToast()
  const { activeCompanyId } = useAuth()
  const units = useBusinessUnits()
  const invalidate = useInvalidateCadastros()
  const [f, setF] = useState({
    name: '',
    bank_name: '',
    agency: '',
    account_number: '',
    pix_key: '',
    business_unit_id: '',
    initial_balance: 0 as number | null,
    initial_balance_date: todayISO(),
    active: true,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  // layout effect: o formulário é reiniciado antes do 1º paint do modal (nada digitado se perde)
  useLayoutEffect(() => {
    if (!open) return
    setErrors({})
    setF({
      name: bank?.name ?? '',
      bank_name: bank?.bank_name ?? '',
      agency: bank?.agency ?? '',
      account_number: bank?.account_number ?? '',
      pix_key: bank?.pix_key ?? '',
      business_unit_id: bank?.business_unit_id ?? '',
      initial_balance: bank ? Number(bank.initial_balance) : 0,
      initial_balance_date: bank?.initial_balance_date ?? todayISO(),
      active: bank?.active ?? true,
    })
  }, [open, bank])

  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => {
    setF((s) => ({ ...s, [k]: v }))
    setErrors((e) => ({ ...e, [k]: '' }))
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!f.name.trim()) errs.name = 'Informe um nome para a conta.'
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.initial_balance_date))
      errs.initial_balance_date = 'Informe a data do saldo inicial.'
    setErrors(errs)
    if (Object.values(errs).some(Boolean)) return
    setSaving(true)
    const payload = {
      name: f.name.trim(),
      bank_name: orNull(f.bank_name),
      agency: orNull(f.agency),
      account_number: orNull(f.account_number),
      pix_key: orNull(f.pix_key),
      business_unit_id: f.business_unit_id || null,
      initial_balance: Math.round((f.initial_balance ?? 0) * 100) / 100,
      initial_balance_date: f.initial_balance_date,
      active: f.active,
    }
    try {
      unwrap(
        bank
          ? await supabase.from('bank_accounts').update(payload).eq('id', bank.id).select('id').single()
          : await supabase
              .from('bank_accounts')
              .insert({ ...payload, company_id: activeCompanyId })
              .select('id')
              .single(),
      )
      await invalidate()
      toast.success(bank ? 'Conta atualizada.' : 'Conta cadastrada.')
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
      title={bank ? 'Editar conta bancária' : 'Nova conta bancária'}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="bank-form" loading={saving}>
            {bank ? 'Salvar alterações' : 'Cadastrar conta'}
          </Button>
        </>
      }
    >
      <form id="bank-form" onSubmit={submit} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Nome da conta"
          required
          autoFocus
          containerClassName="sm:col-span-2"
          value={f.name}
          onChange={(e) => set('name', e.target.value)}
          error={errors.name}
          maxLength={80}
          placeholder="Ex.: Itaú PJ"
        />
        <Input
          label="Banco"
          list="prumo-bancos-br"
          value={f.bank_name}
          onChange={(e) => set('bank_name', e.target.value)}
          maxLength={80}
          placeholder="Digite ou escolha (ex.: 341 – Itaú Unibanco)"
        />
        <datalist id="prumo-bancos-br">
          {BANCOS_BR.map((b) => (
            <option key={b} value={b} />
          ))}
        </datalist>
        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Agência"
            value={f.agency}
            onChange={(e) => set('agency', e.target.value.replace(/[^\dXx-]/g, ''))}
            maxLength={10}
            inputMode="numeric"
          />
          <Input
            label="Conta"
            value={f.account_number}
            onChange={(e) => set('account_number', e.target.value.replace(/[^\dXx-]/g, ''))}
            maxLength={20}
            inputMode="numeric"
          />
        </div>
        <Input label="Chave PIX" value={f.pix_key} onChange={(e) => set('pix_key', e.target.value)} maxLength={140} />
        <Select
          label="Unidade de negócio"
          value={f.business_unit_id}
          onChange={(e) => set('business_unit_id', e.target.value)}
          placeholder="Todas / nenhuma"
          options={(units.data ?? [])
            .filter((u) => u.active || u.id === f.business_unit_id)
            .map((u) => ({ value: u.id, label: u.name }))}
        />
        <CurrencyInput
          label="Saldo inicial"
          value={f.initial_balance}
          onValueChange={(v) => set('initial_balance', v)}
          hint="Saldo da conta na data abaixo"
        />
        <Input
          label="Data do saldo inicial"
          type="date"
          required
          value={f.initial_balance_date}
          onChange={(e) => set('initial_balance_date', e.target.value)}
          error={errors.initial_balance_date}
          hint="Movimentos a partir desta data entram no saldo"
        />
        <Switch className="sm:col-span-2" checked={f.active} onChange={(v) => set('active', v)} label="Conta ativa" />
      </form>
    </Modal>
  )
}
