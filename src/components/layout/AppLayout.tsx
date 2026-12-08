import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Bell, ChevronDown, LogOut, Menu, Search, X } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { cn } from '@/components/ui/cn'
import { IconButton } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { PageSpinner } from '@/components/ui/Spinner'
import { USER_ROLE_LABEL } from '@/lib/types'
import { Logo } from './Logo'
import { CompanySwitcher } from './CompanySwitcher'
import { NAV_SECTIONS, lastClientId, rememberClient, sectionForPath, type NavItem, type NavSection } from './nav'

function initials(name?: string | null) {
  if (!name) return 'U'
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || 'U'
}

/** Resolve ':id' das rotas de cliente usando o id da URL ou o último cliente aberto. */
function resolveItem(item: NavItem, clientId: string | null): { to: string | null } {
  if (!item.to.includes(':id')) return { to: item.to }
  return { to: clientId ? item.to.replace(':id', clientId) : null }
}

function useVisibleSections(): NavSection[] {
  const { isAdmin } = useAuth()
  return useMemo(() => NAV_SECTIONS.filter((s) => !s.adminOnly || isAdmin), [isAdmin])
}

/**
 * Layout principal (tema escuro FinPoint): moldura arredondada, topbar com logo,
 * abas principais em pílula (ativa = branca), sub-abas da seção, botões redondos e menu do usuário.
 * No mobile (< lg) as abas viram um drawer.
 */
export function AppLayout() {
  const { profile, company, session, signOut, isAdmin } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const sections = useVisibleSections()
  const current = sectionForPath(location.pathname)
  const [drawer, setDrawer] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)

  const routeClientId = /^\/cliente\/([^/]+)\//.exec(location.pathname)?.[1] ?? null
  const clientId = routeClientId ?? lastClientId()
  useEffect(() => {
    if (routeClientId) rememberClient(routeClientId)
  }, [routeClientId])

  useEffect(() => setDrawer(false), [location.pathname])

  const name = profile?.full_name || profile?.email || session?.user.email || 'Usuário'
  const subtitle = isAdmin ? 'Administrador' : company?.name ?? (profile ? USER_ROLE_LABEL[profile.role] : '')

  async function handleSignOut() {
    await signOut()
    navigate('/login', { replace: true })
  }

  return (
    <div className="min-h-screen bg-canvas lg:p-4">
      <div className="flex min-h-screen flex-col bg-frame p-3 sm:p-4 lg:min-h-[calc(100vh-2rem)] lg:rounded-frame lg:border lg:border-edge lg:p-6">
        {/* Topbar */}
        <header className="flex items-center gap-3">
          <IconButton
            className="lg:hidden"
            label="Abrir menu"
            icon={<Menu size={18} />}
            onClick={() => setDrawer(true)}
          />
          <Link to={isAdmin ? '/admin/empresas' : '/empresa'} aria-label="Início">
            <Logo className="hidden sm:inline-flex" />
            <Logo compact className="sm:hidden" />
          </Link>

          <nav className="hidden items-center gap-1 rounded-full border border-edge bg-card p-1 lg:flex" aria-label="Seções">
            {sections.map((s) => {
              const active = current?.key === s.key
              return (
                <NavLink
                  key={s.key}
                  to={s.to}
                  className={cn(
                    'inline-flex h-9 items-center rounded-full px-5 text-sm font-medium transition-colors',
                    active ? 'bg-white text-ink' : 'text-fg/80 hover:text-white',
                  )}
                >
                  {s.label}
                </NavLink>
              )
            })}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {isAdmin && <CompanySwitcher className="hidden lg:block" />}
            <IconButton label="Buscar página" icon={<Search size={17} />} onClick={() => setSearchOpen(true)} />
            <NotificationsButton />
            <UserMenu name={name} subtitle={subtitle} onSignOut={handleSignOut} />
          </div>
        </header>

        {/* Sub-abas */}
        {current && (
          <nav
            aria-label={`Páginas de ${current.label}`}
            className="scrollbar-none -mx-1 mt-4 flex items-center gap-2 overflow-x-auto px-1 pb-1"
          >
            {current.items.map((item) => {
              const { to } = resolveItem(item, clientId)
              const Icon = item.icon
              const base =
                'inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-4 text-[13px] font-medium transition-colors'
              if (!to) {
                return (
                  <span
                    key={item.to}
                    title="Selecione um cliente na lista"
                    className={cn(base, 'cursor-not-allowed border-line text-muted/50')}
                  >
                    <Icon size={15} />
                    {item.label}
                  </span>
                )
              }
              return (
                <NavLink
                  key={item.to}
                  to={to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      base,
                      isActive
                        ? 'border-white/0 bg-white/10 text-white'
                        : 'border-edge text-muted hover:border-white/20 hover:text-fg',
                    )
                  }
                >
                  <Icon size={15} />
                  {item.label}
                </NavLink>
              )
            })}
          </nav>
        )}

        <main className="mt-5 flex-1">
          <Suspense fallback={<PageSpinner />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {drawer && (
        <MobileDrawer
          sections={sections}
          clientId={clientId}
          name={name}
          subtitle={subtitle}
          onClose={() => setDrawer(false)}
          onSignOut={handleSignOut}
        />
      )}
      <QuickSearch open={searchOpen} onClose={() => setSearchOpen(false)} sections={sections} clientId={clientId} />
    </div>
  )
}

function useClickOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])
  return ref
}

