// Configuração compartilhada da stack "Supabase local" usada nos testes E2E.
// Valores fixos de TESTE — nunca use em produção.
import crypto from 'node:crypto'

const env = process.env

export const PG_PORT = Number(env.E2E_PG_PORT || 54322)
export const PGRST_PORT = Number(env.E2E_PGRST_PORT || 54323)
export const FN_PORT = Number(env.E2E_FN_PORT || 54324)
export const GATEWAY_PORT = Number(env.E2E_GATEWAY_PORT || 54321)
export const APP_PORT = Number(env.E2E_APP_PORT || 5180)

export const SUPABASE_URL = `http://localhost:${GATEWAY_PORT}`
export const APP_URL = `http://127.0.0.1:${APP_PORT}`

// Mesmo segredo padrão do `supabase start` (ambiente local de desenvolvimento).
export const JWT_SECRET = env.E2E_JWT_SECRET || 'super-secret-jwt-token-with-at-least-32-characters-long'

const b64url = (buf) => Buffer.from(buf).toString('base64url')

export function signJwt(payload, secret = JWT_SECRET) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = b64url(JSON.stringify(payload))
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url')
  return `${header}.${body}.${sig}`
}

/** Retorna o payload se a assinatura HS256 e o exp forem válidos; senão null. */
export function verifyJwt(token, secret = JWT_SECRET) {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [h, b, s] = parts
  let header
  try {
    header = JSON.parse(Buffer.from(h, 'base64url').toString())
  } catch {
    return null
  }
  if (header.alg !== 'HS256') return null
  const expected = crypto.createHmac('sha256', secret).update(`${h}.${b}`).digest()
  const given = Buffer.from(s, 'base64url')
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null
  let payload
  try {
    payload = JSON.parse(Buffer.from(b, 'base64url').toString())
  } catch {
    return null
  }
  if (typeof payload.exp === 'number' && payload.exp * 1000 < Date.now()) return null
  return payload
}

// Chaves de API (JWTs de longa duração, iguais às do `supabase start`).
export const ANON_KEY = signJwt({ iss: 'supabase-demo', role: 'anon', exp: 1983812996 })
export const SERVICE_ROLE_KEY = signJwt({ iss: 'supabase-demo', role: 'service_role', exp: 1983812996 })

// Usuários criados pelo seed E2E
export const ADMIN_EMAIL = 'admin@prumo.test'
export const ADMIN_PASSWORD = 'Admin@12345'
export const DEMO_EMAIL = 'demo@prumo.test'
export const DEMO_PASSWORD = 'Demo@12345'
export const DEMO_COMPANY_ID = '00000000-0000-4000-8000-00000000d3e0'
