import type { ReactNode } from 'react'
import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from 'react'
import { cn } from './cn'

/** Container com scroll horizontal + <table>. Use dentro de <Card>. */
export function Table({ className, ...rest }: HTMLAttributes<HTMLTableElement>) {
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table className={cn('w-full border-collapse text-sm', className)} {...rest} />
    </div>
  )
}

export function THead({ className, ...rest }: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn('border-b border-line', className)} {...rest} />
}

export function TBody({ className, ...rest }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn('[&>tr:last-child]:border-0', className)} {...rest} />
}

export function TFoot({ className, ...rest }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tfoot className={cn('border-t border-edge font-semibold', className)} {...rest} />
}

export function TR({ className, onClick, ...rest }: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      onClick={onClick}
      className={cn('border-b border-line transition-colors hover:bg-hover', onClick && 'cursor-pointer', className)}
      {...rest}
    />
  )
}

export interface THProps extends ThHTMLAttributes<HTMLTableCellElement> {
  align?: 'left' | 'right' | 'center'
}

export function TH({ className, align = 'left', ...rest }: THProps) {
  return (
    <th
      className={cn(
        'relative whitespace-nowrap px-3 py-3 text-xs font-medium text-muted',
        align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left',
        className,
      )}
      {...rest}
    />
  )
}

export interface TDProps extends TdHTMLAttributes<HTMLTableCellElement> {
  align?: 'left' | 'right' | 'center'
  /** numérico: alinha à direita + tabular-nums */
  numeric?: boolean
  /** colore valor: positive (verde), negative (vermelho) */
  tone?: 'positive' | 'negative' | 'muted'
}

export function TD({ className, align, numeric, tone, ...rest }: TDProps) {
  const a = align ?? (numeric ? 'right' : 'left')
  return (
    <td
      className={cn(
        'px-3 py-3 align-middle',
        a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left',
        numeric && 'whitespace-nowrap tabular-nums',
        tone === 'positive' && 'text-positive',
        tone === 'negative' && 'text-negative',
        tone === 'muted' && 'text-muted',
        className,
      )}
      {...rest}
    />
  )
}

/** Linha "vazia" ocupando todas as colunas. */
export function TEmpty({ colSpan, children = 'Nenhum registro encontrado.' }: { colSpan: number; children?: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-3 py-10 text-center text-sm text-muted">
        {children}
      </td>
    </tr>
  )
}
