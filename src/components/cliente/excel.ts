import {
  EXPORT_COLUMNS,
  findHeaderRow,
  exportTitleRows,
  parseCsvText,
  type PlanilhaExportEntry,
  type PlanilhaExportHeader,
} from './planilha'
import { buildCsv, csvField } from './csv'
import { formatDate } from '@/lib/format'

/** Baixa um Blob com o nome informado. */
export function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const entryRow = (e: PlanilhaExportEntry) => [
  formatDate(e.entry_date),
  e.supplier ?? '',
  e.category,
  e.subcategory ?? '',
  e.description ?? '',
  e.payment_method ?? '',
  e.entrada || null,
  e.saida || null,
  e.caixa,
  e.notes ?? '',
]

/** CSV no layout da planilha (título, cabeçalho e lançamentos; separador ';'). */
export function buildPlanilhaCsv(h: PlanilhaExportHeader, entries: PlanilhaExportEntry[]): string {
  const title = exportTitleRows(h)
    .map((r) => r.map((c) => csvField(c)).join(';'))
    .join('\r\n')
  const totals = entries.reduce((a, e) => ({ c: a.c + e.entrada, d: a.d + e.saida }), { c: 0, d: 0 })
  const body = buildCsv(EXPORT_COLUMNS, [
    ...entries.map(entryRow),
    ['', '', '', '', 'TOTAL', '', totals.c, totals.d, entries.length ? entries[entries.length - 1].caixa : 0, ''],
  ])
  // buildCsv já começa com BOM: coloca o título depois do BOM
  return '﻿' + title + '\r\n' + body.slice(1)
}

/** Gera o .xlsx no layout da planilha "RESUMO DE CAIXA DE OBRA". */
export async function buildPlanilhaXlsx(h: PlanilhaExportHeader, entries: PlanilhaExportEntry[]): Promise<Blob> {
  const { default: writeXlsxFile } = await import('write-excel-file/universal-single-thread')
  type XRow = import('write-excel-file/universal-single-thread').Row
  const money = '#,##0.00;[Red]-#,##0.00'
  const bold = { fontWeight: 'bold' as const }
  const headerCell = (v: string) => ({
    value: v,
    ...bold,
    backgroundColor: '#009D71',
    textColor: '#FFFFFF',
    align: 'center' as const,
    borderColor: '#2A2A2C',
    borderStyle: 'thin' as const,
  })
  const totals = entries.reduce((a, e) => ({ c: a.c + e.entrada, d: a.d + e.saida }), { c: 0, d: 0 })
  const lbl = (v: string) => ({ value: v, ...bold })
  const data: XRow[] = [
    [{ value: 'RESUMO DE CAIXA DE OBRA', ...bold, fontSize: 14, columnSpan: 10, align: 'center' as const }],
    [lbl('CLIENTE:'), h.cliente, null, lbl('OBRA:'), h.obra, null, lbl('DATA:'), h.data],
    [lbl('INÍCIO:'), h.inicio, null, lbl('CAIXA Nº:'), h.caixa, null, lbl('STATUS:'), h.status],
    [],
    EXPORT_COLUMNS.map(headerCell),
    ...entries.map((e) => [
      formatDate(e.entry_date),
      e.supplier ?? '',
      e.category,
      e.subcategory ?? '',
      e.description ?? '',
      e.payment_method ?? '',
      e.entrada ? { value: e.entrada, format: money } : null,
      e.saida ? { value: e.saida, format: money } : null,
      { value: e.caixa, format: money },
      e.notes ?? '',
    ]),
    [
      null,
      null,
      null,
      null,
      lbl('TOTAL'),
      null,
      { value: totals.c, format: money, ...bold },
      { value: totals.d, format: money, ...bold },
      { value: entries.length ? entries[entries.length - 1].caixa : 0, format: money, ...bold },
      null,
    ],
  ]
  return writeXlsxFile(data, {
    sheet: 'Caixa',
    columns: [
      { width: 12 },
      { width: 26 },
      { width: 16 },
      { width: 18 },
      { width: 36 },
      { width: 14 },
      { width: 14 },
      { width: 14 },
      { width: 14 },
      { width: 28 },
    ],
  }).toBlob()
}

/** Lê .xlsx (a 1ª aba com o cabeçalho do caixa) ou .csv e devolve as linhas brutas. */
export async function readSpreadsheet(file: File): Promise<unknown[][]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.csv') || name.endsWith('.txt') || file.type === 'text/csv') {
    const buf = await file.arrayBuffer()
    let text = new TextDecoder('utf-8').decode(buf)
    // planilhas salvas no Excel BR costumam vir em Windows-1252
    if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf)
    return parseCsvText(text)
  }
  if (name.endsWith('.xls')) throw new Error('Formato .xls (Excel 97) não suportado. Salve como .xlsx ou .csv.')
  const { default: readXlsxFile } = await import('read-excel-file/universal-single-thread')
  const sheets = await readXlsxFile(file)
  if (!sheets.length) return []
  // pasta com várias abas (ex.: "Resumo", "Caixa"): usa a primeira que tiver o cabeçalho do caixa
  const withHeader = sheets.find((s) => findHeaderRow(s.data as unknown[][]))
  return (withHeader ?? sheets[0]).data as unknown[][]
}
