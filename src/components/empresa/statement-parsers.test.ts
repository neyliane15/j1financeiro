import { describe, expect, it } from 'vitest'
import {
  applyCsvMapping,
  assignFitids,
  decodeStatementFile,
  detectDelimiter,
  generatedFitid,
  guessCsvMapping,
  isOfx,
  descriptionExtends,
  joinDescriptions,
  parseAmount,
  parseBRDate,
  parseCSV,
  parseOFX,
  parseOfxDate,
  splitCsv,
} from './statement-parsers'

describe('parseAmount', () => {
  it.each([
    ['1.234,56', 1234.56],
    ['-1.234,56', -1234.56],
    ['1234,56', 1234.56],
    ['1234.56', 1234.56],
    ['1,234.56', 1234.56],
    ['R$ 1.234,56', 1234.56],
    ['-R$ 10,00', -10],
    ['R$ -10,00', -10],
    ['(10,00)', -10],
    ['10,00 D', -10],
    ['10,00 C', 10],
    ['10,00-', -10],
    ['- 10,00', -10],
    ['+5,5', 5.5],
    ['1.234', 1234],
    ['1.234.567,8', 1234567.8],
    ['12.5', 12.5],
    ['-150.00', -150],
    ['0,01', 0.01],
  ])('%s -> %d', (input, expected) => {
    expect(parseAmount(input)).toBe(expected)
  })

  it.each(['', 'abc', '-', '1,2,3x', undefined, null])('inválido: %s', (input) => {
    expect(Number.isNaN(parseAmount(input as string))).toBe(true)
  })
})

describe('datas', () => {
  it('parseBRDate', () => {
    expect(parseBRDate('05/01/2026')).toBe('2026-01-05')
    expect(parseBRDate('5/1/2026')).toBe('2026-01-05')
    expect(parseBRDate('05/01/26')).toBe('2026-01-05')
    expect(parseBRDate('05-01-2026')).toBe('2026-01-05')
    expect(parseBRDate('05.01.2026')).toBe('2026-01-05')
    expect(parseBRDate('2026-01-05')).toBe('2026-01-05')
    expect(parseBRDate('05/01/2026 10:30')).toBe('2026-01-05')
    expect(parseBRDate('31/02/2026')).toBeNull()
    expect(parseBRDate('13/13/2026')).toBeNull()
    expect(parseBRDate('Saldo')).toBeNull()
    expect(parseBRDate('')).toBeNull()
  })

  it('parseOfxDate', () => {
    expect(parseOfxDate('20260105')).toBe('2026-01-05')
    expect(parseOfxDate(`20260105120000${TZ}`)).toBe('2026-01-05')
    expect(parseOfxDate('20260105120000.000')).toBe('2026-01-05')
    expect(parseOfxDate('2026')).toBeNull()
  })
})

// fuso no formato OFX (montado em partes para o Tailwind não interpretar como classe arbitrária)
const TZ = '[' + '-3:BRT]'

const OFX_SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:USASCII
CHARSET:1252
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE

