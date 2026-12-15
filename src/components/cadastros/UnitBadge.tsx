import { Badge } from '@/components/ui/Badge'
import type { BusinessUnit } from '@/lib/types'

/** Pílula com o nome da unidade de negócio e a cor cadastrada. */
export function UnitBadge({ unit, className }: { unit: Pick<BusinessUnit, 'name' | 'color'>; className?: string }) {
  return (
    <Badge variant="neutral" className={className ?? 'text-fg/80'}>
      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: unit.color || '#009D71' }} aria-hidden="true" />
      {unit.name}
    </Badge>
  )
}
