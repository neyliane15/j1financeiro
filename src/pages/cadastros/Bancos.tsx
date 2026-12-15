import { PageHeader } from '@/components/ui'
import { BanksSection } from '@/components/cadastros/BankAccounts'

/** Cadastros → Bancos: contas bancárias da empresa (base da conciliação bancária). */
export default function Bancos() {
  return (
    <div>
      <PageHeader
        title="Bancos"
        subtitle="Contas bancárias da empresa: dados da conta, chave PIX, unidade e saldo inicial para a conciliação"
      />
      <BanksSection />
    </div>
  )
}
