import { useState, type FormEvent, useLayoutEffect } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Switch } from '@/components/ui/Switch'
import { StarRating } from '@/components/ui/StarRating'
import { Field } from '@/components/ui/Field'
import { Textarea } from '@/components/ui/Textarea'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/contexts/AuthContext'
import { unwrap } from '@/hooks/useSupabaseQuery'
import { getErrorMessage, supabase } from '@/lib/supabase'
import { PARTY_TYPE_LABEL, type Party, type PartyType } from '@/lib/types'
import { EMAIL_RE, formatDocument, formatPhone, isValidDocumentLength } from '@/components/cliente/utils'
import { useInvalidateCadastros } from './queries'

export interface PartyFormModalProps {
  open: boolean
  onClose: () => void
  type: PartyType
  party?: Party | null
  onSaved?: (p: Party) => void
}

interface FormState {
  name: string
  document: string
  email: string
  phone: string
  role: string
  pix_key: string
  bank_name: string
  agency: string
  account_number: string
  notes: string
  rating: number | null
  active: boolean
}

const empty: FormState = {
  name: '',
  document: '',
  email: '',
  phone: '',
  role: '',
  pix_key: '',
  bank_name: '',
  agency: '',
  account_number: '',
  notes: '',
  rating: null,
  active: true,
}

const orNull = (s: string) => (s.trim() ? s.trim() : null)

export const ROLE_LABEL: Record<PartyType, { label: string; placeholder: string }> = {
  colaborador: { label: 'Função', placeholder: 'Ex.: Pedreiro, Mestre de obras' },
  prestador: { label: 'Especialidade', placeholder: 'Ex.: Elétrica, Hidráulica, Gesso' },
  fornecedor: { label: 'Ramo / produtos', placeholder: 'Ex.: Material de construção, Ferro' },
}

/** Modal de cadastro de fornecedor / colaborador / prestador de serviço. */
export function PartyFormModal({ open, onClose, type, party, onSaved }: PartyFormModalProps) {
  const toast = useToast()
  const { activeCompanyId } = useAuth()
  const invalidate = useInvalidateCadastros()
  const [form, setForm] = useState<FormState>(empty)
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})
  const [saving, setSaving] = useState(false)
  const editing = !!party
  const typeLabel = PARTY_TYPE_LABEL[type]

  // layout effect: o formulário é reiniciado antes do 1º paint do modal (nada digitado se perde)
  useLayoutEffect(() => {
    if (!open) return
    setErrors({})
    setForm(
      party
        ? {
            name: party.name,
            document: party.document ?? '',
            email: party.email ?? '',
            phone: party.phone ?? '',
            role: party.role ?? '',
            pix_key: party.pix_key ?? '',
            bank_name: party.bank_name ?? '',
            agency: party.agency ?? '',
            account_number: party.account_number ?? '',
            notes: party.notes ?? '',
            rating: party.rating ?? null,
            active: party.active,
          }
        : empty,
    )
  }, [open, party])

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    const e: typeof errors = {}
    if (!form.name.trim()) e.name = 'Informe o nome.'
    if (!isValidDocumentLength(form.document)) e.document = 'CPF deve ter 11 dígitos e CNPJ 14 dígitos.'
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) e.email = 'E-mail inválido.'
    const phoneDigits = form.phone.replace(/\D/g, '')
    if (phoneDigits && phoneDigits.length < 10) e.phone = 'Telefone incompleto.'
    setErrors(e)
    if (Object.keys(e).length) return
    if (!editing && !activeCompanyId) {
      toast.error('Nenhuma empresa selecionada.')
      return
    }
    setSaving(true)
    const payload = {
      name: form.name.trim(),
      document: orNull(form.document),
      email: orNull(form.email)?.toLowerCase() ?? null,
      phone: orNull(form.phone),
      role: orNull(form.role),
      pix_key: orNull(form.pix_key),
      bank_name: orNull(form.bank_name),
      agency: orNull(form.agency),
      account_number: orNull(form.account_number),
      notes: orNull(form.notes),
      active: form.active,
      // só envia quando há nota (compatível com bancos sem a migration 0010)
      ...(form.rating || party?.rating ? { rating: form.rating } : {}),
    }
    try {
      const res = editing
        ? await supabase.from('parties').update(payload).eq('id', party!.id).select('*').single()
        : await supabase
            .from('parties')
            .insert({ ...payload, type, company_id: activeCompanyId })
            .select('*')
            .single()
      const saved = unwrap<Party>(res)
      await invalidate()
      toast.success(editing ? `${typeLabel} atualizado.` : `${typeLabel} cadastrado.`)
      onSaved?.(saved)
      onClose()
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const role = ROLE_LABEL[type]

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={editing ? `Editar ${typeLabel.toLowerCase()}` : `Novo ${typeLabel.toLowerCase()}`}
      description="Dados cadastrais, contato e dados bancários para pagamento."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="party-form" loading={saving}>
            {editing ? 'Salvar alterações' : 'Cadastrar'}
          </Button>
        </>
      }
    >
      <form id="party-form" onSubmit={handleSubmit} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Nome"
          required
          autoFocus
          containerClassName="sm:col-span-2"
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          error={errors.name}
          maxLength={160}
          placeholder={type === 'fornecedor' ? 'Razão social ou nome fantasia' : 'Nome completo'}
        />
        <Input
          label="CPF / CNPJ"
          value={form.document}
          onChange={(e) => set('document', formatDocument(e.target.value))}
          error={errors.document}
          inputMode="numeric"
          placeholder="000.000.000-00"
        />
        <Field label="Avaliação" hint="Estrelas para o ranking de compras (clique de novo para tirar).">
          <div className="flex h-11 items-center">
            <StarRating value={form.rating} onChange={(v) => set('rating', v)} size={22} label="Avaliação" />
          </div>
        </Field>
        <Input
          label={role.label}
          value={form.role}
          onChange={(e) => set('role', e.target.value)}
          maxLength={120}
          placeholder={role.placeholder}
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
          value={form.email}
          onChange={(e) => set('email', e.target.value)}
          error={errors.email}
          placeholder="contato@email.com"
        />

        <p className="pt-2 text-xs font-semibold uppercase tracking-wide text-muted sm:col-span-2">Dados bancários</p>
        <Input
          label="Chave PIX"
          containerClassName="sm:col-span-2"
          value={form.pix_key}
          onChange={(e) => set('pix_key', e.target.value)}
          maxLength={140}
          placeholder="CPF/CNPJ, e-mail, telefone ou chave aleatória"
        />
        <Input
          label="Banco"
          value={form.bank_name}
          onChange={(e) => set('bank_name', e.target.value)}
          maxLength={80}
          placeholder="Ex.: Itaú, Nubank"
        />
        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Agência"
            value={form.agency}
            onChange={(e) => set('agency', e.target.value.replace(/[^\dXx-]/g, ''))}
            maxLength={10}
            inputMode="numeric"
            placeholder="0000"
          />
          <Input
            label="Conta"
            value={form.account_number}
            onChange={(e) => set('account_number', e.target.value.replace(/[^\dXx-]/g, ''))}
            maxLength={20}
            inputMode="numeric"
            placeholder="00000-0"
          />
        </div>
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
          label="Cadastro ativo"
          description="Inativos não aparecem nas sugestões dos formulários, mas o histórico é mantido."
        />
      </form>
    </Modal>
  )
}
