import { useEffect, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { Switch } from '@/components/ui/Switch'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/contexts/AuthContext'
import { unwrap } from '@/hooks/useSupabaseQuery'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { Client, Company } from '@/lib/types'
import { useInvalidateCliente } from './queries'
import { EMAIL_RE, formatDocument, formatPhone, isValidDocumentLength } from './utils'

export interface ClientFormModalProps {
  open: boolean
  onClose: () => void
  /** cliente para edição; null/undefined = novo */
  client?: Client | null
  onSaved?: (client: Client) => void
}

interface FormState {
  name: string
  document: string
  email: string
  phone: string
  address: string
  notes: string
  active: boolean
  company_id: string
}

const empty: FormState = { name: '', document: '', email: '', phone: '', address: '', notes: '', active: true, company_id: '' }

const orNull = (s: string) => (s.trim() ? s.trim() : null)

export function ClientFormModal({ open, onClose, client, onSaved }: ClientFormModalProps) {
  const toast = useToast()
  const { isAdmin, profile } = useAuth()
  const invalidate = useInvalidateCliente()
  const [form, setForm] = useState<FormState>(empty)
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})
  const [saving, setSaving] = useState(false)
  const editing = !!client
  // Admin não possui empresa: ao criar cliente precisa escolher a empresa.
  const needsCompany = isAdmin && !profile?.company_id && !editing

  const companies = useQuery({
    queryKey: ['companies'],
    enabled: open && needsCompany,
    queryFn: async () => unwrap<Company[]>(await supabase.from('companies').select('*').order('name')),
  })

  useEffect(() => {
    if (!open) return
    setErrors({})
    setForm(
      client
        ? {
            name: client.name,
            document: client.document ?? '',
            email: client.email ?? '',
            phone: client.phone ?? '',
            address: client.address ?? '',
            notes: client.notes ?? '',
            active: client.active,
            company_id: client.company_id,
          }
        : empty,
    )
  }, [open, client])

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
    if (needsCompany && !form.company_id) e.company_id = 'Selecione a empresa.'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    if (!validate()) return
    setSaving(true)
    const payload = {
      name: form.name.trim(),
      document: orNull(form.document),
      email: orNull(form.email)?.toLowerCase() ?? null,
      phone: orNull(form.phone),
      address: orNull(form.address),
      notes: orNull(form.notes),
      active: form.active,
      ...(needsCompany ? { company_id: form.company_id } : {}),
    }
    try {
      const res = editing
        ? await supabase.from('clients').update(payload).eq('id', client!.id).select('*').single()
        : await supabase.from('clients').insert(payload).select('*').single()
      const saved = unwrap<Client>(res)
      await invalidate()
      toast.success(editing ? 'Cliente atualizado.' : 'Cliente cadastrado.')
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
      description="Dados do cliente e da obra."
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
        {needsCompany && (
          <Select
            label="Empresa"
            required
            containerClassName="sm:col-span-2"
            value={form.company_id}
            onChange={(e) => set('company_id', e.target.value)}
            placeholder={companies.isLoading ? 'Carregando empresas...' : 'Selecione a empresa'}
            options={(companies.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
            error={errors.company_id ?? (companies.error ? getErrorMessage(companies.error) : null)}
          />
        )}
        <Input
          label="Nome do cliente / obra"
          required
          autoFocus
          containerClassName="sm:col-span-2"
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          error={errors.name}
          maxLength={160}
          placeholder="Ex.: Residência Silva"
        />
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
          label="Endereço da obra"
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
        <Switch
          className="sm:col-span-2"
          checked={form.active}
          onChange={(v) => set('active', v)}
          label="Cliente ativo"
          description="Clientes inativos continuam com caixa e orçamento, mas ficam ocultos no filtro padrão."
        />
      </form>
    </Modal>
  )
}
