/**
 * Caixinha do cliente no formato da planilha "RESUMO DE CAIXA DE OBRA" (docs/CONTRATO_V2.md §6).
 * Funções puras: detecção de cabeçalho, parse de linhas (xlsx/csv), CSV e layout de exportação.
 */

export const DEFAULT_CASH_CATEGORIES_V2 = [
  'CRÉDITO',
  'MATERIAL',
  'FORNECEDOR',
  'COLABORADOR',
  'PRESTADOR',
  'ADMINISTRAÇÃO',
  'LEGALIZAÇÃO',
  'OUTROS',
]

export const DEFAULT_SUBCATEGORIES = [
  'CAIXA',
  'LEGALIZAÇÃO',
  'FERRO',
  'BRUTO',
  'MADEIRA',
  'DIVERSOS',
  'MÃO DE OBRA',
  'ELÉTRICA',
  'HIDRÁULICA',
  'ACABAMENTO',
  'ADM DE OBRA',
  'SUPERVISÃO DE OBRA',
]

/** Subcategorias dos itens comprados (Orçamento): as de cima + as etapas de obra, em ordem alfabética. */
export const BUDGET_SUBCATEGORIES = [
  ...DEFAULT_SUBCATEGORIES,
  'REVESTIMENTO',
  'LOUÇAS E METAIS',
  'LUMINÁRIAS',
  'IMPLANTAÇÃO',
  'HIDRO SANITÁRIOS',
  'GÁS',
  'ELÉTRICA',
  'FORROS E REBAIXAMENTOS',
  'PINTURA',
  'VIDRAÇARIA E ESQUADRIAS',
  'MARMORARIA',
  'IMPERMEABILIZAÇÃO',
  'SERVIÇOS DIVERSOS',
]
  .filter((v, i, a) => a.indexOf(v) === i)
  .sort((x, y) => x.localeCompare(y, 'pt-BR'))

export const PAYMENT_METHODS = ['PIX', 'Boleto', 'Transferência', 'Débito em conta', 'Dinheiro', 'Cartão', 'Cheque']

export type PlanilhaField =
  | 'data'
  | 'favorecido'
  | 'categoria'
  | 'subcategoria'
  | 'descricao'
  | 'pgto'
  | 'credito'
  | 'debito'
  | 'saldo'
  | 'obs'

export const FIELD_LABEL: Record<PlanilhaField, string> = {
  data: 'DATA',
  favorecido: 'FAVORECIDO',
  categoria: 'CATEGORIA',
  subcategoria: 'SUB-CATEGORIA',
  descricao: 'DESCRIÇÃO',
  pgto: 'PGTº',
  credito: 'CRÉDITO',
  debito: 'DÉBITO',
  saldo: 'SALDO',
  obs: 'OBSERVAÇÃO',
}

