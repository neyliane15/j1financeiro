// Seed E2E: cria o admin (senha conhecida) pelo Auth Admin API do gateway,
// promove-o com supabase/bootstrap_admin.sql, aplica supabase/seed.sql e
// cria o usuário demo vinculado à empresa demo do seed.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  SUPABASE_URL, SERVICE_ROLE_KEY, PG_PORT,
  ADMIN_EMAIL, ADMIN_PASSWORD, DEMO_EMAIL, DEMO_PASSWORD, DEMO_COMPANY_ID,
} from './config.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const PG_BIN = process.env.PG_BIN || '/usr/lib/postgresql/16/bin'

function psql(sql) {
  const r = spawnSync(`${PG_BIN}/psql`, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', '-d', 'postgres'], { input: sql, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr)
  return r.stdout
}

async function createUser(body) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, apikey: SERVICE_ROLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json()
  if (!res.ok) throw new Error(`createUser ${body.email}: ${JSON.stringify(json)}`)
  return json
}

await createUser({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD, email_confirm: true, user_metadata: { full_name: 'Administrador Prumo' } })
const bootstrap = readFileSync(path.join(root, 'supabase/bootstrap_admin.sql'), 'utf8').replace('admin@exemplo.com.br', ADMIN_EMAIL)
psql(bootstrap)
console.log(`    admin: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}`)

psql(readFileSync(path.join(root, 'supabase/seed.sql'), 'utf8'))
console.log('    supabase/seed.sql aplicado (empresa "J1 Construções Demo")')

await createUser({
  email: DEMO_EMAIL, password: DEMO_PASSWORD, email_confirm: true,
  user_metadata: { full_name: 'Marina Costa' },
  app_metadata: { company_id: DEMO_COMPANY_ID, role: 'company_admin' },
})
console.log(`    demo: ${DEMO_EMAIL} / ${DEMO_PASSWORD} (company_admin da empresa demo)`)
