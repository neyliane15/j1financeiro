/**
 * Parsers de extrato bancário (CONTRATO_V2 §3) — rodam no navegador, sem dependências.
 * - OFX 1.x (SGML, tags folha sem fechamento) e OFX 2.x (XML)
 * - CSV com ; , ou TAB, aspas, datas dd/MM/aaaa (e variações), valores 1.234,56 / -10,00 / (10,00) / 10,00 D,
 *   coluna única de valor ou colunas crédito/débito separadas.
 * Toda linha recebe um `fitid`: o do banco (OFX) ou um hash de data+valor+descrição (com sufixo para
 * repetições idênticas no mesmo arquivo), para evitar duplicatas ao importar o mesmo extrato de novo.
 */

export interface StatementLine {
  /** 'yyyy-MM-dd' */
  date: string
  description: string
  /** positivo = crédito, negativo = débito */
  amount: number
  fitid: string
  document: string | null
  balance: number | null
}

export interface OfxResult {
  lines: StatementLine[]
  bankId: string | null
  accountId: string | null
  /** saldo final informado (LEDGERBAL) */
  ledgerBalance: number | null
  ledgerDate: string | null
  errors: string[]
}

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------

/** Decodifica o arquivo: UTF-8 (com BOM) ou Windows-1252 (comum em OFX/CSV de bancos brasileiros). */
export function decodeStatementFile(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 400))
  if (/CHARSET:\s*1252|encoding="?(windows-1252|iso-8859-1)/i.test(head)) {
    return new TextDecoder('windows-1252').decode(bytes)
  }
  const utf = new TextDecoder('utf-8').decode(bytes)
  if (utf.includes('\uFFFD')) return new TextDecoder('windows-1252').decode(bytes)
  return utf.replace(/^\uFEFF/, '')
}

/**
 * Número em formato brasileiro ou internacional. Aceita "1.234,56", "-1.234,56", "1234.56", "R$ 10,00",
 * "(10,00)" (negativo), "10,00 D"/"10,00-" (débito), "10,00 C". Retorna NaN se inválido.
 */