<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<STATUS>
<CODE>0
<SEVERITY>INFO
</STATUS>
<DTSERVER>20260110120000${TZ}
<LANGUAGE>POR
</SONRS>
</SIGNONMSGSRSV1>
<BANKMSGSRSV1>
<STMTTRNRS>
<TRNUID>1
<STMTRS>
<CURDEF>BRL
<BANKACCTFROM>
<BANKID>0341
<ACCTID>12345-6
<ACCTTYPE>CHECKING
</BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>20260101
<DTEND>20260110
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260105120000${TZ}
<TRNAMT>-150.00
<FITID>202601050001
<CHECKNUM>778
<MEMO>PIX ENVIADO - LOJA DE MATERIAIS &amp; CIA
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260106
<TRNAMT>2500,50
<FITID>202601060002
<NAME>CLIENTE XPTO
<MEMO>TED RECEBIDA
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260107
<TRNAMT>-12.90
<MEMO>TARIFA
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260107
<TRNAMT>-12.90
<MEMO>TARIFA
</STMTTRN>
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>8337.60
<DTASOF>20260110
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>
`

const OFX_XML = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>
<OFX>
  <BANKMSGSRSV1><STMTTRNRS><STMTRS>
    <CURDEF>BRL</CURDEF>
    <BANKACCTFROM><BANKID>001</BANKID><ACCTID>9999-0</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>
    <BANKTRANLIST>
      <DTSTART>20260201</DTSTART><DTEND>20260228</DTEND>
      <STMTTRN><TRNTYPE>CREDIT</TRNTYPE><DTPOSTED>20260203000000</DTPOSTED><TRNAMT>1000.00</TRNAMT><FITID>A1</FITID><NAME>Depósito</NAME></STMTTRN>
      <STMTTRN>
        <TRNTYPE>DEBIT</TRNTYPE>
        <DTPOSTED>20260204</DTPOSTED>
        <TRNAMT>-99.99</TRNAMT>
        <FITID>A2</FITID>
        <MEMO>Conta de luz</MEMO>
      </STMTTRN>
    </BANKTRANLIST>
    <LEDGERBAL><BALAMT>900.01</BALAMT><DTASOF>20260228</DTASOF></LEDGERBAL>
  </STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>`

describe('parseOFX', () => {
  it('detecta OFX', () => {
    expect(isOfx(OFX_SGML)).toBe(true)
    expect(isOfx(OFX_XML)).toBe(true)
    expect(isOfx('Data;Descrição;Valor')).toBe(false)
  })

  it('SGML (tags sem fechamento)', () => {
    const r = parseOFX(OFX_SGML)
    expect(r.errors).toEqual([])
    expect(r.bankId).toBe('0341')
    expect(r.accountId).toBe('12345-6')
    expect(r.ledgerBalance).toBe(8337.6)
    expect(r.ledgerDate).toBe('2026-01-10')
    expect(r.lines).toHaveLength(4)
    expect(r.lines[0]).toEqual({
      date: '2026-01-05',
      description: 'PIX ENVIADO - LOJA DE MATERIAIS & CIA',
      amount: -150,
      fitid: '202601050001',
      document: '778',
      balance: null,
    })
    expect(r.lines[1]).toMatchObject({ date: '2026-01-06', amount: 2500.5, description: 'CLIENTE XPTO - TED RECEBIDA' })
    // sem FITID: hash estável e único dentro do arquivo
    expect(r.lines[2].fitid).toBe(generatedFitid('2026-01-07', -12.9, 'TARIFA'))
    expect(r.lines[3].fitid).toBe(`${r.lines[2].fitid}-2`)
  })

  it('SGML sem </STMTTRN>', () => {
    const txt = OFX_SGML.replace(/<\/STMTTRN>\n/g, '')
    const r = parseOFX(txt)
    expect(r.lines.map((l) => l.amount)).toEqual([-150, 2500.5, -12.9, -12.9])
  })

  it('XML (OFX 2.x)', () => {
    const r = parseOFX(OFX_XML)
    expect(r.errors).toEqual([])
    expect(r.bankId).toBe('001')
    expect(r.lines).toEqual([
      { date: '2026-02-03', description: 'Depósito', amount: 1000, fitid: 'A1', document: null, balance: null },
      { date: '2026-02-04', description: 'Conta de luz', amount: -99.99, fitid: 'A2', document: null, balance: null },
    ])
    expect(r.ledgerBalance).toBe(900.01)
  })

  it('reimportar o mesmo arquivo gera os mesmos fitids', () => {
    expect(parseOFX(OFX_SGML).lines.map((l) => l.fitid)).toEqual(parseOFX(OFX_SGML).lines.map((l) => l.fitid))
  })

  it('reporta transação com data inválida', () => {
    const r = parseOFX('<OFX><STMTTRN><DTPOSTED>xx<TRNAMT>1.00</STMTTRN></OFX>')
    expect(r.lines).toEqual([])
    expect(r.errors[0]).toMatch(/data inválida/)
  })
})