/** Remove acentos/símbolos e coloca em maiúsculas: "Sub-Categoria" -> "SUBCATEGORIA", "PGTº" -> "PGTO". */
export function normalizeHeader(v: unknown): string {
  return String(v ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

const ALIASES: Record<PlanilhaField, string[]> = {
  data: ['DATA', 'DT', 'DIA', 'DATALANCAMENTO'],
  favorecido: ['FAVORECIDO', 'FORNECEDOR', 'FAVORECIDOFORNECEDOR', 'BENEFICIARIO', 'PAGADORFAVORECIDO'],
  categoria: ['CATEGORIA', 'CAT'],
  subcategoria: ['SUBCATEGORIA', 'SUBCAT', 'SUBCATEG'],
  descricao: ['DESCRICAO', 'HISTORICO', 'DESCRICAODOITEM', 'ITEM'],
  pgto: ['PGTO', 'PGT', 'PAGTO', 'PAGAMENTO', 'FORMADEPAGAMENTO', 'FORMAPGTO', 'FORMAPAGAMENTO', 'MEIODEPAGAMENTO'],
  credito: ['CREDITO', 'CREDITOS', 'ENTRADA', 'ENTRADAS', 'APORTE'],
  debito: ['DEBITO', 'DEBITOS', 'SAIDA', 'SAIDAS'],
  saldo: ['SALDO', 'CAIXA'],
  obs: ['OBS', 'OBSERVACAO', 'OBSERVACOES', 'NOTAS'],
}

export function fieldForHeader(cell: unknown): PlanilhaField | null {
  const n = normalizeHeader(cell)
  if (!n) return null
  for (const [field, list] of Object.entries(ALIASES) as [PlanilhaField, string[]][]) {
    if (list.includes(n)) return field
  }
  return null
}

export type ColumnMap = Partial<Record<PlanilhaField, number>>

/** Prioridade do alias (0 = nome principal). "ITEM" (às vezes só o nº da linha) perde para "DESCRIÇÃO". */
function aliasRank(cell: unknown): { field: PlanilhaField; rank: number } | null {
  const n = normalizeHeader(cell)
  if (!n) return null
  for (const [field, list] of Object.entries(ALIASES) as [PlanilhaField, string[]][]) {
    const rank = list.indexOf(n)
    if (rank >= 0) return { field, rank }
  }
  return null
}

function scanHeaderRow(row: unknown[] | undefined): ColumnMap {
  const columns: ColumnMap = {}
  const ranks: Partial<Record<PlanilhaField, number>> = {}
  ;(row ?? []).forEach((cell, j) => {
    const m = aliasRank(cell)
    if (!m) return
    if (columns[m.field] === undefined || m.rank < ranks[m.field]!) {
      columns[m.field] = j
      ranks[m.field] = m.rank
    }
  })
  return columns
}

/**
 * Procura a linha de cabeçalho (ignora títulos como "RESUMO DE CAIXA DE OBRA", "CLIENTE:", "OBRA:").
 * Exige crédito ou débito e pelo menos 3 colunas reconhecidas. Aceita cabeçalho em duas linhas (células
 * mescladas na vertical: FAVORECIDO/CATEGORIA na linha de cima e CRÉDITO/DÉBITO embaixo de "VALOR").
 */
export function findHeaderRow(rows: unknown[][], maxScan = 40): { index: number; columns: ColumnMap } | null {
  for (let i = 0; i < Math.min(rows.length, maxScan); i++) {
    const columns = scanHeaderRow(rows[i])
    if (columns.credito === undefined && columns.debito === undefined) continue
    if (Object.keys(columns).length >= 3) return { index: i, columns }
    if (i > 0) {
      const merged: ColumnMap = { ...scanHeaderRow(rows[i - 1]), ...columns }
      if (Object.keys(merged).length >= 3) return { index: i, columns: merged }
    }
  }
  return null
}

/** Converte valores de planilha/CSV em número: 1234.5, "R$ 1.234,56", "(10,00)", "-", "" -> null. */
export function parseMoney(v: unknown): number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  let s = String(v).trim()
  if (!s || /^[-–—]+$/.test(s)) return null
  let neg = false
  if (/^\(.*\)$/.test(s)) {
    neg = true
    s = s.slice(1, -1)
  }
  s = s.replace(/R\$|\s|\u00a0/gi, '')
  if (s.startsWith('-') || s.startsWith('−')) {
    neg = !neg
    s = s.slice(1)
  }
  if (!/^[\d.,]+$/.test(s)) return null
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  if (lastComma > -1 && lastDot > -1) {
    // o separador decimal é o último que aparece
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else if (lastComma > -1) {
    s = s.replace(/\./g, '').replace(',', '.')
  } else if (lastDot > -1) {
    // "1.234" (milhar) x "12.5" (decimal): 3 dígitos após o único ponto e mais de um ponto => milhar
    const parts = s.split('.')
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].length <= 3 && parts[0] !== '0'))
      s = s.replace(/\./g, '')
  }
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  return neg ? -n : n
}

