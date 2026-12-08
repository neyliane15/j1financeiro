import { useEffect, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { Switch } from '@/components/ui/Switch'
import { useToast } from '@/components/ui/Toast'
import { useAuth } from '@/contexts/AuthContext'
import { getErrorMessage } from '@/lib/supabase'
import type { AdminUserListItem, UserRole } from '@/lib/types'
import { adminKeys, adminUsers } from './api'
import type { Credentials } from './CredentialsModal'
import { PasswordField } from './PasswordField'
import { ROLE_OPTIONS } from './CreateUserModal'

export interface EditUserModalProps {
  user: AdminUserListItem | null
  companyName?: string | null
  onClose: () => void
  onPasswordReset: (cred: Credentials) => void
}

export function EditUserModal({ user, companyName, onClose, onPasswordReset }: EditUserModalProps) {
  const toast = useToast()
  const qc = useQueryClient()
  const { session } = useAuth()
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<UserRole>('company_user')
  const [active, setActive] = useState(true)
  const [resetPw, setResetPw] = useState(false)
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<{ fullName?: string; password?: string }>({})
  const [saving, setSaving] = useState(false)
  const isSelf = !!user && user.id === session?.user.id

  useEffect(() => {
    if (!user) return
    setFullName(user.full_name ?? '')
    setRole(user.role)
    setActive(user.active)
    setResetPw(false)
    setPassword('')
    setErrors({})
  }, [user])

  if (!user) return null

  const roleOptions =
    user.role === 'admin' ? [{ value: 'admin', label: 'Administrador do sistema' }, ...ROLE_OPTIONS] : ROLE_OPTIONS

  async function handleSubmit(ev: FormEvent) {
    ev.preventDefault()
    if (!user) return
    const e: typeof errors = {}
    if (!fullName.trim()) e.fullName = 'Informe o nome.'
    if (resetPw && password.length < 8) e.password = 'A senha deve ter pelo menos 8 caracteres.'
    setErrors(e)
    if (Object.keys(e).length) return
    setSaving(true)
    try {
      await adminUsers({
        action: 'update_user',
        user_id: user.id,
        full_name: fullName.trim(),
        role,
        active,
        ...(resetPw ? { password } : {}),
      })
      await qc.invalidateQueries({ queryKey: adminKeys.users })
      toast.success('Usuário atualizado.')
      if (resetPw) {
        onPasswordReset({
          title: 'Senha redefinida',
          name: fullName.trim(),
          email: user.email ?? '',
          password,
          company: companyName,
        })
      }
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
      title="Editar usuário"
      description={[user.email, companyName].filter(Boolean).join(' · ')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="edit-user-form" loading={saving}>
            Salvar
          </Button>
        </>
      }
    >
      <form id="edit-user-form" onSubmit={handleSubmit} noValidate className="space-y-4">
        <Input
          label="Nome completo"
          required
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          error={errors.fullName}
        />
        <Select
          label="Perfil"
          value={role}
          onChange={(e) => setRole(e.target.value as UserRole)}
          options={roleOptions}
          disabled={isSelf}
          hint={isSelf ? 'Você não pode alterar o próprio perfil.' : undefined}
        />
        <Switch
          checked={active}
          onChange={setActive}
          disabled={isSelf}
          label="Usuário ativo"
          description={active ? 'Pode acessar o sistema.' : 'Login bloqueado até ser reativado.'}
        />
        <div className="rounded-sub bg-subtle p-4">
          <Switch
            checked={resetPw}
            onChange={(v) => {
              setResetPw(v)
              setErrors((x) => ({ ...x, password: undefined }))
            }}
            label="Redefinir senha"
            description="Define uma nova senha para o usuário."
          />
          {resetPw && (
            <PasswordField
              className="mt-4"
              label="Nova senha"
              required
              value={password}
              onChange={(v) => {
                setPassword(v)
                setErrors((x) => ({ ...x, password: undefined }))
              }}
              error={errors.password}
              hint="Mínimo de 8 caracteres."
            />
          )}
        </div>
      </form>
    </Modal>
  )
}
