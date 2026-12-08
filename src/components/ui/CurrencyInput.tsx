import { useEffect, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { cn } from './cn'
import { Field, controlClass } from './Field'
import { formatNumber } from '@/lib/format'

export interface CurrencyInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'defaultValue'> {
  /** valor numérico em reais (null = vazio) */
  value: number | null | undefined
  onValueChange: (value: number | null) => void
  label?: ReactNode
  error?: string | null
  hint?: ReactNode
  /** casas decimais (default 2) */
  decimals?: number
  /** mostra prefixo "R$" (default true) */
  showPrefix?: boolean
  containerClassName?: string
}

/**
 * Campo de moeda estilo "caixa registradora": os dígitos digitados preenchem
 * da direita (centavos) para a esquerda. Ex.: digitar 123456 => 1.234,56.
 */
export function CurrencyInput({
  value,
  onValueChange,
  label,
  error,
  hint,
  decimals = 2,
  showPrefix = true,
  className,
  containerClassName,
  id,
  required,
  placeholder = '0,00',
  ...rest
}: CurrencyInputProps) {
  const autoId = useId()
  const inputId = id ?? autoId
  const toText = (v: number | null | undefined) =>
    v === null || v === undefined || Number.isNaN(v) ? '' : formatNumber(v, decimals)
  const [text, setText] = useState(toText(value))

  useEffect(() => {
    setText(toText(value))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, decimals])

  function handleChange(raw: string) {
    const negative = raw.trim().startsWith('-')
    const digits = raw.replace(/\D/g, '').replace(/^0+/, '')
    if (!digits) {
      setText('')
      onValueChange(null)
      return
    }
    const n = (Number(digits) / 10 ** decimals) * (negative ? -1 : 1)
    setText(formatNumber(n, decimals))
    onValueChange(n)
  }

  return (
    <Field label={label} error={error} hint={hint} htmlFor={inputId} required={required} className={containerClassName}>
      <div className="relative">
        {showPrefix && (
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted">
            R$
          </span>
        )}
        <input
          id={inputId}
          inputMode="decimal"
          autoComplete="off"
          required={required}
          aria-invalid={!!error}
          placeholder={placeholder}
          value={text}
          onChange={(e) => handleChange(e.target.value)}
          className={cn(controlClass(error), 'h-11 text-right tabular-nums', showPrefix && 'pl-11', className)}
          {...rest}
        />
      </div>
    </Field>
  )
}
