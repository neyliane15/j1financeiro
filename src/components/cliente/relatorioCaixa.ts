import { formatNumber } from '@/lib/format'
import type { PlanilhaExportEntry, PlanilhaExportHeader } from './planilha'

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** "2026-10-08" → "8-out-26" (como na planilha RESUMO DE CAIXA DE OBRA). */
export function dataCurta(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  if (!m) return ''
  return `${Number(m[3])}-${MESES[Number(m[2]) - 1]}-${m[1].slice(2)}`
}

/** "2026-10-12" → "12/10/26". */
export function dataInicio(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '')
  return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : ''
}

export interface RelatorioCaixaInput {
  header: Pick<PlanilhaExportHeader, 'cliente' | 'obra' | 'caixa'> & { inicioISO: string | null; dataISO: string }
  entries: PlanilhaExportEntry[]
  /** logo (data URL PNG) no canto superior esquerdo */
  logo?: string
}

export function totaisRelatorio(entries: PlanilhaExportEntry[]) {
  const credito = entries.reduce((s, e) => s + e.entrada, 0)
  const debito = entries.reduce((s, e) => s + e.saida, 0)
  const r = (v: number) => Math.round(v * 100) / 100
  return { credito: r(credito), debito: r(debito), saldo: r(credito - debito) }
}

const up = (s: string | null | undefined) => (s ?? '').toLocaleUpperCase('pt-BR')
const money = (v: number) => (v ? formatNumber(v, 2) : '')
const RED: [number, number, number] = [220, 30, 30]

/**
 * Relatório "RESUMO DE CAIXA DE OBRA" para enviar ao cliente (A4 deitado),
 * no layout da planilha da J1: entradas (créditos) em negrito e saldo negativo em vermelho.
 */
export async function buildRelatorioCaixa({ header, entries, logo }: RelatorioCaixaInput) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const L = 10

  if (logo) doc.addImage(logo, 'PNG', L, 8, 27, 18)
  doc.setTextColor(0)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(14)
  doc.text('RESUMO DE CAIXA DE OBRA', W / 2, 13, { align: 'center' })
  if (header.caixa) {
    doc.setFontSize(10)
    doc.setTextColor(...RED)
    doc.text(`CAIXA Nº ${header.caixa}`, W - L, 13, { align: 'right' })
    doc.setTextColor(0)
  }
  doc.setFontSize(9)
  const x = logo ? L + 31 : L
  doc.text(`CLIENTE: ${up(header.cliente)}`, x, 19)
  doc.text(`OBRA: ${up(header.obra) || '—'}`, x, 24)
  if (header.inicioISO) doc.text(`INICIO: ${dataInicio(header.inicioISO)}`, x, 29)
  doc.text('Data', W - L - 22, 24, { align: 'right' })
  doc.text(dataCurta(header.dataISO), W - L, 24, { align: 'right' })

  const t = totaisRelatorio(entries)
  const body = entries.map((e) => [
    dataCurta(e.entry_date),
    up(e.supplier),
    up(e.category),
    up(e.subcategory),
    up(e.description),
    up(e.payment_method),
    money(e.entrada),
    money(e.saida),
    // saldo negativo: valor em vermelho (como na planilha)
    formatNumber(Math.abs(e.caixa), 2),
  ])

  autoTable(doc, {
    startY: 32,
    head: [['DATA', 'FAVORECIDO', 'CATEGORIA', 'SUB-CATEGORIA', 'DESCRIÇÃO', 'PGTº', 'CRÉDITO', 'DÉBITO', 'SALDO']],
    body: body.length ? body : [[{ content: 'Nenhum lançamento no caixa.', colSpan: 9, styles: { halign: 'center' } }]],
    foot: [['', '', '', '', 'TOTAL', '', formatNumber(t.credito, 2), formatNumber(t.debito, 2), formatNumber(Math.abs(t.saldo), 2)]],
    showFoot: 'lastPage',
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: { top: 1.3, bottom: 1.3, left: 1.6, right: 1.6 },
      lineColor: [0, 0, 0],
      lineWidth: 0.15,
      textColor: 0,
      overflow: 'ellipsize',
    },
    headStyles: { fillColor: [255, 255, 255], textColor: 0, fontStyle: 'bold', halign: 'center' },
    footStyles: { fillColor: [255, 255, 255], textColor: 0, fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 18 },
      1: { cellWidth: 45 },
      2: { cellWidth: 27, halign: 'center' },
      3: { cellWidth: 27, halign: 'center' },
      4: { cellWidth: 60 },
      5: { cellWidth: 16, halign: 'center' },
      6: { cellWidth: 22, halign: 'right' },
      7: { cellWidth: 22, halign: 'right' },
      8: { halign: 'right' },
    },
    didParseCell: (d) => {
      if (d.section === 'foot') {
        if (d.column.index >= 6) d.cell.styles.halign = 'right'
        if (d.column.index === 8 && t.saldo < 0) d.cell.styles.textColor = RED
        return
      }
      if (d.section !== 'body') return
      const e = entries[d.row.index]
      if (!e) return
      if (e.entrada > 0) d.cell.styles.fontStyle = 'bold'
      if (d.column.index === 8 && e.caixa < 0) d.cell.styles.textColor = RED
    },
    didDrawPage: () => {
      const H = doc.internal.pageSize.getHeight()
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7)
      doc.setTextColor(120)
      doc.text(`Página ${doc.getNumberOfPages()}`, W - L, H - 6, { align: 'right' })
      doc.setTextColor(0)
    },
    margin: { left: L, right: L, top: 12, bottom: 12 },
  })
  return doc
}
