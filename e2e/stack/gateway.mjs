// Gateway "Supabase local" para testes E2E (sem dependências além do Node).
//
//   /rest/v1/*          -> PostgREST
//   /auth/v1/*          -> mini-GoTrue implementado aqui (senha com scrypt, JWT HS256)
//   /functions/v1/<fn>  -> Edge Function real rodando em Deno (verify_jwt conforme supabase/config.toml)
//
// O acesso ao banco do mini-GoTrue é feito via `psql` (variáveis psql com
// quoting seguro :'var'), conectando como superusuário ao cluster de teste.
// SOMENTE PARA TESTES — não é o GoTrue real.
import http from 'node:http'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import {
  PG_PORT,
  PGRST_PORT,
  FN_PORT,
  GATEWAY_PORT,
  SUPABASE_URL,
  signJwt,
  verifyJwt,
} from './config.mjs'

const PG_BIN = process.env.PG_BIN || '/usr/lib/postgresql/16/bin'
const PG_HOST = process.env.E2E_PG_HOST || '127.0.0.1'
const PG_DB = process.env.E2E_PG_DB || 'postgres'
const ACCESS_TTL = Number(process.env.E2E_JWT_EXPIRY || 3600)
const FUNCTIONS = { 'admin-users': FN_PORT }
// verify_jwt de cada função, lido de supabase/config.toml (como o Supabase faz no deploy)
const FN_VERIFY_JWT = (() => {
  const out = {}
  try {
    const toml = fs.readFileSync(new URL('../../supabase/config.toml', import.meta.url), 'utf8')
    for (const m of toml.matchAll(/\[functions\.([\w-]+)\][^[]*?verify_jwt\s*=\s*(true|false)/g)) out[m[1]] = m[2] === 'true'
  } catch {
    /* sem config: verify_jwt = true */
  }
  return out
})()
const LOG = process.env.E2E_GATEWAY_LOG === '1'

// ---------------------------------------------------------------------------
// psql
// ---------------------------------------------------------------------------
function psql(query, vars = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', PG_HOST, '-p', String(PG_PORT), '-U', 'postgres', '-d', PG_DB]
    for (const [k, v] of Object.entries(vars)) {
      args.push('-v', `${k}=${v === null || v === undefined ? '' : String(v)}`)
    }
    const p = spawn(`${PG_BIN}/psql`, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.on('error', reject)
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(err.trim() || `psql saiu com código ${code}`))
      resolve(out.trim())
    })
    p.stdin.end(query)
  })
}

async function psqlJson(query, vars) {
  const out = await psql(query, vars)
  if (!out) return null
  return JSON.parse(out)
}

// ---------------------------------------------------------------------------
// Senhas (scrypt)
// ---------------------------------------------------------------------------
function hashPassword(password) {
  const salt = crypto.randomBytes(16)
  const hash = crypto.scryptSync(password, salt, 32)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

function checkPassword(password, stored) {
  if (!stored || typeof password !== 'string') return false
  const [alg, saltHex, hashHex] = stored.split('$')
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false
  const expected = Buffer.from(hashHex, 'hex')
  const got = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length)
  return crypto.timingSafeEqual(expected, got)
}

// ---------------------------------------------------------------------------
// Usuários
// ---------------------------------------------------------------------------
const USER_SELECT = `
  select json_build_object(
    'id', u.id, 'aud', 'authenticated', 'role', 'authenticated', 'email', u.email, 'phone', '',
    'email_confirmed_at', u.email_confirmed_at, 'confirmed_at', u.email_confirmed_at,
    'last_sign_in_at', u.last_sign_in_at,
    'app_metadata', coalesce(u.raw_app_meta_data, '{}'::jsonb),
    'user_metadata', coalesce(u.raw_user_meta_data, '{}'::jsonb),
    'identities', '[]'::json, 'created_at', u.created_at, 'updated_at', u.updated_at,
    'banned_until', u.banned_until, 'is_anonymous', false,
    '_password', u.encrypted_password,
    '_banned', coalesce(u.banned_until > now(), false)
  )
  from auth.users u`

