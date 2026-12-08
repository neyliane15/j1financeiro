import { cn } from '@/components/ui/cn'

/** Marca "J1 Financeiro" (ícone + nome) em pílula escura. */
export function Logo({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex h-11 items-center gap-2.5 rounded-full border border-edge bg-card pl-2 pr-4 text-fg',
        compact && 'pr-2',
        className,
      )}
    >
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-orange text-[11px] font-bold text-white">
        J1
      </span>
      {!compact && <span className="text-[15px] font-semibold tracking-tight">J1 Financeiro</span>}
    </span>
  )
}
