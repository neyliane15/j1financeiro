import { PartiesPage } from '@/components/cadastros/PartiesPage'

export default function Colaboradores() {
  return (
    <PartiesPage
      type="colaborador"
      title="Colaboradores"
      subtitle="Equipe própria (mão de obra), com função, PIX e total pago no ano"
      plural="colaboradores"
      newLabel="Novo colaborador"
    />
  )
}
