import { PartiesPage } from '@/components/cadastros/PartiesPage'

export default function Fornecedores() {
  return (
    <PartiesPage
      type="fornecedor"
      title="Fornecedores"
      subtitle="Lojas e empresas fornecedoras, com dados bancários e total pago no ano"
      plural="fornecedores"
      newLabel="Novo fornecedor"
    />
  )
}
