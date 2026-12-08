import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Eye, EyeOff, Lock, Mail } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { isSupabaseConfigured } from '@/lib/supabase'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Gauge } from '@/components/ui/Gauge'
import { Badge } from '@/components/ui/Badge'
import { StatLabel } from '@/components/ui/Card'
import { PageSpinner } from '@/components/ui/Spinner'
import { Logo } from '@/components/layout/Logo'

/* Série decorativa do gráfico de área */
const SERIES = [22, 24, 23, 27, 26, 30, 29, 34, 33, 41, 38, 52, 47, 60, 55, 49, 44, 46, 43, 48, 51, 56, 54, 62]

function DecorChart() {
  const w = 520
  const h = 170
  const max = Math.max(...SERIES) * 1.1
  const step = w / (SERIES.length - 1)
  const pts = SERIES.map((v, i) => [i * step, h - (v / max) * h] as const)
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const area = `${line} L${w},${h} L0,${h} Z`
  const [hx, hy] = pts[13]
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-full w-full" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <pattern id="login-hatch" patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(255,255,255,.18)" strokeWidth="2" />
        </pattern>
        <linearGradient id="login-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFC72C" stopOpacity=".45" />
          <stop offset="100%" stopColor="#FFC72C" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#login-hatch)" />
      <path d={area} fill="url(#login-area)" />
      <path d={line} fill="none" stroke="#FFC72C" strokeWidth="2.5" strokeLinejoin="round" />
      <line x1={hx} x2={hx} y1="0" y2={h} stroke="rgba(255,255,255,.35)" strokeDasharray="3 4" />
      <circle cx={hx} cy={hy} r="6" fill="#fff" />
    </svg>
  )
}

function ShowcasePanel() {
  return (
    <div className="relative hidden flex-col overflow-hidden rounded-frame border border-edge bg-frame p-8 lg:flex xl:p-10">
      <div className="pointer-events-none absolute -right-32 -top-32 h-80 w-80 rounded-full bg-orange/20 blur-3xl" />
      <Logo className="self-start" />
      <div className="mt-10 max-w-md">
        <h2 className="text-4xl font-semibold leading-[1.1] tracking-tight">
          Finanças da empresa e das obras, <span className="text-orange">num só lugar.</span>
        </h2>
        <p className="mt-4 text-muted">
          Contas a pagar e receber, fluxo de caixa, DRE e o caixa de cada cliente — com orçamento que abate o saldo
          automaticamente.
        </p>
      </div>

      <div className="mt-auto grid grid-cols-5 gap-4 pt-10">
        {/* Card laranja */}
        <div className="col-span-3 flex flex-col rounded-card bg-orange p-5">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs text-white/80">Saldo em caixa</p>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-[28px] font-semibold tabular-nums">R$ 54.815,25</span>
                <Badge variant="down" icon={<ArrowDownLeft size={12} strokeWidth={2.5} />}>
                  2,4%
                </Badge>
              </div>
            </div>
            <div className="flex gap-1 text-[11px] text-white/70">
              <span>3M</span>
              <span className="rounded-full bg-white/20 px-1.5 text-white">6M</span>
              <span>1A</span>
            </div>
          </div>
          <div className="mt-4 h-36">
            <DecorChart />
          </div>
        </div>

        {/* Gauge */}
        <div className="col-span-2 flex flex-col rounded-card border border-line bg-card p-5">
          <p className="text-sm text-muted">Margem líquida</p>
          <div className="mt-auto flex justify-center">
            <Gauge value={72} suffix="%" size={190} thickness={22} caption="↗ 4 p.p. vs mês anterior" />
          </div>
        </div>

        {/* Mini KPIs */}
        <div className="col-span-5 grid grid-cols-4 gap-3 rounded-card border border-line bg-card p-4">
          {[
            { l: 'A receber', v: 'R$ 4.815,25', t: 'green' as const },
            { l: 'A pagar', v: 'R$ 2.145,15', t: 'orange' as const },
            { l: 'Obras ativas', v: '12', t: 'yellow' as const },
            { l: 'Resultado', v: 'R$ 1.215,49', t: 'green' as const },
          ].map((k) => (
            <div key={k.l} className="rounded-sub bg-subtle p-3">
              <StatLabel tone={k.t}>{k.l}</StatLabel>
              <p className="mt-2 text-[15px] font-semibold tabular-nums">{k.v}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function Login() {
  const { session, profile, loading, isAdmin, signIn } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPwd, setShowPwd] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (loading) return <PageSpinner />
  if (session && profile && !submitting) {
    const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname
    const target = from && from !== '/login' && (isAdmin || !from.startsWith('/admin')) ? from : isAdmin ? '/admin/empresas' : '/empresa'
    return <Navigate to={target} replace />
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!email || !password) {
      setError('Informe e-mail e senha.')
      return
    }
    setSubmitting(true)
    const res = await signIn(email, password)
    setSubmitting(false)
    if (res.error) {
      setError(res.error)
      return
    }
    navigate(res.profile?.role === 'admin' ? '/admin/empresas' : '/empresa', { replace: true })
  }

  return (
    <div className="grid min-h-screen bg-canvas p-3 sm:p-4 lg:grid-cols-[1.15fr_1fr] lg:gap-4">
      <ShowcasePanel />

      <div className="flex items-center justify-center rounded-frame border border-edge bg-frame px-5 py-10 sm:px-10">
        <div className="w-full max-w-sm">
          <Logo className="mb-10 lg:hidden" />
          <h1 className="text-3xl font-semibold tracking-tight">Entrar</h1>
          <p className="mt-2 text-sm text-muted">Acesse com o e-mail e a senha fornecidos pelo administrador.</p>

          {!isSupabaseConfigured && (
            <div className="mt-6 flex gap-3 rounded-sub border border-yellow/30 bg-yellow-soft p-4 text-sm text-yellow">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">Supabase não configurado</p>
                <p className="mt-1 text-yellow/80">
                  Crie o arquivo <code className="rounded bg-black/30 px-1">.env</code> com{' '}
                  <code className="rounded bg-black/30 px-1">VITE_SUPABASE_URL</code> e{' '}
                  <code className="rounded bg-black/30 px-1">VITE_SUPABASE_ANON_KEY</code> (veja{' '}
                  <code className="rounded bg-black/30 px-1">.env.example</code>) e reinicie o servidor.
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-4" noValidate>
            <Input
              label="E-mail"
              type="email"
              autoComplete="email"
              placeholder="voce@empresa.com.br"
              leftIcon={<Mail size={16} />}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={!isSupabaseConfigured}
            />
            <div className="relative">
              <Input
                label="Senha"
                type={showPwd ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="••••••••"
                leftIcon={<Lock size={16} />}
                className="pr-11"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={!isSupabaseConfigured}
              />
              <button
                type="button"
                onClick={() => setShowPwd((s) => !s)}
                aria-label={showPwd ? 'Ocultar senha' : 'Mostrar senha'}
                className="absolute bottom-0 right-1 flex h-11 w-10 items-center justify-center text-muted hover:text-fg"
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>

            {error && (
              <p role="alert" className="rounded-field bg-negative-soft px-4 py-3 text-sm text-negative">
                {error}
              </p>
            )}

            <Button
              type="submit"
              size="lg"
              fullWidth
              loading={submitting}
              disabled={!isSupabaseConfigured}
              className="mt-2"
            >
              Entrar <ArrowUpRight size={18} />
            </Button>
          </form>

          <p className="mt-10 text-center text-xs text-muted">© {new Date().getFullYear()} J1 Financeiro</p>
        </div>
      </div>
    </div>
  )
}
