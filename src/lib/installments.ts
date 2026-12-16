/** Mesmo dia nos meses seguintes (dia 31 vira o último dia do mês). */
export function addMonthsISO(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const total = y * 12 + (m - 1) + months
  const ny = Math.floor(total / 12)
  const nm = (total % 12) + 1
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate()
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

/** Divide o total em N parcelas mensais (a última absorve os centavos). */
export function installmentPlan(total: number, n: number, firstDue: string) {
  const cents = Math.round(total * 100)
  const base = Math.floor(cents / n)
  return Array.from({ length: n }, (_, i) => ({
    due_date: addMonthsISO(firstDue, i),
    amount: (i === n - 1 ? cents - base * (n - 1) : base) / 100,
  }))
}