const pad = (n: number) => String(n).padStart(2, '0')

function validYMD(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${pad(m)}-${pad(d)}`
}

/** Data de planilha -> 'yyyy-MM-dd'. Aceita Date, serial do Excel, "dd/MM/yyyy", "dd/MM/yy", "yyyy-MM-dd". */
export function parseDateCell(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null
    // read-excel-file devolve datas à meia-noite UTC
    return validYMD(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate())
  }
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null
    const dt = new Date(Math.round((v - 25569) * 86400000))
    return validYMD(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())
  }
  const s = String(v).trim()
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s)
  if (m) {
    let y = Number(m[3])
    if (m[3].length === 2) y += y < 70 ? 2000 : 1900
    return validYMD(y, Number(m[2]), Number(m[1]))
  }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (m) return validYMD(Number(m[1]), Number(m[2]), Number(m[3]))
  return null
}

const text = (v: unknown): string => {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return parseDateCell(v) ?? ''
  return String(v).replace(/\s+/g, ' ').trim()
}

/** Normaliza a forma de pagamento para os valores padrão quando reconhecível. */
export function normalizePaymentMethod(v: string): string {
  const n = normalizeHeader(v)
  if (!n) return ''
  if (n === 'PIX') return 'PIX'
  if (n.startsWith('BOLETO') || n === 'BOL') return 'Boleto'
  if (n.startsWith('TRANSF') || n === 'TED' || n === 'DOC' || n === 'TEF') return 'Transferência'
  if (n.startsWith('DINHEIRO') || n === 'ESPECIE' || n === 'DIN') return 'Dinheiro'
  if (n.startsWith('CARTAO') || n === 'CREDITO' || n === 'DEBITO') return 'Cartão'
  if (n.startsWith('CHEQUE') || n === 'CHQ') return 'Cheque'
  return v.trim()
}

export interface ImportRow {
  /** linha na planilha (1 = primeira) */
  line: number
  entry_date: string | null
  supplier: string
  category: string
  subcategory: string
  description: string
  payment_method: string
  notes: string
  type: 'entrada' | 'saida' | null
  amount: number
  /** saldo calculado (acumulado a partir do saldo inicial informado) */
  saldo: number
  errors: string[]
  warnings: string[]
}

export interface PlanilhaMeta {
  cliente?: string
  obra?: string
  inicio?: string
  caixa?: string
}

export interface ParsePlanilhaResult {
  ok: boolean
  /** erro geral (ex.: cabeçalho não encontrado) */
  error?: string
  headerRow: number
  columns: ColumnMap
  meta: PlanilhaMeta
  rows: ImportRow[]
  /** linhas ignoradas (vazias, totais, saldo anterior) */
  skipped: number
  totals: { credito: number; debito: number; saldo: number }
}

/** Extrai "CLIENTE: X", "OBRA: Y", "INÍCIO: ...", "CAIXA Nº: 001" das linhas de título. */
export function parseMeta(rows: unknown[][]): PlanilhaMeta {
  const meta: PlanilhaMeta = {}
  const keys: [keyof PlanilhaMeta, RegExp][] = [
    ['cliente', /^CLIENTE$/],
    ['obra', /^OBRA$/],
    ['inicio', /^INICIO$/],
    ['caixa', /^CAIXAN?O?$|^CAIXANUMERO$/],
  ]
  for (const row of rows) {
    const cells = row ?? []
    for (let j = 0; j < cells.length; j++) {
      const raw = text(cells[j])
      if (!raw) continue
      const [label, ...rest] = raw.split(':')
      const k = keys.find(([, re]) => re.test(normalizeHeader(label)))
      if (!k) continue
      let value = rest.join(':').trim()
      if (!value) {
        // valor na próxima célula preenchida
        for (let x = j + 1; x < cells.length; x++) {
          const t = k[0] === 'inicio' ? (parseDateCell(cells[x]) ?? text(cells[x])) : text(cells[x])
          if (t) {
            value = t
            break
          }
        }
      } else if (k[0] === 'inicio') value = parseDateCell(value) ?? value
      if (value && !meta[k[0]]) meta[k[0]] = value
    }
  }
  return meta
}

const SKIP_RE = /^(TOTAL|TOTAIS|SUBTOTAL|SALDOANTERIOR|SALDOINICIAL|SALDOFINAL|SALDO)/

/**
 * Converte as linhas brutas (xlsx/csv) em lançamentos validados.
 * `defaultDate` é usada quando a planilha não tem coluna DATA (ou a célula está vazia).
 */
export function parsePlanilha(
  rows: unknown[][],
  opts: { defaultDate: string; initialBalance?: number },
): ParsePlanilhaResult {
  const header = findHeaderRow(rows)
  const empty: ParsePlanilhaResult = {
    ok: false,
    headerRow: -1,
    columns: {},
    meta: parseMeta(rows.slice(0, 15)),
    rows: [],
    skipped: 0,
    totals: { credito: 0, debito: 0, saldo: opts.initialBalance ?? 0 },
  }
  if (!header) {
    return {
      ...empty,
      error:
        'Cabeçalho não encontrado. A planilha precisa ter as colunas FAVORECIDO, CATEGORIA, SUB-CATEGORIA, DESCRIÇÃO, PGTº, CRÉDITO e DÉBITO (DATA é opcional).',
    }
  }
  const { index, columns } = header
  const meta = parseMeta(rows.slice(0, index))
  const get = (row: unknown[], f: PlanilhaField) => (columns[f] === undefined ? undefined : row[columns[f]!])
  const out: ImportRow[] = []
  let skipped = 0
  let saldo = opts.initialBalance ?? 0
  let credito = 0
  let debito = 0

  for (let i = index + 1; i < rows.length; i++) {
    const row = rows[i] ?? []
    const cells = row.map(text)
    if (cells.every((c) => !c)) {
      skipped++
      continue
    }
    const supplier = text(get(row, 'favorecido'))
    const category = text(get(row, 'categoria'))
    const subcategory = text(get(row, 'subcategoria'))
    const description = text(get(row, 'descricao'))
    const pgto = text(get(row, 'pgto'))
    const notes = text(get(row, 'obs'))
    const cr = parseMoney(get(row, 'credito'))
    const db = parseMoney(get(row, 'debito'))
    const firstText = normalizeHeader(cells.find((c) => c) ?? '')
    const rawDateText = text(get(row, 'data'))

    // linhas de total / saldo anterior / cabeçalho repetido
    if (SKIP_RE.test(firstText) && !category && !subcategory) {
      skipped++
      continue
    }
    if (fieldForHeader(get(row, 'credito')) === 'credito' || fieldForHeader(get(row, 'debito')) === 'debito') {
      skipped++
      continue
    }
    // linha só com números (total/subtotal sem rótulo): nada de texto nem data
    if (!supplier && !category && !subcategory && !description && !pgto && !notes && !rawDateText && (cr || db)) {
      skipped++
      continue
    }

    const errors: string[] = []
    const warnings: string[] = []
    let type: ImportRow['type'] = null
    let amount = 0
    const crv = cr ?? 0
    const dbv = db ?? 0
    if (crv !== 0 && dbv !== 0) {
      errors.push('Informe só crédito OU débito na mesma linha.')
    } else if (crv !== 0) {
      type = crv > 0 ? 'entrada' : 'saida'
      amount = Math.abs(crv)
    } else if (dbv !== 0) {
      type = dbv > 0 ? 'saida' : 'entrada'
      amount = Math.abs(dbv)
    } else if (!supplier && !description && !category) {
      skipped++
      continue
    } else {
      const rawC = text(get(row, 'credito'))
      const rawD = text(get(row, 'debito'))
      errors.push(rawC || rawD ? `Valor inválido: "${rawC || rawD}".` : 'Sem valor de crédito ou débito.')
    }
    amount = Math.round(amount * 100) / 100

    let entry_date: string | null = opts.defaultDate
    const rawDate = get(row, 'data')
    if (columns.data !== undefined && text(rawDate)) {
      entry_date = parseDateCell(rawDate)
      if (!entry_date) errors.push(`Data inválida: "${text(rawDate)}".`)
    } else if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.defaultDate)) {
      entry_date = null
      errors.push('Informe a data dos lançamentos.')
    }

    let cat = category
    if (!cat && type) {
      cat = type === 'entrada' ? 'CRÉDITO' : 'OUTROS'
      warnings.push(`Sem categoria: usando "${cat}".`)
    }
    if (cat.length > 80) errors.push('Categoria muito longa (máx. 80).')

    if (!errors.length && type) {
      saldo = Math.round((saldo + (type === 'entrada' ? amount : -amount)) * 100) / 100
      if (type === 'entrada') credito += amount
      else debito += amount
    }

    out.push({
      line: i + 1,
      entry_date,
      supplier,
      category: cat,
      subcategory,
      description,
      payment_method: normalizePaymentMethod(pgto),
      notes,
      type,
      amount,
      saldo,
      errors,
      warnings,
    })
  }

  return {
    ok: true,
    headerRow: index,
    columns,
    meta,
    rows: out,
    skipped,
    totals: {
      credito: Math.round(credito * 100) / 100,
      debito: Math.round(debito * 100) / 100,
      saldo,
    },
  }
}

/** Parser de CSV (detecta ; , ou TAB; aspas; BOM; CRLF). */
export function parseCsvText(input: string): string[][] {
  const textIn = input.replace(/^\uFEFF/, '')
  const firstLines = textIn.split(/\r?\n/).slice(0, 20).join('\n')
  const count = (ch: string) => firstLines.split(ch).length - 1
  const delim = [';', '\t', ','].reduce((best, ch) => (count(ch) > count(best) ? ch : best), ';')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < textIn.length; i++) {
    const ch = textIn[i]
    if (quoted) {
      if (ch === '"') {
        if (textIn[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
    } else if (ch === '"' && field === '') {
      quoted = true
    } else if (ch === delim) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && textIn[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  // remove o apóstrofo de proteção contra fórmulas que o nosso export adiciona
  return rows.map((r) => r.map((c) => (/^'[=+\-@]/.test(c) ? c.slice(1) : c)))
}

// ---------- Exportação (mesmo layout da planilha) ----------

export interface PlanilhaExportEntry {
  entry_date: string
  supplier: string | null
  category: string
  subcategory: string | null
  description: string | null
  payment_method: string | null
  entrada: number
  saida: number
  caixa: number
  notes: string | null
}

export interface PlanilhaExportHeader {
  cliente: string
  obra: string
  inicio: string
  caixa: string
  data: string
  status: string
}

export const EXPORT_COLUMNS = [
  'DATA',
  'FAVORECIDO',
  'CATEGORIA',
  'SUB-CATEGORIA',
  'DESCRIÇÃO',
  'PGTº',
  'CRÉDITO',
  'DÉBITO',
  'SALDO',
  'OBSERVAÇÃO',
]

/** Linhas de título da planilha (antes do cabeçalho das colunas). */
export function exportTitleRows(h: PlanilhaExportHeader): string[][] {
  return [
    ['RESUMO DE CAIXA DE OBRA'],
    ['CLIENTE:', h.cliente, '', 'OBRA:', h.obra],
    ['INÍCIO:', h.inicio, '', 'CAIXA Nº:', h.caixa, '', 'DATA:', h.data, '', 'STATUS:', h.status],
    [],
  ]
}
