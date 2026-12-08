import { forwardRef, useId, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { cn } from './cn'
import { Field, controlClass } from './Field'

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode
  error?: string | null
  hint?: ReactNode
  containerClassName?: string
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, hint, className, containerClassName, id, required, rows = 3, ...rest },
  ref,
) {
  const autoId = useId()
  const tid = id ?? autoId
  return (
    <Field label={label} error={error} hint={hint} htmlFor={tid} required={required} className={containerClassName}>
      <textarea
        ref={ref}
        id={tid}
        rows={rows}
        required={required}
        aria-invalid={!!error}
        className={cn(controlClass(error), 'resize-y py-3', className)}
        {...rest}
      />
    </Field>
  )
})
