import { useState, type FormEvent, useLayoutEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { useToast } from '@/components/ui/Toast'
import { EMAIL_RE, formatDocument, formatPhone, isValidDocumentLength } from '@/components/cliente/utils'
import { getErrorMessage } from '@/lib/supabase'
import type { Company, CreateCompanyUserResponse } from '@/lib/types'
import { adminKeys, adminUsers, generatePassword } from './api'
import type { Credentials } from './CredentialsModal'
import { PasswordField } from './PasswordField'

type CompanyRole = 'company_admin' | 'company_user'

export interface CreateUserModalProps {
  open: boolean
  onClose: () => void
  /** empresa existente (adicionar usuário); ausente = nova empresa + primeiro usuário */
  company?: Company | null
  onCreated: (cred: Credentials) => void
}

interface FormState {
  c_name: string
  c_document: string
  c_email: string
  c_phone: string
  full_name: string
  email: string
  password: string
  role: CompanyRole
}

const blank = (): FormState => ({
  c_name: '',
  c_document: '',
  c_email: '',
  c_phone: '',
  full_name: '',
  email: '',
  password: generatePassword(),
  role: 'company_admin',
})

export const ROLE_OPTIONS = [
  { value: 'company_admin', label: 'Administrador da empresa' },
  { value: 'company_user', label: 'Usuário' },
]

export function CreateUserModal({ open, onClose, company, onCreated }: CreateUserModalProps) {
  const toast = useToast()
  const qc = useQueryClient()
  const newCompany = !company
  const [form, setForm] = useState<FormState>(blank)
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({})
  const [saving, setSaving] = useState(false)

  // layout effect: o formulário é reiniciado antes do 1º paint do modal (nada digitado se perde)
  useLayoutEffect(() => {
    if (!open) return
    setErrors({})
    setForm({ ...blank(), role: company ? 'company_user' : 'company_admin' })
  }, [open, company])

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  function validate() {
    const e: typeof errors = {}
    if (newCompany) {
      if (!form.c_name.trim()) e.c_name = 'Informe o nome da empresa.'
      if (form.c_document && !isValidDocumentLength(form.c_document)) e.c_document = 'CNPJ deve ter 14 dígitos.'
      if (form.c_email.trim() && !EMAIL_RE.test(form.c_email.trim())) e.c_email = 'E-mail inválido.'
    }
    if (!form.full_name.trim()) e.full_name = 'Informe o nome do usuário.'
    if (!EMAIL_RE.test(form.email.trim())) e.email = 'Informe um e-mail válido.'
    if (form.password.length < 8) e.password = 'A senha deve ter pelo menos 8 caracteres.'
    setErrors(e)
    return Object.keys(e).length === 0
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    if (!validate()) return
    setSaving(true)
    const user = {
      email: form.email.trim().toLowerCase(),
      password: form.password,
      full_name: form.full_name.trim(),
      role: form.role,
    }
    try {
      await adminUsers<CreateCompanyUserResponse>(
        newCompany
          ? {
              action: 'create_company_user',
              company: {
                name: form.c_name.trim(),
                document: form.c_document.trim() || undefined,
                email: form.c_email.trim().toLowerCase() || undefined,
                phone: form.c_phone.trim() || undefined,
              },
              user,
            }
          : { action: 'create_company_user', company_id: company!.id, user },
      )
      await Promise.all([
        qc.invalidateQueries({ queryKey: adminKeys.companies }),
        qc.invalidateQueries({ queryKey: adminKeys.users }),
        qc.invalidateQueries({ queryKey: ['companies'] }),
      ])
      toast.success(newCompany ? 'Empresa e usuário criados.' : 'Usuário adicionado.')
      onCreated({
        title: newCompany ? 'Empresa criada' : 'Usuário criado',
        name: user.full_name,
        email: user.email,
        password: user.password,
        company: newCompany ? form.c_name.trim() : company!.name,
      })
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
      title={newCompany ? 'Nova empresa' : 'Adicionar usuário'}
      description={newCompany ? 'Cadastre a empresa e o primeiro usuário de acesso.' : `Novo acesso para ${company!.name}`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="create-user-form" loading={saving}>
            {newCompany ? 'Criar empresa' : 'Adicionar usuário'}
          </Button>
        </>
      }
    >
      <form id="create-user-form" onSubmit={handleSubmit} noValidate className="space-y-6">
        {newCompany && (
          <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <legend className="mb-3 text-sm font-medium text-fg">Dados da empresa</legend>
            <Input
              label="Nome da empresa"
              required
              autoFocus
              containerClassName="sm:col-span-2"
              value={form.c_name}
              onChange={(e) => set('c_name', e.target.value)}
              error={errors.c_name}
              maxLength={160}
            />
            <Input
              label="CNPJ"
              inputMode="numeric"
              value={form.c_document}
              onChange={(e) => set('c_document', formatDocument(e.target.value))}
              error={errors.c_document}
              placeholder="00.000.000/0000-00"
            />
            <Input
              label="Telefone"
              type="tel"
              value={form.c_phone}
              onChange={(e) => set('c_phone', formatPhone(e.target.value))}
              placeholder="(00) 00000-0000"
            />
            <Input
              label="E-mail da empresa"
              type="email"
              containerClassName="sm:col-span-2"
              value={form.c_email}
              onChange={(e) => set('c_email', e.target.value)}
              error={errors.c_email}
            />
          </fieldset>
        )}
        <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <legend className="mb-3 text-sm font-medium text-fg">{newCompany ? 'Primeiro usuário' : 'Dados do usuário'}</legend>
          <Input
            label="Nome completo"
            required
            autoFocus={!newCompany}
            value={form.full_name}
            onChange={(e) => set('full_name', e.target.value)}
            error={errors.full_name}
            maxLength={120}
          />
          <Input
            label="E-mail de acesso"
            required
            type="email"
            autoComplete="off"
            value={form.email}
            onChange={(e) => set('email', e.target.value)}
            error={errors.email}
          />
          <PasswordField
            label="Senha"
            required
            className="sm:col-span-2"
            value={form.password}
            onChange={(v) => set('password', v)}
            error={errors.password}
            hint="Mínimo de 8 caracteres. Use o botão para gerar uma senha forte."
          />
          <Select
            label="Perfil"
            required
            containerClassName="sm:col-span-2"
            value={form.role}
            onChange={(e) => set('role', e.target.value as CompanyRole)}
            options={ROLE_OPTIONS}
            hint={
              form.role === 'company_admin'
                ? 'Administrador da empresa: acesso completo aos dados da empresa.'
                : 'Usuário: acesso operacional aos dados da empresa.'
            }
          />
        </fieldset>
      </form>
    </Modal>
  )
}
