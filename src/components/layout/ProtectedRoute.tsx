import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { Building2, ShieldAlert } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { PageSpinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/Button'
import { Logo } from './Logo'

export interface ProtectedRouteProps {
  children: ReactNode
  /** exige role admin */
  adminOnly?: boolean
}

function Blocked({ icon, title, message }: { icon: ReactNode; title: string; message: string }) {
  const { signOut } = useAuth()
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 bg-canvas p-6 text-center">
      <Logo />
      <div className="max-w-md rounded-card border border-line bg-card p-8">
        <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-edge text-orange">
          {icon}
        </span>
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="mt-2 text-sm text-muted">{message}</p>
        <Button variant="outline" className="mt-6" onClick={() => void signOut()}>
          Sair
        </Button>
      </div>
    </div>
  )
}

/**
 * Exige sessão. `adminOnly` exige role admin (senão redireciona para /empresa).
 * Usuário sem empresa (e não admin), inativo ou de empresa inativa vê mensagem.
 */
export function ProtectedRoute({ children, adminOnly }: ProtectedRouteProps) {
  const { session, profile, company, loading, isAdmin } = useAuth()
  const location = useLocation()

  if (loading) return <PageSpinner />
  if (!session) return <Navigate to="/login" replace state={{ from: location }} />
  if (session && !profile) {
    return (
      <Blocked
        icon={<ShieldAlert size={24} />}
        title="Perfil não encontrado"
        message="Seu usuário não possui um perfil cadastrado. Fale com o administrador do sistema."
      />
    )
  }
  if (adminOnly && !isAdmin) return <Navigate to="/empresa" replace />
  if (!isAdmin) {
    if (profile && !profile.active)
      return (
        <Blocked
          icon={<ShieldAlert size={24} />}
          title="Usuário inativo"
          message="Seu acesso está desativado. Fale com o administrador."
        />
      )
    // empresa inativa: o RLS deixa de retornar a empresa (current_company_id() = null),
    // então profile.company_id preenchido + company null => empresa inativa
    if (profile?.company_id && !company)
      return (
        <Blocked
          icon={<Building2 size={24} />}
          title="Empresa inativa"
          message="O acesso desta empresa está desativado. Fale com o administrador do sistema."
        />
      )
    if (!profile?.company_id || !company)
      return (
        <Blocked
          icon={<Building2 size={24} />}
          title="Sem empresa vinculada"
          message="Seu usuário ainda não está vinculado a uma empresa. Fale com o administrador do sistema."
        />
      )
    if (!company.active)
      return (
        <Blocked
          icon={<Building2 size={24} />}
          title="Empresa inativa"
          message="O acesso desta empresa está desativado. Fale com o administrador do sistema."
        />
      )
  }
  return <>{children}</>
}