export function parseAmount(input: string | null | undefined): number {
  if (input === null || input === undefined) return NaN
  let s = String(input).trim()
  if (!s) return NaN
  let neg = false
  if (/^\(.*\)$/.test(s)) {
    neg = true
    s = s.slice(1, -1)
  }
  const suffix = /\s*([DC])$/i.exec(s)
  if (suffix) {
    if (suffix[1].toUpperCase() === 'D') neg = true
    s = s.slice(0, suffix.index)
  }
  s = s.replace(/R\$/gi, '').replace(/[\s\u00A0]/g, '')
  if (s.endsWith('-')) {
    neg = true
    s = s.slice(0, -1)
  }
  if (s.startsWith('-')) {
    neg = !neg
    s = s.slice(1)
  } else if (s.startsWith('+')) {
    s = s.slice(1)
  }
  if (!s || !/^[\d.,]+$/.test(s)) return NaN
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  let normalized: string
  if (lastComma >= 0 && lastDot >= 0) {
    // o separador que aparece por último é o decimal
    normalized = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else if (lastComma >= 0) {
    const parts = s.split(',')
    normalized = parts.length > 2 ? parts.join('') : s.replace(',', '.')
  } else if (lastDot >= 0) {
    const parts = s.split('.')
    // "1.234" / "1.234.567" = milhar (padrão BR); "12.5" / "1234.56" = decimal
    normalized = parts.length > 2 || (parts[1]?.length === 3 && parts[0].length <= 3) ? parts.join('') : s
  } else {
    normalized = s
  }
  const n = Number(normalized)
  if (!Number.isFinite(n)) return NaN
  return Math.round((neg ? -n : n) * 100) / 100
}

const pad = (n: number) => String(n).padStart(2, '0')

function validDate(y: number, m: number, d: number): string | null {
  if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${pad(m)}-${pad(d)}`
}

/** Datas BR (dd/MM/aaaa, dd/MM/aa, dd-MM-aaaa, dd.MM.aaaa) ou ISO (aaaa-MM-dd). Retorna null se inválida. */
export function parseBRDate(input: string | null | undefined): string | null {
  if (!input) return null
  const s = String(input).trim()
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s)
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]))
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/.exec(s)
  if (m) {
    let y = Number(m[3])
    if (m[3].length === 2) y += y >= 70 ? 1900 : 2000
    return validDate(y, Number(m[2]), Number(m[1]))
  }
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(s)
  if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]))
  return null
}

/** Data OFX: AAAAMMDD, opcionalmente seguida de hora, milissegundos e fuso (ex.: 20260105120000 com sufixo de fuso -3:BRT entre colchetes) */
export function parseOfxDate(input: string | null | undefined): string | null {
  if (!input) return null
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(input.trim())
  return m ? validDate(Number(m[1]), Number(m[2]), Number(m[3])) : null
}

/** Hash determinístico (cyrb53) em base36. */
export function hashString(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed
  let h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

const normDesc = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/** fitid gerado a partir de data + valor + descrição. */
export function generatedFitid(date: string, amount: number, description: string): string {
  return `h:${hashString(`${date}|${amount.toFixed(2)}|${normDesc(description)}`)}`
}

/**
 * Garante fitid único dentro do arquivo: usa o do banco ou gera um hash;
 * repetições recebem sufixo "-2", "-3"... (estável ao reimportar o mesmo arquivo).
 */
export function assignFitids<T extends { date: string; amount: number; description: string; fitid?: string | null }>(
  lines: T[],
): (T & { fitid: string })[] {
  const seen = new Map<string, number>()
  return lines.map((l) => {
    const base = (l.fitid && l.fitid.trim()) || generatedFitid(l.date, l.amount, l.description)
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return { ...l, fitid: n === 1 ? base : `${base}-${n}` }
  })
}

/**
 * Junta partes da descrição (NAME/MEMO do OFX, Histórico/Detalhe do CSV) sem perder texto:
 * quando uma parte já contém a outra fica a mais completa; senão "A - B".
 */
export function joinDescriptions(...parts: (string | null | undefined)[]): string {
  const out: string[] = []
  for (const raw of parts) {
    const p = (raw ?? '').replace(/\s+/g, ' ').trim()
    if (!p) continue
    const k = normDesc(p)
    if (out.some((o) => normDesc(o).includes(k))) continue
    // a nova parte é mais completa: substitui as que ela contém
    for (let i = out.length - 1; i >= 0; i--) if (k.includes(normDesc(out[i]))) out.splice(i, 1)
    out.push(p)
  }
  return out.join(' - ')
}

/** Mesma descrição (ignorando caixa, acentos e espaços)? */
export function sameDescription(a: string, b: string): boolean {
  return normDesc(a) === normDesc(b)
}

/** A nova descrição completa a antiga (contém o texto dela e é maior)? Usado ao reimportar um extrato. */
export function descriptionExtends(oldDesc: string, newDesc: string): boolean {
  const o = normDesc(oldDesc)
  const n = normDesc(newDesc)
  return n.length > o.length && n.includes(o)
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
    .replace(/&amp;/gi, '&')
}

// ---------------------------------------------------------------------------
// OFX
// ---------------------------------------------------------------------------

function ofxField(block: string, tag: string): string | null {
  // XML: <TAG>valor</TAG> (o valor pode ter '<' solto ou quebra de linha);
  // SGML: <TAG>valor (até a próxima tag ou fim de linha)
  const xml = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i').exec(block)
  const m = xml && !/(^|\n)\s*<\/?[A-Z][A-Z0-9.]*>/i.test(xml[1]) ? xml : new RegExp(`<${tag}>\\s*([^\\r\\n]*?)\\s*(?=<[/A-Z]|[\\r\\n]|$)`, 'i').exec(block)
  if (!m) return null
  const v = decodeEntities(m[1].trim())
  return v === '' ? null : v
}

export function isOfx(text: string): boolean {
  return /<OFX>/i.test(text) || /OFXHEADER/i.test(text)
}

export function parseOFX(text: string): OfxResult {
  const errors: string[] = []
  const body = text.replace(/\r\n?/g, '\n')
  let blocks: string[] = []
  const closed = body.match(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi)
  if (closed && closed.length) blocks = closed
  else {
    // SGML sem fechamento do agregado: divide pelo início de cada transação
    const parts = body.split(/<STMTTRN>/i).slice(1)
    blocks = parts.map((p) => p.split(/<\/BANKTRANLIST>|<LEDGERBAL>/i)[0])
  }
  const parsed: { date: string; description: string; amount: number; fitid: string | null; document: string | null; balance: number | null }[] = []
  blocks.forEach((b, i) => {
    const date = parseOfxDate(ofxField(b, 'DTPOSTED') ?? ofxField(b, 'DTUSER'))
    const amount = parseAmount(ofxField(b, 'TRNAMT'))
    const description =
      joinDescriptions(
        ofxField(b, 'NAME'),
        ofxField(b, 'EXTDNAME'),
        ofxField(b, 'MEMO'),
        ofxField(b, 'PAYEEID'),
        // <PAYEE><NAME>…</NAME></PAYEE> (favorecido detalhado)
        ofxField(/<PAYEE>[\s\S]*?(<\/PAYEE>|$)/i.exec(b)?.[0] ?? '', 'NAME'),
      ) ||
      ofxField(b, 'TRNTYPE') ||
      'Lançamento'
    if (!date) {
      errors.push(`Transação ${i + 1}: data inválida.`)
      return
    }
    if (!Number.isFinite(amount)) {
      errors.push(`Transação ${i + 1}: valor inválido.`)
      return
    }
    if (amount === 0) return
    parsed.push({
      date,
      description: description.replace(/\s+/g, ' ').trim(),
      amount,
      fitid: ofxField(b, 'FITID'),
      document: ofxField(b, 'CHECKNUM') ?? ofxField(b, 'REFNUM'),
      balance: null,
    })
  })
  const ledger = /<LEDGERBAL>([\s\S]*?)(<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|$)/i.exec(body)?.[1] ?? ''
  const bal = parseAmount(ofxField(ledger, 'BALAMT'))
  return {
    lines: assignFitids(parsed),
    bankId: ofxField(body, 'BANKID'),
    accountId: ofxField(body, 'ACCTID'),
    ledgerBalance: Number.isFinite(bal) ? bal : null,
    ledgerDate: parseOfxDate(ofxField(ledger, 'DTASOF')),
    errors,
  }
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

export type CsvDelimiter = ';' | ',' | '\t'

/** Detecta o delimitador pela primeira linha não vazia (fora de aspas). */
export function detectDelimiter(text: string): CsvDelimiter {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 5)
  const count = (line: string, d: string) => {
    let n = 0
    let q = false
    for (const ch of line) {
      if (ch === '"') q = !q
      else if (!q && ch === d) n++
    }
    return n
  }
  const score = (d: string) => lines.reduce((a, l) => a + count(l, d), 0)
  const cands: CsvDelimiter[] = [';', '\t', ',']
  let best: CsvDelimiter = ';'
  let bestScore = -1
  for (const d of cands) {
    const s = score(d)
    if (s > bestScore) {
      best = d
      bestScore = s
    }
  }
  return best
}

/** Divide o CSV em linhas/células respeitando aspas ("" = aspas literais) e quebras dentro de aspas. */
export function splitCsv(text: string, delimiter: CsvDelimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (q) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else q = false
      } else cell += ch
    } else if (ch === '"') q = true
    else if (ch === delimiter) {
      row.push(cell.trim())
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell.trim())
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell.trim())
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c !== ''))
}

export interface CsvMapping {
  /** índice da linha de cabeçalho (-1 = sem cabeçalho) */
  headerRow: number
  date: number
  description: number
  /** coluna complementar da descrição (ex.: "Detalhes" do BB, "Descrição" do Inter) — -1 = nenhuma */
  description2?: number
  /** coluna única de valor (com sinal) — ou -1 quando usa crédito/débito */
  amount: number
  credit: number
  debit: number
  document: number
  balance: number
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()

const PATTERNS: Record<Exclude<keyof CsvMapping, 'headerRow' | 'description2'>, RegExp> = {
  date: /^(data|dt|date)\b|data (do )?(lancamento|movimento|mov)/,
  description: /descri|historico|hist\b|memo|lancamento|detalhe|estabelecimento|favorecido|complemento|identifica|beneficiario|destinatario|remetente|^nome\b|^titulo|contraparte|pagador|recebedor/,
  amount: /^(valor|vlr|value|amount|quantia|montante)\b|valor \(r\$\)|valor r\$/,
  credit: /credito|entrada|^cred\b|^c$/,
  debit: /debito|saida|^deb\b|^d$/,
  document: /documento|^doc\b|n[ºo°]? ?doc|^numero|^num\b|^n[ºo°]$/,
  balance: /^saldo/,
}

/** Sugere o mapeamento de colunas a partir do cabeçalho (ou do conteúdo, se não houver cabeçalho). */
export function guessCsvMapping(rows: string[][]): CsvMapping {
  const empty: CsvMapping = { headerRow: -1, date: -1, description: -1, description2: -1, amount: -1, credit: -1, debit: -1, document: -1, balance: -1 }
  // procura a linha de cabeçalho entre as 10 primeiras
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const cells = rows[r].map(norm)
    const find = (k: keyof typeof PATTERNS, taken: number[]) =>
      cells.findIndex((c, i) => !taken.includes(i) && PATTERNS[k].test(c))
    const date = find('date', [])
    if (date < 0) continue
    const m: CsvMapping = { ...empty, headerRow: r, date }
    const taken = [date]
    m.balance = find('balance', taken)
    if (m.balance >= 0) taken.push(m.balance)
    m.credit = find('credit', taken)
    if (m.credit >= 0) taken.push(m.credit)
    m.debit = find('debit', taken)
    if (m.debit >= 0) taken.push(m.debit)
    m.amount = find('amount', taken)
    if (m.amount >= 0) taken.push(m.amount)
    m.document = find('document', taken)
    if (m.document >= 0) taken.push(m.document)
    m.description = find('description', taken)
    m.description2 = m.description >= 0 ? find('description', [...taken, m.description]) : -1
    if (m.amount >= 0 && m.credit >= 0 && m.debit >= 0) {
      // tem as três: prefere crédito/débito apenas se "valor" estiver vazio nas linhas
      const sample = rows.slice(r + 1, r + 6)
      if (sample.every((row) => !row[m.amount])) m.amount = -1
      else {
        m.credit = -1
        m.debit = -1
      }
    } else if (m.amount >= 0) {
      m.credit = -1
      m.debit = -1
    }
    if (m.description < 0) {
      // primeira coluna de texto livre não usada
      const used = [m.date, m.amount, m.credit, m.debit, m.document, m.balance]
      m.description = cells.findIndex((_, i) => !used.includes(i))
    }
    return m
  }
  // sem cabeçalho: data = 1ª coluna com data; valor = última coluna numérica; descrição = maior texto
  const first = rows[0] ?? []
  const date = first.findIndex((c) => parseBRDate(c) !== null)
  let amount = -1
  for (let i = first.length - 1; i >= 0; i--) {
    if (i !== date && Number.isFinite(parseAmount(first[i]))) {
      amount = i
      break
    }
  }
  let description = -1
  let longest = -1
  first.forEach((c, i) => {
    if (i !== date && i !== amount && c.length > longest) {
      longest = c.length
      description = i
    }
  })
  return { ...empty, date, amount, description }
}

export interface CsvParseResult {
  lines: StatementLine[]
  /** erros por linha (1-based, como no arquivo) */
  errors: { row: number; message: string }[]
}

/** Aplica o mapeamento às linhas do CSV. */
export function applyCsvMapping(rows: string[][], m: CsvMapping): CsvParseResult {
  const errors: CsvParseResult['errors'] = []
  const out: Omit<StatementLine, 'fitid'>[] = []
  const usesSplit = m.amount < 0
  if (m.date < 0) return { lines: [], errors: [{ row: 0, message: 'Selecione a coluna de data.' }] }
  if (usesSplit && m.credit < 0 && m.debit < 0)
    return { lines: [], errors: [{ row: 0, message: 'Selecione a coluna de valor ou as colunas de crédito/débito.' }] }
  for (let r = m.headerRow + 1; r < rows.length; r++) {
    const row = rows[r]
    const cell = (i: number) => (i >= 0 ? (row[i] ?? '').trim() : '')
    const rawDate = cell(m.date)
    const desc = joinDescriptions(cell(m.description), cell(m.description2 ?? -1))
    // ignora linhas de saldo/total sem data
    if (!rawDate) continue
    const date = parseBRDate(rawDate)
    if (!date) {
      if (/saldo|total/i.test(row.join(' '))) continue
      errors.push({ row: r + 1, message: `Data inválida: "${rawDate}"` })
      continue
    }
    // linhas informativas de saldo (sem movimento)
    if (/^saldo( anterior| do dia| final| inicial)?\b/i.test(desc)) continue
    let amount: number
    if (!usesSplit) {
      amount = parseAmount(cell(m.amount))
    } else {
      const c = cell(m.credit)
      const d = cell(m.debit)
      const cv = c ? parseAmount(c) : 0
      const dv = d ? parseAmount(d) : 0
      if (!Number.isFinite(cv) || !Number.isFinite(dv)) amount = NaN
      else amount = Math.round((Math.abs(cv) - Math.abs(dv)) * 100) / 100
    }
    if (!Number.isFinite(amount)) {
      errors.push({ row: r + 1, message: 'Valor inválido.' })
      continue
    }
    if (amount === 0) {
      errors.push({ row: r + 1, message: 'Valor zerado (linha ignorada).' })
      continue
    }
    const bal = m.balance >= 0 ? parseAmount(cell(m.balance)) : NaN
    out.push({
      date,
      description: desc || 'Lançamento',
      amount,
      document: cell(m.document) || null,
      balance: Number.isFinite(bal) ? bal : null,
    })
  }
  return { lines: assignFitids(out), errors }
}

/** Atalho: detecta delimitador, cabeçalho e colunas e devolve as linhas. */
export function parseCSV(text: string, mapping?: CsvMapping): CsvParseResult & { rows: string[][]; mapping: CsvMapping } {
  const rows = splitCsv(text)
  const m = mapping ?? guessCsvMapping(rows)
  return { ...applyCsvMapping(rows, m), rows, mapping: m }
}