function publicUser(u) {
  if (!u) return u
  const { _password, _banned, ...rest } = u
  void _password
  void _banned
  return rest
}

const getUserById = (id) => psqlJson(`${USER_SELECT} where u.id = :'id'::uuid;`, { id })
const getUserByEmail = (email) => psqlJson(`${USER_SELECT} where lower(u.email) = lower(:'email');`, { email })

function parseGoDuration(s) {
  if (typeof s !== 'string') return null
  if (s === 'none') return 0
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g
  let ms = 0
  let m
  let matched = ''
  while ((m = re.exec(s))) {
    matched += m[0]
    const n = Number(m[1])
    ms += m[2] === 'h' ? n * 3600e3 : m[2] === 'm' ? n * 60e3 : m[2] === 's' ? n * 1e3 : n
  }
  if (matched !== s) return null
  return ms
}

// ---------------------------------------------------------------------------
// Sessões / tokens
// ---------------------------------------------------------------------------
async function issueSession(user, existingSessionId) {
  let sessionId = existingSessionId
  if (!sessionId) {
    sessionId = await psql(`insert into auth.sessions (user_id) values (:'uid'::uuid) returning id;`, { uid: user.id })
  }
  const refresh = crypto.randomBytes(24).toString('base64url')
  await psql(
    `insert into auth.refresh_tokens (token, user_id, session_id) values (:'t', :'uid'::uuid, :'sid'::uuid);
     update auth.users set last_sign_in_at = now() where id = :'uid'::uuid;`,
    { t: refresh, uid: user.id, sid: sessionId },
  )
  const now = Math.floor(Date.now() / 1000)
  const exp = now + ACCESS_TTL
  const access = signJwt({
    aud: 'authenticated',
    exp,
    iat: now,
    iss: `${SUPABASE_URL}/auth/v1`,
    sub: user.id,
    email: user.email,
    phone: '',
    app_metadata: user.app_metadata,
    user_metadata: user.user_metadata,
    role: 'authenticated',
    aal: 'aal1',
    amr: [{ method: 'password', timestamp: now }],
    session_id: sessionId,
    is_anonymous: false,
  })
  const fresh = await getUserById(user.id)
  return {
    access_token: access,
    token_type: 'bearer',
    expires_in: ACCESS_TTL,
    expires_at: exp,
    refresh_token: refresh,
    user: publicUser(fresh),
  }
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------
function corsHeaders(req) {
  return {
    'Access-Control-Allow-Origin': req.headers.origin || '*',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD',
    'Access-Control-Allow-Headers':
      req.headers['access-control-request-headers'] ||
      'authorization, x-client-info, apikey, content-type, prefer, range, accept-profile, content-profile, x-supabase-api-version',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Profile, Range, X-Total-Count, Location, Preference-Applied, X-Supabase-Api-Version',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function send(req, res, status, body) {
  const headers = { ...corsHeaders(req) }
  if (body === undefined || status === 204) {
    res.writeHead(status, headers)
    return res.end()
  }
  headers['Content-Type'] = 'application/json'
  res.writeHead(status, headers)
  res.end(JSON.stringify(body))
}

const authErr = (req, res, status, code, msg) => send(req, res, status, { code: status, error_code: code, msg })

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function readJson(req) {
  const buf = await readBody(req)
  if (!buf.length) return {}
  try {
    return JSON.parse(buf.toString('utf8'))
  } catch {
    return null
  }
}

function bearer(req) {
  const h = req.headers.authorization || ''
  const m = /^Bearer\s+(.+)$/i.exec(h)
  return m ? m[1].trim() : null
}

// ---------------------------------------------------------------------------
// Auth (mini-GoTrue)
// ---------------------------------------------------------------------------
async function handleAuth(req, res, url) {
  const path = url.pathname.replace(/^\/auth\/v1/, '') || '/'

  if (path === '/health' || path === '/settings') {
    return send(req, res, 200, { name: 'mini-gotrue (e2e)', external: { email: true }, disable_signup: true })
  }

  if (path === '/token' && req.method === 'POST') {
    const grant = url.searchParams.get('grant_type')
    const body = await readJson(req)
    if (!body) return authErr(req, res, 400, 'bad_json', 'Could not parse request body as JSON')
    if (grant === 'password') {
      const user = body.email ? await getUserByEmail(String(body.email)) : null
      if (!user || !checkPassword(String(body.password ?? ''), user._password)) {
        return authErr(req, res, 400, 'invalid_credentials', 'Invalid login credentials')
      }
      if (!user.email_confirmed_at) return authErr(req, res, 400, 'email_not_confirmed', 'Email not confirmed')
      if (user._banned) return authErr(req, res, 400, 'user_banned', 'User is banned')
      return send(req, res, 200, await issueSession(user))
    }
    if (grant === 'refresh_token') {
      const row = await psqlJson(
        `select json_build_object('user_id', user_id, 'session_id', session_id, 'revoked', revoked)
           from auth.refresh_tokens where token = :'t';`,
        { t: String(body.refresh_token ?? '') },
      )
      if (!row || row.revoked) {
        return authErr(req, res, 400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found')
      }
      const user = await getUserById(row.user_id)
      if (!user) return authErr(req, res, 400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found')
      if (user._banned) return authErr(req, res, 400, 'user_banned', 'User is banned')
      await psql(`update auth.refresh_tokens set revoked = true where token = :'t';`, { t: String(body.refresh_token) })
      return send(req, res, 200, await issueSession(user, row.session_id))
    }
    return authErr(req, res, 400, 'unsupported_grant_type', 'Unsupported grant type')
  }

  if (path === '/signup') return authErr(req, res, 422, 'signup_disabled', 'Signups not allowed for this instance')

  // Endpoints com JWT de usuário
  if (path === '/user' || path === '/logout') {
    const claims = verifyJwt(bearer(req))
    if (!claims || !claims.sub) return authErr(req, res, 401, 'bad_jwt', 'invalid JWT: unable to parse or verify signature')
    const session = claims.session_id
      ? await psql(`select 1 from auth.sessions where id = :'sid'::uuid;`, { sid: claims.session_id })
      : ''
    if (path === '/logout' && req.method === 'POST') {
      const scope = url.searchParams.get('scope') || 'global'
      if (scope === 'global') {
        await psql(`delete from auth.sessions where user_id = :'uid'::uuid;`, { uid: claims.sub })
      } else if (claims.session_id) {
        await psql(`delete from auth.sessions where id = :'sid'::uuid;`, { sid: claims.session_id })
      }
      return send(req, res, 204)
    }
    if (!session) return authErr(req, res, 403, 'session_not_found', 'Session from session_id claim in JWT does not exist')
    const user = await getUserById(claims.sub)
    if (!user) return authErr(req, res, 403, 'user_not_found', 'User from sub claim in JWT does not exist')
    if (req.method === 'GET') return send(req, res, 200, publicUser(user))
    return authErr(req, res, 405, 'method_not_allowed', 'Method not allowed')
  }

  // Admin API (exige service_role)
  if (path.startsWith('/admin/users')) {
    const claims = verifyJwt(bearer(req))
    if (!claims || claims.role !== 'service_role') {
      return authErr(req, res, 403, 'not_admin', 'User not allowed')
    }
    const id = path.split('/')[3]
    if (id && !/^[0-9a-f-]{36}$/i.test(id)) return authErr(req, res, 404, 'user_not_found', 'User not found')

    if (!id && req.method === 'GET') {
      const page = Math.max(1, Number(url.searchParams.get('page') || 1))
      const per = Math.min(1000, Math.max(1, Number(url.searchParams.get('per_page') || 50)))
      const list = await psqlJson(
        `select coalesce(json_agg(x order by (x->>'created_at')), '[]'::json) from (
           ${USER_SELECT} order by u.created_at limit :per offset :off) s(x);`,
        { per, off: (page - 1) * per },
      )
      return send(req, res, 200, { aud: 'authenticated', users: (list || []).map(publicUser) })
    }

    if (!id && req.method === 'POST') {
      const body = await readJson(req)
      if (!body) return authErr(req, res, 400, 'bad_json', 'Could not parse request body as JSON')
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
      if (!email) return authErr(req, res, 400, 'validation_failed', 'Unable to validate email address: invalid format')
      if (body.password !== undefined && String(body.password).length < 6) {
        return authErr(req, res, 422, 'weak_password', 'Password should be at least 6 characters.')
      }
      if (await getUserByEmail(email)) {
        return authErr(req, res, 422, 'email_exists', 'A user with this email address has already been registered')
      }
      const app = { provider: 'email', providers: ['email'], ...(body.app_metadata || {}) }
      const banMs = body.ban_duration ? parseGoDuration(body.ban_duration) : 0
      const newId = await psql(
        `insert into auth.users (email, encrypted_password, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, banned_until)
         values (:'email', nullif(:'pwd', ''), case when :'confirm' = 'true' then now() end,
                 :'umeta'::jsonb, :'ameta'::jsonb, nullif(:'ban', '')::timestamptz)
         returning id;`,
        {
          email,
          pwd: body.password ? hashPassword(String(body.password)) : '',
          confirm: body.email_confirm ? 'true' : 'false',
          umeta: JSON.stringify(body.user_metadata || {}),
          ameta: JSON.stringify(app),
          ban: banMs ? new Date(Date.now() + banMs).toISOString() : '',
        },
      )
      return send(req, res, 200, publicUser(await getUserById(newId)))
    }

    if (!id) return authErr(req, res, 405, 'method_not_allowed', 'Method not allowed')
    const user = await getUserById(id)
    if (!user) return authErr(req, res, 404, 'user_not_found', 'User not found')

    if (req.method === 'GET') return send(req, res, 200, publicUser(user))

    if (req.method === 'DELETE') {
      await psql(`delete from auth.users where id = :'id'::uuid;`, { id })
      return send(req, res, 200, {})
    }

    if (req.method === 'PUT') {
      const body = await readJson(req)
      if (!body) return authErr(req, res, 400, 'bad_json', 'Could not parse request body as JSON')
      const sets = []
      const vars = { id }
      if (typeof body.email === 'string' && body.email.trim()) {
        const email = body.email.trim().toLowerCase()
        const other = await getUserByEmail(email)
        if (other && other.id !== id) {
          return authErr(req, res, 422, 'email_exists', 'A user with this email address has already been registered')
        }
        sets.push(`email = :'email'`)
        vars.email = email
      }
      if (body.password !== undefined) {
        if (String(body.password).length < 6) {
          return authErr(req, res, 422, 'weak_password', 'Password should be at least 6 characters.')
        }
        sets.push(`encrypted_password = :'pwd'`)
        vars.pwd = hashPassword(String(body.password))
      }
      if (body.user_metadata && typeof body.user_metadata === 'object') {
        sets.push(`raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || :'umeta'::jsonb`)
        vars.umeta = JSON.stringify(body.user_metadata)
      }
      if (body.app_metadata && typeof body.app_metadata === 'object') {
        sets.push(`raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || :'ameta'::jsonb`)
        vars.ameta = JSON.stringify(body.app_metadata)
      }
      if (body.email_confirm === true) sets.push(`email_confirmed_at = coalesce(email_confirmed_at, now())`)
      if (body.ban_duration !== undefined) {
        const ms = parseGoDuration(body.ban_duration)
        if (ms === null) return authErr(req, res, 400, 'validation_failed', 'invalid format for ban duration')
        sets.push(`banned_until = nullif(:'ban', '')::timestamptz`)
        vars.ban = ms ? new Date(Date.now() + ms).toISOString() : ''
      }
      if (sets.length) {
        sets.push('updated_at = now()')
        await psql(`update auth.users set ${sets.join(', ')} where id = :'id'::uuid;`, vars)
      }
      return send(req, res, 200, publicUser(await getUserById(id)))
    }
    return authErr(req, res, 405, 'method_not_allowed', 'Method not allowed')
  }

  return authErr(req, res, 404, 'not_found', 'Not found')
}

// ---------------------------------------------------------------------------
// Proxy
// ---------------------------------------------------------------------------
function proxy(req, res, port, path, extraHeaders = {}, ownCors = true) {
  const headers = { ...req.headers, ...extraHeaders, host: `127.0.0.1:${port}` }
  delete headers.origin
  const up = http.request({ host: '127.0.0.1', port, method: req.method, path, headers }, (upRes) => {
    // ownCors: o gateway responde CORS (REST). Senão, mantém o CORS do upstream
    // (Edge Functions tratam o próprio CORS, como no Supabase).
    const h = { ...upRes.headers }
    if (ownCors) {
      for (const k of Object.keys(h)) if (k.startsWith('access-control-')) delete h[k]
      Object.assign(h, corsHeaders(req))
    }
    res.writeHead(upRes.statusCode || 502, h)
    upRes.pipe(res)
  })
  up.on('error', (e) => {
    if (!res.headersSent) send(req, res, 502, { message: `Upstream indisponível: ${e.message}` })
    else res.end()
  })
  req.pipe(up)
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  if (LOG) console.log(req.method, url.pathname + url.search)
  try {
    if (req.method === 'OPTIONS' && !url.pathname.startsWith('/functions/v1/')) {
      return send(req, res, 200, 'ok')
    }
    if (url.pathname === '/health') return send(req, res, 200, { ok: true })

    if (url.pathname.startsWith('/rest/v1')) {
      // Só o schema public é exposto (como no Supabase padrão)
      for (const h of ['accept-profile', 'content-profile']) {
        if (req.headers[h] && req.headers[h] !== 'public') {
          return send(req, res, 406, { code: 'PGRST106', message: 'The schema must be one of the following: public' })
        }
      }
      const extra = {}
      if (!req.headers.authorization && req.headers.apikey) extra.authorization = `Bearer ${req.headers.apikey}`
      const p = url.pathname.replace(/^\/rest\/v1/, '') || '/'
      return proxy(req, res, PGRST_PORT, p + url.search, extra)
    }

    if (url.pathname.startsWith('/auth/v1')) return await handleAuth(req, res, url)

    if (url.pathname.startsWith('/functions/v1/')) {
      const name = url.pathname.split('/')[3]
      const port = FUNCTIONS[name]
      if (!port) return send(req, res, 404, { code: 'NOT_FOUND', message: 'Requested function was not found' })
      if (req.method !== 'OPTIONS' && FN_VERIFY_JWT[name] !== false) {
        // verify_jwt lido de supabase/config.toml (padrão do Supabase: true)
        const claims = verifyJwt(bearer(req))
        if (!claims) return send(req, res, 401, { code: 401, message: 'Invalid JWT' })
      }
      const rest = url.pathname.split('/').slice(4).join('/')
      return proxy(req, res, port, '/' + rest + url.search, {}, false)
    }

    return send(req, res, 404, { message: 'no Route matched with those values' })
  } catch (e) {
    console.error('[gateway] erro', e)
    if (!res.headersSent) send(req, res, 500, { code: 500, error_code: 'unexpected_failure', msg: String(e.message || e) })
  }
})

server.listen(GATEWAY_PORT, () => {
  console.log(`[gateway] ouvindo em ${SUPABASE_URL} (rest -> :${PGRST_PORT}, functions -> :${FN_PORT}, pg -> :${PG_PORT})`)
})
