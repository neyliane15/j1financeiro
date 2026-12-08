import { cn } from '@/components/ui/cn'

/**
 * Símbolo da marca "Prumo": um prumo de pedreiro (fio + peso) — referência à
 * obra e ao equilíbrio/precisão das contas.
 */
export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="32" height="32" rx="10" fill="#EE4B1F" />
      <circle cx="16" cy="5.6" r="1.6" stroke="#FFFFFF" strokeWidth="1.4" />
      <path d="M16 7.2v4.3" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M10.5 11.5h11v4.2L16 27l-5.5-11.3z" fill="#FFFFFF" />
      <path d="M10.5 15.2h11" stroke="#FFC72C" strokeWidth="1.6" />
    </svg>
  )
}

/** Marca "Prumo" (símbolo + nome) em pílula escura. */
export function Logo({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex h-11 items-center gap-2.5 rounded-full border border-edge bg-card pl-2 pr-4 text-fg',
        compact && 'pr-2',
        className,
      )}
    >
      <LogoMark size={28} />
      {!compact && (
        <span className="text-[16px] font-semibold tracking-tight">
          Prumo<span className="text-orange">.</span>
        </span>
      )}
    </span>
  )
}
