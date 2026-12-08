import type { ReactNode } from 'react'
import { Hammer } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { PageHeader } from '@/components/ui/PageHeader'
import { EmptyState } from '@/components/ui/EmptyState'

/** Página provisória — será substituída pelos agentes de frontend. */
export function Placeholder({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div>
      <PageHeader title={title} subtitle={subtitle} actions={actions} />
      <Card>
        <EmptyState icon={<Hammer size={22} />} title="Em construção" description="Esta página será disponibilizada em breve." />
      </Card>
    </div>
  )
}
