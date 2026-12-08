import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { ToastProvider } from '@/components/ui/Toast'
import { PageSpinner } from '@/components/ui/Spinner'
import { AppLayout } from '@/components/layout/AppLayout'
import { ProtectedRoute } from '@/components/layout/ProtectedRoute'
import Login from '@/pages/auth/Login'
import Dashboard from '@/pages/empresa/Dashboard'
import ContasPagar from '@/pages/empresa/ContasPagar'
import ContasReceber from '@/pages/empresa/ContasReceber'
import FluxoCaixa from '@/pages/empresa/FluxoCaixa'
import DRE from '@/pages/empresa/DRE'
import Comparativo from '@/pages/empresa/Comparativo'
import Clientes from '@/pages/cliente/Clientes'
import CaixaCliente from '@/pages/cliente/CaixaCliente'
import Orcamento from '@/pages/cliente/Orcamento'
import Empresas from '@/pages/admin/Empresas'
import NotFound from '@/pages/NotFound'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 },
  },
})

/** "/" -> admin vai para /admin/empresas, demais para /empresa. */
function HomeRedirect() {
  const { session, loading, isAdmin } = useAuth()
  if (loading) return <PageSpinner />
  if (!session) return <Navigate to="/login" replace />
  return <Navigate to={isAdmin ? '/admin/empresas' : '/empresa'} replace />
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/" element={<HomeRedirect />} />
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/empresa" element={<Dashboard />} />
        <Route path="/empresa/contas-pagar" element={<ContasPagar />} />
        <Route path="/empresa/contas-receber" element={<ContasReceber />} />
        <Route path="/empresa/fluxo-caixa" element={<FluxoCaixa />} />
        <Route path="/empresa/dre" element={<DRE />} />
        <Route path="/empresa/comparativo" element={<Comparativo />} />
        <Route path="/cliente" element={<Clientes />} />
        <Route path="/cliente/:id/caixa" element={<CaixaCliente />} />
        <Route path="/cliente/:id/orcamento" element={<Orcamento />} />
        <Route
          path="/admin/empresas"
          element={
            <ProtectedRoute adminOnly>
              <Empresas />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AuthProvider>
            <AppRoutes />
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}
