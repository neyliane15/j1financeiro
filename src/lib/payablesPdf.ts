import { addDaysISO } from '@/components/empresa/due'
import { formatBRL, formatDate, parseISODate } from './format'

/** Semana (segunda a domingo) que contém a data ISO. */
export function weekOf(iso: string): { start: string; end: string } {
  const d = parseISODate(iso) ?? new Date()
  const dow = (d.getDay() + 6) % 7 // segunda = 0
  const start = addDaysISO(iso, -dow)
  return { start, end: addDaysISO(start, 6) }
}

const WEEKDAY = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
export function weekdayLabel(iso: string): string {
  const d = parseISODate(iso)
  return d ? WEEKDAY[d.getDay()] : ''
}

export interface PayablePdfRow {
  due_date: string
  description: string
  party: string
  category: string
  payment: string
  amount: number
  status: 'pago' | 'pendente' | 'vencido'
  paid_date: string | null
  paid_amount: number | null
}

export interface PayablesPdfInput {
  company: string
  periodLabel: string
  filterLabel: string
  /** subtotal por dia (útil no relatório semanal) */
  groupByDay: boolean
  rows: PayablePdfRow[]
  generatedAt?: Date
}

const STATUS_PDF: Record<PayablePdfRow['status'], string> = { pago: 'Pago', pendente: 'A pagar', vencido: 'Vencido' }

export function summarize(rows: PayablePdfRow[]) {
  let total = 0
  let pago = 0
  let aberto = 0
  let vencido = 0
  for (const r of rows) {
    total += r.amount
    if (r.status === 'pago') pago += r.paid_amount ?? r.amount
    else {
      aberto += r.amount
      if (r.status === 'vencido') vencido += r.amount
    }
  }
  const round = (v: number) => Math.round(v * 100) / 100
  return { total: round(total), pago: round(pago), aberto: round(aberto), vencido: round(vencido), count: rows.length }
}

/** Monta o PDF das contas a pagar (A4 deitado). Carregado sob demanda. */
export async function buildPayablesPdf(input: PayablesPdfInput) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const brand: [number, number, number] = [0, 157, 113]

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(16)
  doc.setTextColor(20)
  doc.text('Contas a Pagar', 14, 16)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(10)
  doc.setTextColor(90)
  doc.text(input.company, 14, 22)
  doc.text(input.periodLabel, W - 14, 16, { align: 'right' })
  if (input.filterLabel) doc.text(input.filterLabel, W - 14, 22, { align: 'right' })

  const s = summarize(input.rows)
  const boxes: [string, string][] = [
    ['Total', formatBRL(s.total)],
    ['Pago', formatBRL(s.pago)],
    ['A pagar', formatBRL(s.aberto)],
    ['Vencido', formatBRL(s.vencido)],
  ]
  const bw = (W - 28 - 9) / 4
  boxes.forEach(([label, value], i) => {
    const x = 14 + i * (bw + 3)
    doc.setDrawColor(220)
    doc.setFillColor(246, 247, 248)
    doc.roundedRect(x, 27, bw, 15, 2, 2, 'FD')
    doc.setFontSize(8)
    doc.setTextColor(110)
    doc.text(label.toUpperCase(), x + 4, 32)
    doc.setFontSize(12)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(i === 3 && s.vencido > 0 ? 200 : 20, i === 3 && s.vencido > 0 ? 50 : 20, i === 3 && s.vencido > 0 ? 40 : 20)
    doc.text(value, x + 4, 39)
    doc.setFont('helvetica', 'normal')
  })

  type Cell = string | { content: string; colSpan?: number; styles?: Record<string, unknown> }
  const body: Cell[][] = []
  const rowOf = (r: PayablePdfRow): Cell[] => [
    formatDate(r.due_date),
    r.description,
    r.party || '—',
    r.category || '—',
    r.payment || '—',
    STATUS_PDF[r.status] + (r.status === 'pago' && r.paid_date ? ` em ${formatDate(r.paid_date)}` : ''),
    formatBRL(r.amount),
  ]
  if (input.groupByDay) {
    const days = new Map<string, PayablePdfRow[]>()
    for (const r of input.rows) days.set(r.due_date, [...(days.get(r.due_date) ?? []), r])
    for (const [day, rows] of days) {
      body.push([
        {
          content: `${formatDate(day)} · ${weekdayLabel(day)}`,
          colSpan: 6,
          styles: { fontStyle: 'bold', fillColor: [232, 245, 240], textColor: [0, 110, 80] },
        },
        { content: formatBRL(summarize(rows).total), styles: { fontStyle: 'bold', fillColor: [232, 245, 240], halign: 'right' } },
      ])
      for (const r of rows) body.push(rowOf(r))
    }
  } else {
    for (const r of input.rows) body.push(rowOf(r))
  }

  autoTable(doc, {
    startY: 47,
    head: [['Vencimento', 'Descrição', 'Fornecedor', 'Categoria', 'Pagamento', 'Situação', 'Valor']],
    body: body.length ? body : [[{ content: 'Nenhuma conta a pagar no período.', colSpan: 7, styles: { halign: 'center', textColor: 120 } }]],
    foot: [[{ content: `${s.count} conta${s.count === 1 ? '' : 's'}`, colSpan: 6 }, formatBRL(s.total)]],
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2, lineColor: [225, 225, 225], lineWidth: 0.2, textColor: 30 },
    headStyles: { fillColor: brand, textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [240, 240, 240], textColor: 20, fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 62 },
      2: { cellWidth: 45 },
      3: { cellWidth: 45 },
      4: { cellWidth: 40 },
      5: { cellWidth: 28 },
      6: { halign: 'right' },
    },
    didParseCell: (d) => {
      if (d.section !== 'body' && d.column.index === 6) d.cell.styles.halign = 'right'
      if (d.section === 'body' && d.column.index === 5) {
        const t = String(d.cell.raw ?? '')
        if (t.startsWith('Vencido')) d.cell.styles.textColor = [200, 50, 40]
        else if (t.startsWith('Pago')) d.cell.styles.textColor = [0, 130, 90]
      }
    },
    didDrawPage: () => {
      const H = doc.internal.pageSize.getHeight()
      doc.setFontSize(8)
      doc.setTextColor(140)
      const when = (input.generatedAt ?? new Date()).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
      doc.text(`Prumo · gerado em ${when}`, 14, H - 8)
      doc.text(`Página ${doc.getNumberOfPages()}`, W - 14, H - 8, { align: 'right' })
    },
    margin: { left: 14, right: 14, bottom: 14 },
  })
  return doc
}
