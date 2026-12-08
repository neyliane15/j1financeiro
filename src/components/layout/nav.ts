import {
  ArrowLeftRight,
  BarChart3,
  Building2,
  FileSpreadsheet,
  HandCoins,
  LayoutGrid,
  ReceiptText,
  Scale,
  Users,
  Wallet,
  ClipboardList,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  label: string
  /** caminho; pode conter ':id' (rotas de cliente) */
  to: string
  icon: LucideIcon
  /** match exato (default false) */
  end?: boolean
}

export interface NavSection {
  key: 'empresa' | 'cliente' | 'admin'
  label: string
  /** rota principal da seção */
  to: string
  icon: LucideIcon
  adminOnly?: boolean
  items: NavItem[]
}

export const NAV_SECTIONS: NavSection[] = [
  {
    key: 'empresa',
    label: 'Empresa',
    to: '/empresa',
    icon: Building2,
    items: [
      { label: 'Visão geral', to: '/empresa', icon: LayoutGrid, end: true },
      { label: 'Contas a Pagar', to: '/empresa/contas-pagar', icon: ReceiptText },
      { label: 'Contas a Receber', to: '/empresa/contas-receber', icon: HandCoins },
      { label: 'Fluxo de Caixa', to: '/empresa/fluxo-caixa', icon: ArrowLeftRight },
      { label: 'DRE', to: '/empresa/dre', icon: FileSpreadsheet },
      { label: 'DRE x Caixa', to: '/empresa/comparativo', icon: Scale },
    ],
  },
  {
    key: 'cliente',
    label: 'Cliente',
    to: '/cliente',
    icon: Users,
    items: [
      { label: 'Clientes', to: '/cliente', icon: Users, end: true },
      { label: 'Caixa do Cliente', to: '/cliente/:id/caixa', icon: Wallet },
      { label: 'Orçamento', to: '/cliente/:id/orcamento', icon: ClipboardList },
    ],
  },
  {
    key: 'admin',
    label: 'Admin',
    to: '/admin/empresas',
    icon: BarChart3,
    adminOnly: true,
    items: [{ label: 'Empresas & Usuários', to: '/admin/empresas', icon: Building2 }],
  },
]

export function sectionForPath(pathname: string): NavSection | undefined {
  return NAV_SECTIONS.find((s) => pathname === s.to || pathname.startsWith(`/${s.key}`))
}

const LAST_CLIENT_KEY = 'j1:lastClientId'

/** Guarda o último cliente aberto (usado pelas sub-abas Caixa/Orçamento). */
export function rememberClient(id: string) {
  try {
    localStorage.setItem(LAST_CLIENT_KEY, id)
  } catch {
    /* ignore */
  }
}

export function lastClientId(): string | null {
  try {
    return localStorage.getItem(LAST_CLIENT_KEY)
  } catch {
    return null
  }
}

/** Esquece o último cliente (ex.: o admin trocou de empresa). */
export function forgetClient() {
  try {
    localStorage.removeItem(LAST_CLIENT_KEY)
  } catch {
    /* ignore */
  }
}
