import { useEffect, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { EMAIL_RE, formatDocument, formatPhone, isValidDocumentLength } from '@/components/cliente/utils'
import { getErrorMessage, supabase } from '@/lib/supabase'
import type { Company } from '@/lib/types'
import { adminKeys } from './api'

/** Edita os dados cadastrais da empresa (admin tem acesso direto via RLS). */
export function CompanyEditModal({ company, onClose }: { company: Company | null; onClose: () => void }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [form, setForm] = useState({ name: '', document: '', email: '', phone: '' })
  const [errors, setErrors] = useState<Partial<Record<keyof typeof form, string>>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!company) return
    setForm({
      name: company.name,
      document: company.document ?? '',
      email: company.email ?? '',
      phone: company.phone ?? '',
    })
    setErrors({})
  }, [company])

  if (!company) return null

  const set = (k: keyof typeof form, v: string) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    if (!company) return
    const e: typeof errors = {}
    if (!form.name.trim()) e.name = 'Informe o nome da empresa.'
    if (!isValidDocumentLength(form.document)) e.document = 'CNPJ deve ter 14 dígitos.'
    if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) e.email = 'E-mail inválido.'
    setErrors(e)
    if (Object.keys(e).length) return
    setSaving(true)
    try {
      const { error } = await supabase
        .from('companies')
        .update({
          name: form.name.trim(),
          document: form.document.trim() || null,
          email: form.email.trim().toLowerCase() || null,
          phone: form.phone.trim() || null,
        })
        .eq('id', company.id)
      if (error) throw error
      await Promise.all([
        qc.invalidateQueries({ queryKey: adminKeys.companies }),
        qc.invalidateQueries({ queryKey: adminKeys.users }),
      ])
      toast.success('Empresa atualizada.')
      onClose()
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={saving ? () => {} : onClose}
      title="Editar empresa"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="company-edit-form" loading={saving}>
            Salvar
          </Button>
        </>
      }
    >
      <form id="company-edit-form" onSubmit={handleSubmit} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Nome da empresa"
          required
          containerClassName="sm:col-span-2"
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          error={errors.name}
        />
        <Input
          label="CNPJ"
          inputMode="numeric"
          value={form.document}
          onChange={(e) => set('document', formatDocument(e.target.value))}
          error={errors.document}
        />
        <Input label="Telefone" type="tel" value={form.phone} onChange={(e) => set('phone', formatPhone(e.target.value))} />
        <Input
          label="E-mail"
          type="email"
          containerClassName="sm:col-span-2"
          value={form.email}
          onChange={(e) => set('email', e.target.value)}
          error={errors.email}
        />
      </form>
    </Modal>
  )
}
