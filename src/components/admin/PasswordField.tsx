import { useState } from 'react'
import { Eye, EyeOff, Wand2 } from 'lucide-react'
import { Input } from '@/components/ui/Input'
import { IconButton } from '@/components/ui/Button'
import { generatePassword } from './api'

export interface PasswordFieldProps {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string | null
  required?: boolean
  hint?: string
  className?: string
}

/** Campo de senha com mostrar/ocultar e botão "gerar senha". */
export function PasswordField({ label, value, onChange, error, required, hint, className }: PasswordFieldProps) {
  const [show, setShow] = useState(false)
  return (
    <div className={className}>
      <div className="flex items-end gap-2">
        <Input
          label={label}
          required={required}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          error={error}
          hint={hint}
          autoComplete="new-password"
          containerClassName="flex-1"
          className="font-mono"
        />
        <div className={error || hint ? 'mb-[22px] flex gap-2' : 'flex gap-2'}>
          <IconButton
            label={show ? 'Ocultar senha' : 'Mostrar senha'}
            icon={show ? <EyeOff size={16} /> : <Eye size={16} />}
            onClick={() => setShow((s) => !s)}
            className="h-11 w-11"
          />
          <IconButton
            label="Gerar senha"
            icon={<Wand2 size={16} />}
            onClick={() => {
              onChange(generatePassword())
              setShow(true)
            }}
            className="h-11 w-11"
          />
        </div>
      </div>
    </div>
  )
}