describe('CSV', () => {
  it('detecta delimitador', () => {
    expect(detectDelimiter('Data;Descrição;Valor\n01/01/2026;"A; B";1,00')).toBe(';')
    expect(detectDelimiter('Data,Descrição,Valor\n01/01/2026,"A, B","1,00"')).toBe(',')
    expect(detectDelimiter('Data\tDescrição\tValor')).toBe('\t')
  })

  it('splitCsv com aspas, aspas escapadas e quebra de linha', () => {
    const rows = splitCsv('a;"b;c";"d ""e"""\r\n1;"x\ny";3\n\n', ';')
    expect(rows).toEqual([
      ['a', 'b;c', 'd "e"'],
      ['1', 'x\ny', '3'],
    ])
  })

  it('ponto e vírgula, valor único com sinal, cabeçalho após linhas de título', () => {
    const csv = [
      'Extrato conta corrente',
      'Agência 1234 Conta 5678-9',
      'Data;Histórico;Documento;Valor (R$);Saldo (R$)',
      '01/01/2026;Saldo anterior;;;1.000,00',
      '05/01/2026;PIX ENVIADO FORNECEDOR;123;-1.234,56;-234,56',
      '06/01/2026;TED RECEBIDA;;2.000,00;1.765,44',
      '06/01/2026;TARIFA;;-10,00;1.755,44',
    ].join('\n')
    const r = parseCSV(csv)
    expect(r.mapping).toMatchObject({ headerRow: 2, date: 0, description: 1, document: 2, amount: 3, balance: 4, credit: -1, debit: -1 })
    expect(r.errors).toEqual([])
    expect(r.lines.map(({ date, description, amount, document, balance }) => ({ date, description, amount, document, balance }))).toEqual([
      { date: '2026-01-05', description: 'PIX ENVIADO FORNECEDOR', amount: -1234.56, document: '123', balance: -234.56 },
      { date: '2026-01-06', description: 'TED RECEBIDA', amount: 2000, document: null, balance: 1765.44 },
      { date: '2026-01-06', description: 'TARIFA', amount: -10, document: null, balance: 1755.44 },
    ])
    expect(r.lines.every((l) => l.fitid.startsWith('h:'))).toBe(true)
  })

  it('vírgula, colunas crédito/débito separadas e débito sem sinal', () => {
    const csv = [
      'Data,Descrição,Crédito,Débito',
      '10/02/2026,"Recebimento cliente, parcela 1","1.500,00",',
      '11/02/2026,Aluguel,,"3.200,00"',
      '12/02/2026,Estorno,,-50',
    ].join('\n')
    const r = parseCSV(csv)
    expect(r.mapping).toMatchObject({ date: 0, description: 1, credit: 2, debit: 3, amount: -1 })
    expect(r.lines.map((l) => [l.date, l.description, l.amount])).toEqual([
      ['2026-02-10', 'Recebimento cliente, parcela 1', 1500],
      ['2026-02-11', 'Aluguel', -3200],
      ['2026-02-12', 'Estorno', -50],
    ])
  })

  it('sem cabeçalho: adivinha pelas células', () => {
    const csv = '05/03/2026;Compra material de construção;-89,90\n06/03/2026;Depósito;100,00'
    const r = parseCSV(csv)
    expect(r.mapping).toMatchObject({ headerRow: -1, date: 0, description: 1, amount: 2 })
    expect(r.lines.map((l) => l.amount)).toEqual([-89.9, 100])
  })

  it('erros por linha e mapeamento manual', () => {
    const rows = splitCsv('Quando;O quê;Quanto\n32/01/2026;X;1,00\n01/01/2026;Y;abc\n02/01/2026;Z;5,00', ';')
    const m = guessCsvMapping(rows)
    // cabeçalho não reconhecido => mapeamento manual
    const r = applyCsvMapping(rows, { ...m, headerRow: 0, date: 0, description: 1, amount: 2, credit: -1, debit: -1, document: -1, balance: -1 })
    expect(r.lines).toHaveLength(1)
    expect(r.lines[0]).toMatchObject({ date: '2026-01-02', description: 'Z', amount: 5 })
    expect(r.errors).toEqual([
      { row: 2, message: 'Data inválida: "32/01/2026"' },
      { row: 3, message: 'Valor inválido.' },
    ])
  })

  it('exige coluna de data e valor', () => {
    const rows = [['a', 'b']]
    const base = { headerRow: -1, date: -1, description: 1, amount: -1, credit: -1, debit: -1, document: -1, balance: -1 }
    expect(applyCsvMapping(rows, base).errors[0].message).toMatch(/data/)
    expect(applyCsvMapping(rows, { ...base, date: 0 }).errors[0].message).toMatch(/valor/)
  })
})

