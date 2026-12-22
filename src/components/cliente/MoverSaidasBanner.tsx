import { useMemo, useState } from 'react'
import { ShoppingCart } from 'lucide-react'
import { Button, ConfirmDialog, useToast } from '@/components/ui'
import { formatBRL } from '@/lib/format'
import { getErrorMessage, supabase } from '@/lib/supabase'
import { useClientCash, useInvalidateCliente } from './queries'

/**
 * Saídas lançadas direto no caixa (antes da mudança, ou planilha importada antes dela):
 * um clique move todas para o Orçamento como itens COMPRADOS (o caixa continua igual).
 */
export function MoverSaidasBanner({ clientId, readOnly }: { clientId: string; readOnly?: boolean }) {
  const toast = useToast()
  const invalidate = useInvalidateCliente()
  const cash = useClientCash(clientId)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const manual = useMemo(
    () => (cash.data ?? []).filter((r) => r.type === 'saida' && !r.budget_item_id && !r.receivable_id),
    [cash.data],
  )
  if (readOnly || manual.length === 0) return null
  const total = manual.reduce((s, r) => s + Number(r.amount), 0)

  async function mover() {
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('mover_saidas_caixa_para_orcamento', { p_client_id: clientId })
      if (error) {
        if (/receivable_id/i.test(error.message))
          throw new Error('Rode antes no Supabase o SQL atualizar_caixa_obra_parcelas.sql e tente de novo.')
        if (/mover_saidas_caixa_para_orcamento|function|schema cache/i.test(error.message))
          throw new Error('Rode no Supabase o SQL atualizar_saidas_para_orcamento.sql e tente de novo.')
        throw error
      }
      await invalidate()
      toast.success(`${data ?? manual.length} saída(s) movida(s) para o Orçamento (comprado).`)
      setConfirm(false)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div
        role="region"
        aria-label="Saídas fora do Orçamento"
        className="mb-5 flex flex-col gap-3 rounded-card border border-yellow/40 bg-yellow-soft px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <p className="text-sm text-fg">
          <strong>{manual.length}</strong> saída(s) lançada(s) direto no caixa ({formatBRL(total)}) não estão no{' '}
          <strong>Orçamento</strong>. Mova para o Orçamento como itens <strong>comprados</strong> — o saldo do caixa não muda.
        </p>
        <Button icon={<ShoppingCart size={16} />} onClick={() => setConfirm(true)} className="shrink-0">
          Mover para o Orçamento
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={mover}
        loading={busy}
        tone="primary"
        title="Mover saídas para o Orçamento"
        confirmLabel={`Mover ${manual.length} saída(s)`}
        message={
          <p>
            As {manual.length} saídas lançadas direto no caixa ({formatBRL(total)}) viram itens <strong>comprados</strong> no
            Orçamento, com a mesma data, fornecedor, categoria, subcategoria, descrição e valor. O saldo do caixa continua o
            mesmo; depois disso, elas só mudam pelo Orçamento.
          </p>
        }
      />
    </>
  )
}