function NotificationsButton() {
  const [open, setOpen] = useState(false)
  const ref = useClickOutside(open, () => setOpen(false))
  return (
    <div ref={ref} className="relative">
      <IconButton label="Notificações" icon={<Bell size={17} />} onClick={() => setOpen((o) => !o)} />
      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-72 rounded-[18px] border border-edge bg-canvas p-2 shadow-pop animate-pop-in">
          <p className="px-3 pb-1 pt-2 text-xs font-medium text-muted">Atalhos</p>
          <Link
            to="/empresa/contas-pagar?status=vencido"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-hover"
          >
            <span className="h-2 w-2 rounded-full bg-negative" /> Contas a pagar vencidas
          </Link>
          <Link
            to="/empresa/contas-receber?status=vencido"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm hover:bg-hover"
          >
            <span className="h-2 w-2 rounded-full bg-yellow" /> Contas a receber vencidas
          </Link>
        </div>
      )}
    </div>
  )
}

function UserMenu({ name, subtitle, onSignOut }: { name: string; subtitle: string; onSignOut: () => void }) {
  const [open, setOpen] = useState(false)
  const ref = useClickOutside(open, () => setOpen(false))
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 items-center gap-2 rounded-full border border-edge bg-card p-1 pr-3 transition-colors hover:bg-hover"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Menu do usuário: ${name}`}
      >
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-orange to-yellow text-xs font-bold text-ink">
          {initials(name)}
        </span>
        <span className="hidden max-w-[160px] text-left md:block">
          <span className="block truncate text-[13px] font-medium leading-tight text-fg">{name}</span>
          {subtitle && <span className="block truncate text-[11px] leading-tight text-muted">{subtitle}</span>}
        </span>
        <ChevronDown size={15} className="text-muted" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full z-40 mt-2 w-60 rounded-[18px] border border-edge bg-canvas p-2 shadow-pop animate-pop-in"
        >
          <div className="px-3 py-2">
            <p className="truncate text-sm font-medium text-fg">{name}</p>
            {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
          </div>
          <div className="my-1 h-px bg-edge" />
          <button
            role="menuitem"
            onClick={onSignOut}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm text-negative hover:bg-hover"
          >
            <LogOut size={16} /> Sair
          </button>
        </div>
      )}
    </div>
  )
}

function MobileDrawer({
  sections,
  clientId,
  name,
  subtitle,
  onClose,
  onSignOut,
}: {
  sections: NavSection[]
  clientId: string | null
  name: string
  subtitle: string
  onClose: () => void
  onSignOut: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm animate-fade-in" onClick={onClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Menu de navegação"
        className="absolute inset-y-0 left-0 flex w-[290px] max-w-[85vw] flex-col gap-4 overflow-y-auto border-r border-edge bg-frame p-4 animate-slide-in">
        <div className="flex items-center justify-between">
          <Logo />
          <IconButton label="Fechar menu" icon={<X size={18} />} onClick={onClose} />
        </div>
        <CompanySwitcher variant="drawer" />
        {sections.map((s) => (
          <div key={s.key}>
            <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted">{s.label}</p>
            <div className="flex flex-col gap-1">
              {s.items.map((item) => {
                const { to } = resolveItem(item, clientId)
                const Icon = item.icon
                if (!to)
                  return (
                    <span key={item.to} className="flex items-center gap-3 rounded-full px-4 py-2.5 text-sm text-muted/50">
                      <Icon size={17} /> {item.label}
                    </span>
                  )
                return (
                  <NavLink
                    key={item.to}
                    to={to}
                    end={item.end}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-medium transition-colors',
                        isActive ? 'bg-white text-ink' : 'text-fg/80 hover:bg-hover',
                      )
                    }
                  >
                    <Icon size={17} /> {item.label}
                  </NavLink>
                )
              })}
            </div>
          </div>
        ))}
        <div className="mt-auto rounded-sub bg-subtle p-3">
          <p className="truncate text-sm font-medium">{name}</p>
          {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
          <button onClick={onSignOut} className="mt-3 flex items-center gap-2 text-sm text-negative">
            <LogOut size={15} /> Sair
          </button>
        </div>
      </aside>
    </div>
  )
}

function QuickSearch({
  open,
  onClose,
  sections,
  clientId,
}: {
  open: boolean
  onClose: () => void
  sections: NavSection[]
  clientId: string | null
}) {
  const [q, setQ] = useState('')
  const navigate = useNavigate()
  const items = sections.flatMap((s) =>
    s.items
      .map((i) => ({ ...i, section: s.label, to: resolveItem(i, clientId).to }))
      .filter((i): i is typeof i & { to: string } => !!i.to),
  )
  const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const filtered = items.filter((i) => norm(`${i.section} ${i.label}`).includes(norm(q)))
  function go(to: string) {
    onClose()
    setQ('')
    navigate(to)
  }
  return (
    <Modal open={open} onClose={onClose} title="Ir para..." size="sm">
      <input
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && filtered[0] && go(filtered[0].to)}
        placeholder="Buscar página"
        className="mb-3 h-11 w-full rounded-field border border-edge bg-subtle px-4 text-sm text-fg placeholder:text-muted focus:border-orange focus:outline-none"
      />
      <ul className="flex flex-col gap-1">
        {filtered.map((i) => (
          <li key={i.to}>
            <button
              onClick={() => go(i.to)}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-hover"
            >
              <i.icon size={16} className="text-muted" />
              <span className="flex-1">{i.label}</span>
              <span className="text-xs text-muted">{i.section}</span>
            </button>
          </li>
        ))}
        {filtered.length === 0 && <li className="px-3 py-4 text-sm text-muted">Nenhuma página encontrada.</li>}
      </ul>
    </Modal>
  )
}