describe('fitid', () => {
  it('hash depende de data, valor e descrição (normalizada)', () => {
    const a = generatedFitid('2026-01-01', -10, 'Tarifa  Bancária')
    expect(generatedFitid('2026-01-01', -10, 'tarifa bancaria')).toBe(a)
    expect(generatedFitid('2026-01-02', -10, 'tarifa bancaria')).not.toBe(a)
    expect(generatedFitid('2026-01-01', -10.01, 'tarifa bancaria')).not.toBe(a)
  })

  it('assignFitids sufixa repetidos e preserva fitid do banco', () => {
    const r = assignFitids([
      { date: '2026-01-01', amount: 1, description: 'x', fitid: 'B1' },
      { date: '2026-01-01', amount: 1, description: 'x', fitid: 'B1' },
      { date: '2026-01-01', amount: 1, description: 'x' },
    ])
    expect(r.map((x) => x.fitid)).toEqual(['B1', 'B1-2', generatedFitid('2026-01-01', 1, 'x')])
  })
})

describe('decodeStatementFile', () => {
  it('UTF-8 com BOM', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('Descrição')])
    expect(decodeStatementFile(bytes)).toBe('Descrição')
  })
  it('Windows-1252 (acentos)', () => {
    // "Crédito" em latin1/1252
    const bytes = new Uint8Array([0x43, 0x72, 0xe9, 0x64, 0x69, 0x74, 0x6f])
    expect(decodeStatementFile(bytes)).toBe('Crédito')
  })
})

