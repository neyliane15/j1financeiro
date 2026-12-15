import { Landmark } from 'lucide-react'
import { isBankDebit } from '@/lib/payment'

/** Coluna "Pgto": forma de pagamento e, quando houver, o banco debitado/creditado. */
export function PaymentCell({ method, bank }: { method: string | null | undefined; bank?: string | null }) {
  if (!method && !bank) return <span className="text-muted">—</span>
  return (
    <span className="block">
      {method || <span className="text-muted">—</span>}
      {bank && (
        <span
          className={`mt-0.5 flex items-center gap-1 text-xs ${isBankDebit(method) ? 'text-brand' : 'text-muted'}`}
          title="Conta bancária"
        >
          <Landmark size={11} aria-hidden="true" />
          {bank}
        </span>
      )}
    </span>
  )
}

/** Texto para exportação: "Débito em conta (Conta PJ · Itaú)". */
export function paymentText(method: string | null | undefined, bank?: string | null): string {
  if (method && bank) return `${method} (${bank})`
  return method || bank || ''
}
