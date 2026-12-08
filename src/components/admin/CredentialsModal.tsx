import { useState } from 'react'
import { Check, Copy, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'

export interface Credentials {
  title: string
  name?: string | null
  email: string
  password: string
  company?: string | null
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function CopyRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center gap-3 rounded-sub bg-subtle px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted">{label}</p>
        <p className={mono ? 'break-all font-mono text-sm text-fg' : 'break-all text-sm text-fg'}>{value}</p>
      </div>
      <Button
        size="sm"
        variant="outline"
        icon={copied ? <Check size={14} /> : <Copy size={14} />}
        onClick={async () => {
          if (await copyText(value)) {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }
        }}
        aria-label={`Copiar ${label.toLowerCase()}`}
      >
        {copied ? 'Copiado' : 'Copiar'}
      </Button>
    </div>
  )
}

/** Exibe as credenciais recém-criadas para o admin copiar e repassar. */
export function CredentialsModal({ data, onClose }: { data: Credentials | null; onClose: () => void }) {
  const [copiedAll, setCopiedAll] = useState(false)
  if (!data) return null
  const all = [
    data.company ? `Empresa: ${data.company}` : null,
    data.name ? `Nome: ${data.name}` : null,
    `E-mail: ${data.email}`,
    `Senha: ${data.password}`,
    `Acesso: ${window.location.origin}/login`,
  ]
    .filter(Boolean)
    .join('\n')
  return (
    <Modal
      open
      onClose={onClose}
      title={data.title}
      description="Copie a senha agora — por segurança ela não será exibida novamente."
      size="sm"
      footer={
        <>
          <Button
            variant="outline"
            icon={copiedAll ? <Check size={15} /> : <Copy size={15} />}
            onClick={async () => {
              if (await copyText(all)) {
                setCopiedAll(true)
                setTimeout(() => setCopiedAll(false), 1500)
              }
            }}
          >
            {copiedAll ? 'Copiado' : 'Copiar tudo'}
          </Button>
          <Button onClick={onClose}>Concluir</Button>
        </>
      }
    >
      <div className="space-y-2">
        <div className="mb-3 flex items-center gap-3 text-sm text-muted">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-orange-soft text-orange">
            <KeyRound size={18} />
          </span>
          <span>
            {data.name ? <strong className="text-fg">{data.name}</strong> : 'Usuário'}
            {data.company ? ` · ${data.company}` : ''}
          </span>
        </div>
        <CopyRow label="E-mail" value={data.email} />
        <CopyRow label="Senha" value={data.password} mono />
      </div>
    </Modal>
  )
}