describe('descrição completa na importação', () => {
  it('joinDescriptions mantém o texto mais completo e junta partes diferentes', () => {
    expect(joinDescriptions('PIX ENVIADO', 'PIX ENVIADO FULANO DE TAL')).toBe('PIX ENVIADO FULANO DE TAL')
    expect(joinDescriptions('PIX ENVIADO FULANO DE TAL', 'Pix enviado')).toBe('PIX ENVIADO FULANO DE TAL')
    expect(joinDescriptions('Pix - Enviado', '15/12 10:31 Loja de Materiais')).toBe('Pix - Enviado - 15/12 10:31 Loja de Materiais')
    expect(joinDescriptions(null, '  TARIFA  ', '')).toBe('TARIFA')
  })

  it('OFX: NAME curto + MEMO longo não corta a descrição', () => {
    const ofx = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261210
<TRNAMT>-150.00
<FITID>X1
<NAME>PIX ENVIADO
<MEMO>PIX ENVIADO 10/12 CONSTRUTORA SAO JOSE LTDA CNPJ 12.345.678/0001-90
</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`
    expect(parseOFX(ofx).lines[0].description).toBe('PIX ENVIADO 10/12 CONSTRUTORA SAO JOSE LTDA CNPJ 12.345.678/0001-90')
  })

  it('OFX XML: valor com "<" e quebra de linha dentro da tag', () => {
    const ofx = `<?xml version="1.0"?><OFX><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261210</DTPOSTED><TRNAMT>-10.00</TRNAMT><FITID>X2</FITID>
<MEMO>PAGTO BOLETO
ENERGIA <ENEL> REF 11/2026</MEMO></STMTTRN></OFX>`
    expect(parseOFX(ofx).lines[0].description).toBe('PAGTO BOLETO ENERGIA <ENEL> REF 11/2026')
    const ofx2 = ofx.replace('ENERGIA <ENEL> REF', 'ENERGIA &lt;ENEL&gt; REF')
    expect(parseOFX(ofx2).lines[0].description).toBe('PAGTO BOLETO ENERGIA <ENEL> REF 11/2026')
  })

  it('CSV do Banco do Brasil: junta "Lançamento" e "Detalhes"', () => {
    const csv = `"Data","Lançamento","Detalhes","N° documento","Valor","Tipo Lançamento"
"10/12/2026","Pix - Enviado","10/12 09:15 Casa do Construtor Ltda","121001","-350,00","Saída"
"11/12/2026","Tarifa Pacote de Serviços","","","-45,00","Saída"`
    const r = parseCSV(csv)
    expect(r.mapping).toMatchObject({ description: 1, description2: 2, amount: 4 })
    expect(r.lines.map((l) => l.description)).toEqual([
      'Pix - Enviado - 10/12 09:15 Casa do Construtor Ltda',
      'Tarifa Pacote de Serviços',
    ])
  })

  it('CSV do Inter: junta "Histórico" e "Descrição"', () => {
    const csv = `Extrato Conta Corrente
Data Lançamento;Histórico;Descrição;Valor;Saldo
10/12/2026;Pix enviado;Fulano de Tal Pereira;-1.200,00;8.800,00`
    const r = parseCSV(csv)
    expect(r.lines[0].description).toBe('Pix enviado - Fulano de Tal Pereira')
  })

  it('CSV do C6: junta "Título" e "Descrição" (favorecido do Pix)', () => {
    const csv = `Data Lançamento,Data Contábil,Título,Descrição,Entrada(R$),Saída(R$),Saldo do Dia(R$)
14/12/2026,14/12/2026,Pix enviado para MARIA DA SILVA,TRANSF ENVIADA PIX,0,480.00,1000.00
14/12/2026,14/12/2026,Pix recebido de JONE ELIAS DE ANDRADE,Pix recebido de JONE ELIAS DE ANDRADE,1000.00,0,2000.00`
    const r = parseCSV(csv)
    expect(r.mapping).toMatchObject({ date: 0, description: 2, description2: 3, credit: 4, debit: 5 })
    expect(r.lines.map((l) => [l.description, l.amount])).toEqual([
      ['Pix enviado para MARIA DA SILVA - TRANSF ENVIADA PIX', -480],
      ['Pix recebido de JONE ELIAS DE ANDRADE', 1000],
    ])
  })

  it('OFX: favorecido em <PAYEE><NAME> e <EXTDNAME>', () => {
    const ofx = `<OFX><STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261214</DTPOSTED><TRNAMT>-480.00</TRNAMT><FITID>P1</FITID>
<MEMO>TRANSF ENVIADA PIX</MEMO><EXTDNAME>MARIA DA SILVA</EXTDNAME></STMTTRN></OFX>`
    expect(parseOFX(ofx).lines[0].description).toBe('MARIA DA SILVA - TRANSF ENVIADA PIX')
  })

  it('descriptionExtends: reimportação completa a descrição antiga', () => {
    expect(descriptionExtends('TRANSF ENVIADA PIX', 'Pix enviado para MARIA - TRANSF ENVIADA PIX')).toBe(true)
    expect(descriptionExtends('TRANSF ENVIADA PIX', 'TRANSF ENVIADA PIX')).toBe(false)
    expect(descriptionExtends('TARIFA', 'PIX ENVIADO')).toBe(false)
  })
})
