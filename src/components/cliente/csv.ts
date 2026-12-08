import { formatNumber } from '@/lib/format'

/**
 * Escapa um campo CSV (separador ';').
 * Textos que começam com = + - @ (ou tab/CR) são prefixados com ' para que o
 * Excel/LibreOffice não os interprete como fórmula (CSV/formula injection).
 */
export function csvField(v: string | number | null | undefined): string {
  let s = v === null || v === undefined ? '' : typeof v === 'number' ? formatNumber(v) : String(v)
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Monta CSV pt-BR: separador ';', números "1.234,56", linhas CRLF, com BOM UTF-8. */
export function buildCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  const lines = [header, ...rows].map((r) => r.map(csvField).join(';'))
  return '﻿' + lines.join('\r\n') + '\r\n'
}

/** Dispara o download de um CSV no navegador. */
export function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
