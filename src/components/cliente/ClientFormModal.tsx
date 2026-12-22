import { useEffect, useMemo, useState, type FormEvent, useLayoutEffect } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/contexts/AuthContext'
import { unwrap } from '@/hooks/useSupabaseQuery'
import { getErrorMessage, supabase } from '@/lib/supabase'
import { useBusinessUnits } from '@/components/cadastros/queries'
import { PartyCombobox } from '@/components/cadastros/PartyCombobox'
import { useTable } from '@/hooks/useSupabaseQuery'
import { todayISO } from '@/lib/format'
import {
  CLIENT_KIND_LABEL,
  CLIENT_STATUS_LABEL,
  CLIENT_STATUS_ORDER,
  type Client,
  type ClientKind,
  type ClientStatus,
} from '@/lib/types'
import { SegmentedControl } from './SegmentedControl'
import { useClients, useInvalidateCliente } from './queries'
import { clientStatus } from './status'
import { EMAIL_RE, formatDocument, formatPhone, isValidDocumentLength, normalizeText } from './utils'

export interface ClientFormModalProps {
  open: boolean
  onClose: () => void
  /** cliente para edição; null/undefined = novo */
  client?: Client | null
  onSaved?: (client: Client) => void
  /** tipo fixo (a Caixa da Obra só cadastra OBRA) */
  fixedKind?: ClientKind
}

interface FormState {
  kind: ClientKind
  name: string
  obra_name: string
  document: string
  email: string
  phone: string
  address: string
  notes: string
  status: ClientStatus
  start_date: string
  end_date: string
  cash_number: string
  business_unit_id: string
}

const empty: FormState = {
  kind: 'obra',
  name: '',
  obra_name: '',
  document: '',
  email: '',
  phone: '',
  address: '',
  notes: '',
  status: 'ativo',
  start_date: '',
  end_date: '',
  cash_number: '',
  business_unit_id: '',
}

/** Próximo "Caixa Nº" (maior número usado + 1, com 3 dígitos). */
export function nextCashNumber(used: (string | null | undefined)[]): string {
  const max = used.reduce((m, v) => {
    const n = Number(String(v ?? '').replace(/\D/g, ''))
    return Number.isFinite(n) && n > m ? n : m
  }, 0)
  return String(max + 1).padStart(3, '0')
}

const orNull = (s: string) => (s.trim() ? s.trim() : null)

/** Unidade de cada tipo: Projeto → J1 Arquitetura; Obra → J1 Engenharia. */
export function unitForKind<U extends { name: string; description?: string | null }>(
  units: U[],
  kind: ClientKind,
): U | undefined {
  const re = kind === 'projeto' ? /arquitet/i : /engenhar/i
  return units.find((u) => re.test(u.name)) ?? units.find((u) => re.test(u.description ?? ''))
}

