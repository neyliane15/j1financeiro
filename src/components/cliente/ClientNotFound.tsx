import { Link } from 'react-router-dom'
import { UserX } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { PageHeader } from '@/components/ui/PageHeader'

export function ClientNotFound({ title }: { title: string }) {
  return (
    <div>
      <PageHeader title={title} />
      <Card>
        <EmptyState
          icon={<UserX size={22} />}
          title="Cliente não encontrado"
          description="O cliente não existe ou você não tem acesso a ele."
          action={
            <Link
              to="/cliente"
              className="inline-flex h-10 items-center rounded-full bg-white px-5 text-sm font-medium text-ink hover:bg-white/90"
            >
              Ver clientes
            </Link>
          }
        />
      </Card>
    </div>
  )
}
