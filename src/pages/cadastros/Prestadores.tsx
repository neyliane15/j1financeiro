import { PartiesPage } from '@/components/cadastros/PartiesPage'

export default function Prestadores() {
  return (
    <PartiesPage
      type="prestador"
      title="Prestadores de Serviço"
      subtitle="Serviços terceirizados (elétrica, hidráulica, gesso...), com especialidade, PIX e total pago no ano"
      plural="prestadores"
      newLabel="Novo prestador"
    />
  )
}