export function ClientFormModal({ open, onClose, client, onSaved, fixedKind }: ClientFormModalProps) {
  const toast = useToast()
  // empresa ativa: a do usuário ou, para o admin, a selecionada no topo
  const { activeCompanyId } = useAuth()
  const invalidate = useInvalidateCliente()
  const units = useBusinessUnits()
  const clients = useClients()
  const activeUnits = (units.data ?? []).filter((u) => u.active || u.id === client?.business_unit_id)
  const hasUnits = activeUnits.length > 0
  const [form, setForm] = useState<FormState>(empty)
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})
  const [saving, setSaving] = useState(false)
  const editing = !!client
  const [filledFrom, setFilledFrom] = useState<string | null>(null)

  // nomes que já existem no sistema: clientes (outras obras) e clientes do Contas a Receber
  const receivableNames = useTable<{ customer: string | null }>('accounts_receivable', {
    key: ['accounts_receivable', 'customer-names'],
    select: 'customer',
    enabled: open,
  })
  const knownNames = useMemo(() => {
    const byNorm = new Map<string, { name: string; kind: 'cliente' | 'receber' }>()
    for (const c of clients.data ?? []) byNorm.set(normalizeText(c.name), { name: c.name, kind: 'cliente' })
    for (const r of receivableNames.data ?? []) {
      const n = r.customer?.trim()
      if (n && !byNorm.has(normalizeText(n))) byNorm.set(normalizeText(n), { name: n, kind: 'receber' })
    }
    return [...byNorm.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  }, [clients.data, receivableNames.data])
  const nameKind = useMemo(() => new Map(knownNames.map((k) => [k.name, k.kind])), [knownNames])

  /** escolheu um nome já cadastrado: copia CPF/CNPJ, telefone e e-mail do cadastro mais recente */
  function chooseName(name: string) {
    set('name', name)
    if (editing) return
    const same = (clients.data ?? [])
      .filter((c) => normalizeText(c.name) === normalizeText(name))
      .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))[0]
    if (!same) {
      setFilledFrom(null)
      return
    }
    setForm((f) => ({
      ...f,
      document: f.document || same.document || '',
      phone: f.phone || same.phone || '',
      email: f.email || same.email || '',
    }))
    setFilledFrom(same.obra_name || same.name)
  }

  // layout effect: o formulário é reiniciado antes do 1º paint do modal (nada digitado se perde)
  useLayoutEffect(() => {
    if (!open) return
    setErrors({})
    setFilledFrom(null)
    setForm(
      client
        ? {
            kind: client.kind ?? 'obra',
            name: client.name,
            obra_name: client.obra_name ?? '',
            document: client.document ?? '',
            email: client.email ?? '',
            phone: client.phone ?? '',
            address: client.address ?? '',
            notes: client.notes ?? '',
            status: clientStatus(client),
            start_date: client.start_date ?? '',
            end_date: client.end_date ?? '',
            cash_number: client.cash_number ?? '',
            business_unit_id: client.business_unit_id ?? '',
          }
        : { ...empty, kind: fixedKind ?? 'obra', start_date: todayISO() },
    )
  }, [open, client, fixedKind])

  // novo cliente: unidade pelo tipo (Projeto → Arquitetura, Obra → Engenharia) e Caixa Nº só para obra
  useEffect(() => {
    if (!open || client) return
    setForm((f) => ({
      ...f,
      cash_number:
        f.kind === 'obra'
          ? f.cash_number || (clients.data ? nextCashNumber(clients.data.map((c) => c.cash_number)) : '')
          : '',
      business_unit_id: unitForKind(activeUnits, f.kind)?.id || f.business_unit_id || activeUnits[0]?.id || '',
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, client, clients.data, units.data, form.kind])

  const kindUnit = unitForKind(activeUnits, form.kind)
  function chooseKind(kind: ClientKind) {
    setForm((f) => ({
      ...f,
      kind,
      business_unit_id: unitForKind(activeUnits, kind)?.id || f.business_unit_id,
      cash_number:
        kind === 'projeto'
          ? ''
          : f.cash_number ||
            client?.cash_number ||
            (clients.data ? nextCashNumber(clients.data.map((c) => c.cash_number)) : ''),
    }))
    setErrors((e) => ({ ...e, business_unit_id: undefined }))
  }

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  function validate(): boolean {
    const e: typeof errors = {}
    if (!form.name.trim()) e.name = 'Informe o nome do cliente.'
    if (!isValidDocumentLength(form.document)) e.document = 'CPF deve ter 11 dígitos e CNPJ 14 dígitos.'
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) e.email = 'E-mail inválido.'
    const phoneDigits = form.phone.replace(/\D/g, '')
    if (phoneDigits && phoneDigits.length < 10) e.phone = 'Telefone incompleto.'
    if (hasUnits && !form.business_unit_id) e.business_unit_id = 'Selecione a unidade de negócio.'
    if (form.status === 'concluido' && form.end_date && form.start_date && form.end_date < form.start_date)
      e.end_date = 'A conclusão não pode ser antes do início.'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    if (!validate()) return
    if (!editing && !activeCompanyId) {
      toast.error('Nenhuma empresa selecionada.')
      return
    }
    setSaving(true)
    const payload = {
      kind: form.kind,
      name: form.name.trim(),
      document: orNull(form.document),
      email: orNull(form.email)?.toLowerCase() ?? null,
      phone: orNull(form.phone),
      address: orNull(form.address),
      notes: orNull(form.notes),
      obra_name: orNull(form.obra_name),
      status: form.status,
      start_date: form.start_date || null,
      end_date:
        form.status === 'concluido'
          ? form.end_date || todayISO()
          : form.status === 'inativo'
            ? form.end_date || null
            : null,
      cash_number: form.kind === 'projeto' ? null : orNull(form.cash_number),
      business_unit_id: form.business_unit_id || null,
    }
    try {
      const res = editing
        ? await supabase.from('clients').update(payload).eq('id', client!.id).select('*').single()
        : await supabase
            .from('clients')
            .insert({ ...payload, company_id: activeCompanyId })
            .select('*')
            .single()
      const saved = unwrap<Client>(res)
      await invalidate()
      toast.success(
        editing
          ? 'Cliente atualizado.'
          : form.kind === 'obra'
            ? 'Cliente de obra cadastrado e incluído na Caixa da Obra.'
            : 'Cliente de projeto cadastrado.',
      )
      onSaved?.(saved)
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
      title={editing ? 'Editar cliente' : 'Novo cliente'}
      description={form.kind === 'projeto' ? 'Dados do cliente e do projeto.' : 'Dados do cliente e da obra.'}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="client-form" loading={saving}>
            {editing ? 'Salvar alterações' : 'Cadastrar cliente'}
          </Button>
        </>
      }
    >
      <form id="client-form" onSubmit={handleSubmit} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          {fixedKind && !editing ? (
            <p className="rounded-sub bg-subtle px-4 py-2.5 text-sm text-muted">
              Tipo: <strong className="text-fg">{CLIENT_KIND_LABEL[fixedKind]}</strong>
              {kindUnit ? ` · ${kindUnit.name}` : ''} — entra direto na Caixa da Obra.
            </p>
          ) : (
            <>
              <p className="mb-1.5 text-sm font-medium text-fg">Tipo</p>
              <SegmentedControl<ClientKind>
                label="Tipo"
                size="md"
                value={form.kind}
                onChange={chooseKind}
                options={[
                  { value: 'projeto', label: 'Projeto' },
                  { value: 'obra', label: 'Obra' },
                ]}
              />
              <p className="mt-1.5 text-xs text-muted" data-testid="tipo-hint">
                {form.kind === 'projeto'
                  ? `Projeto vai para ${kindUnit?.name ?? 'J1 Arquitetura'} e não tem caixa.`
                  : `Obra vai para ${kindUnit?.name ?? 'J1 Engenharia'} e entra direto na Caixa da Obra.`}
              </p>
            </>
          )}
        </div>
        <PartyCombobox
          label="Nome do cliente"
          required
          autoFocus
          types={[]}
          freeSuggestions={knownNames.map((k) => k.name)}
          freeTag={(n) => (nameKind.get(n) === 'cliente' ? 'cliente cadastrado' : 'contas a receber')}
          value={{ partyId: null, name: form.name }}
          onChange={(v) => (knownNames.some((k) => k.name === v.name) ? chooseName(v.name) : set('name', v.name))}
          error={errors.name}
          hint={filledFrom ? `Cliente já existe — contato copiado de “${filledFrom}”.` : undefined}
          maxLength={160}
          placeholder="Ex.: Residência Silva"
        />
        <Input
          label={form.kind === 'projeto' ? 'Projeto' : 'Obra'}
          value={form.obra_name}
          onChange={(e) => set('obra_name', e.target.value)}
          maxLength={160}
          placeholder="Ex.: Cambôinhas"
        />
        {form.kind === 'obra' && (
          <Input
            label="Caixa Nº"
            value={form.cash_number}
            onChange={(e) => set('cash_number', e.target.value)}
            maxLength={20}
            placeholder="001"
          />
        )}
        <Select
          label="Unidade de negócio"
          required={hasUnits}
          value={form.business_unit_id}
          onChange={(e) => set('business_unit_id', e.target.value)}
          error={errors.business_unit_id}
          placeholder={hasUnits ? 'Selecione' : 'Nenhuma unidade cadastrada'}
          options={activeUnits.map((u) => ({ value: u.id, label: u.name }))}
          disabled={!hasUnits || (!!kindUnit && form.business_unit_id === kindUnit.id)}
          hint={
            kindUnit && form.business_unit_id === kindUnit.id
              ? `Definida pelo tipo (${CLIENT_KIND_LABEL[form.kind]}).`
              : undefined
          }
        />
        <Select
          label={form.kind === 'projeto' ? 'Status do projeto' : 'Status da obra'}
          value={form.status}
          onChange={(e) => {
            const v = e.target.value as ClientStatus
            set('status', v)
            if (v === 'concluido' && !form.end_date) set('end_date', todayISO())
          }}
          options={CLIENT_STATUS_ORDER.map((st) => ({
            value: st,
            label: CLIENT_STATUS_LABEL[st],
          }))}
        />
        <Input label="Início" type="date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} />
        {form.status === 'concluido' && (
          <Input
            label="Conclusão"
            type="date"
            value={form.end_date}
            onChange={(e) => set('end_date', e.target.value)}
            error={errors.end_date}
          />
        )}
        <Input
          label="CPF / CNPJ"
          value={form.document}
          onChange={(e) => set('document', formatDocument(e.target.value))}
          error={errors.document}
          inputMode="numeric"
          placeholder="000.000.000-00"
        />
        <Input
          label="Telefone"
          type="tel"
          value={form.phone}
          onChange={(e) => set('phone', formatPhone(e.target.value))}
          error={errors.phone}
          placeholder="(00) 00000-0000"
        />
        <Input
          label="E-mail"
          type="email"
          containerClassName="sm:col-span-2"
          value={form.email}
          onChange={(e) => set('email', e.target.value)}
          error={errors.email}
          placeholder="cliente@email.com"
        />
        <Input
          label={form.kind === 'projeto' ? 'Endereço' : 'Endereço da obra'}
          containerClassName="sm:col-span-2"
          value={form.address}
          onChange={(e) => set('address', e.target.value)}
          placeholder="Rua, número, bairro, cidade"
          maxLength={255}
        />
        <Textarea
          label="Observações"
          containerClassName="sm:col-span-2"
          value={form.notes}
          onChange={(e) => set('notes', e.target.value)}
          rows={3}
        />
      </form>
    </Modal>
  )
}
