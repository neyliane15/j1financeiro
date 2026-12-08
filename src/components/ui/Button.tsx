import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { cn } from './cn'
import { Spinner } from './Spinner'

/**
 * primary = laranja; light = pílula branca/texto preto; outline = borda #2A2A2C;
 * ghost = transparente; danger = vermelho. ('dark' = alias de outline.)
 */
export type ButtonVariant = 'primary' | 'light' | 'outline' | 'ghost' | 'danger' | 'dark'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  /** ícone à esquerda (ex.: <Plus size={16}/>) */
  icon?: ReactNode
  fullWidth?: boolean
}

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-orange text-white hover:bg-orange-dark',
  light: 'bg-white text-ink hover:bg-white/90',
  outline: 'border border-edge bg-transparent text-fg hover:bg-hover',
  dark: 'border border-edge bg-subtle text-fg hover:bg-hover',
  ghost: 'bg-transparent text-fg hover:bg-white/5',
  danger: 'bg-negative text-white hover:brightness-95',
}

const sizes: Record<ButtonSize, string> = {
  sm: 'h-9 px-4 text-sm gap-1.5',
  md: 'h-10 px-5 text-sm gap-2',
  lg: 'h-12 px-6 text-base gap-2',
  icon: 'h-10 w-10',
  'icon-sm': 'h-8 w-8',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, fullWidth, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full font-medium transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/60 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
        'disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        sizes[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner size="sm" /> : icon}
      {children}
    </button>
  )
})

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** obrigatório para acessibilidade */
  label: string
  icon: ReactNode
  size?: 'sm' | 'md'
  variant?: 'outline' | 'light' | 'primary' | 'ghost'
}

/** Botão redondo 40px com borda (↗, refresh, filtro...). */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, size = 'md', variant = 'outline', className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40',
        size === 'md' ? 'h-10 w-10' : 'h-8 w-8',
        variants[variant],
        className,
      )}
      {...rest}
    >
      {icon}
    </button>
  )
})
