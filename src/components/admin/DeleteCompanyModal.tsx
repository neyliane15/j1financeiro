import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import type { Company } from '@/lib/types'

export interface DeleteCompanyModalProps {
  company: Company | null
  userCount: number
  loading?: boolean
  onClose: () => void
  onConfirm: () => void
}

/** Exclusão de empresa exige digitar o nome exato da empresa. */
export function DeleteCompanyModal({ company, userCount, loading, onClose, onConfirm }: DeleteCompanyModalProps) {
  const [typed, setTyped] = useState('')
  useEffect(() => setTyped(''), [company])
  if (!company) return null
  const matches = typed.trim() === company.name.trim()
  return (
    <Modal
      open
      onClose={loading ? () => {} : onClose}
      title="Excluir empresa"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            Cancelar
          </Button>
          <Button variant="danger" disabled={!matches} loading={loading} onClick={onConfirm}>
            Excluir definitivamente
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (matches && !loading) onConfirm()
        }}
        className="space-y-4 text-sm"
      >
        <div className="flex gap-3 rounded-sub border border-negative/30 bg-negative-soft p-3 text-negative">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p>
            Isto remove a empresa <strong>{company.name}</strong>, seus <strong>{userCount} usuário(s)</strong> e
            todos os dados financeiros (contas, clientes, caixas e orçamentos). Não é possível desfazer.
          </p>
        </div>
        <Input
          label={
            <>
              Digite <strong className="text-fg">{company.name}</strong> para confirmar
            </>
          }
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoFocus
          autoComplete="off"
          aria-label={`Digite ${company.name} para confirmar`}
        />
      </form>
    </Modal>
  )
}
