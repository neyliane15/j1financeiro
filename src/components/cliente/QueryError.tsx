import { AlertTriangle, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { getErrorMessage } from '@/lib/supabase'

/** Estado de erro padrão para consultas. */
export function QueryError({ error, onRetry, title = 'Não foi possível carregar os dados' }: { error: unknown; onRetry?: () => void; title?: string }) {
  return (
    <EmptyState
      icon={<AlertTriangle size={22} className="text-negative" />}
      title={title}
      description={getErrorMessage(error)}
      action={
        onRetry && (
          <Button variant="outline" size="sm" icon={<RotateCw size={15} />} onClick={onRetry}>
            Tentar novamente
          </Button>
        )
      }
    />
  )
}
