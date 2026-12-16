import { lazy } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/contexts/AuthContext'
import { ToastProvider } from '@/components/ui/Toast'
import { PageSpinner } from '@/components/ui/Spinner'
import { AppLayout } from '@/components/layout/AppLayout'
import { ProtectedRoute } from '@/components/layout/ProtectedRoute'
import Login from '@/pages/auth/Login'
import NotFound from '@/pages/NotFound'

// Code-splitting: cada página é carregada sob demanda (recharts etc. fora do bundle inicial)
const Dashboard = lazy(() => import('@/pages/empresa/Dashboard'))
const RankingFornecedores = lazy(() => import('@/pages/cadastros/RankingFornecedores'))
const ContasPagar = lazy(() => import('@/pages/empresa/ContasPagar'))
const ContasReceber = lazy(() => import('@/pages/empresa/ContasReceber'))
const FluxoCaixa = lazy(() => import('@/pages/empresa/FluxoCaixa'))
const DRE = lazy(() => import('@/pages/empresa/DRE'))
const Comparativo = lazy(() => import('@/pages/empresa/Comparativo'))
const Conciliacao = lazy(() => import('@/pages/empresa/Conciliacao'))
const Clientes = lazy(() => import('@/pages/cliente/Clientes'))
const CaixaCliente = lazy(() => import('@/pages/cliente/CaixaCliente'))
const Orcamento = lazy(() => import('@/pages/cliente/Orcamento'))
const ArquivoObras = lazy(() => import('@/pages/cliente/Arquivo'))
const CadastroClientes = lazy(() => import('@/pages/cadastros/Clientes'))
const Colaboradores = lazy(() => import('@/pages/cadastros/Colaboradores'))
const Prestadores = lazy(() => import('@/pages/cadastros/Prestadores'))
const Fornecedores = lazy(() => import('@/pages/cadastros/Fornecedores'))
const Configuracoes = lazy(() => import('@/pages/cadastros/Configuracoes'))
const Bancos = lazy(() => import('@/pages/cadastros/Bancos'))
const Empresas = lazy(() => import('@/pages/admin/Empresas'))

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
        {/* rotas de dados: exigem empresa ativa (admin: a selecionada no topo) */}
        <Route
          element={
            <ProtectedRoute requireCompany>
              <Outlet />
            </ProtectedRoute>
          }
        >
          <Route path="/empresa" element={<Dashboard />} />
          <Route path="/empresa/contas-pagar" element={<ContasPagar />} />
          <Route path="/empresa/contas-receber" element={<ContasReceber />} />
          <Route path="/empresa/fluxo-caixa" element={<FluxoCaixa />} />
          <Route path="/empresa/dre" element={<DRE />} />
          <Route path="/empresa/comparativo" element={<Comparativo />} />
          <Route path="/empresa/conciliacao" element={<Conciliacao />} />
          <Route path="/cliente" element={<Clientes />} />
          <Route path="/cliente/:id/caixa" element={<CaixaCliente />} />
          <Route path="/cliente/:id/orcamento" element={<Orcamento />} />
          <Route path="/cliente/arquivo" element={<ArquivoObras />} />
          <Route path="/cadastros" element={<Navigate to="/cadastros/clientes" replace />} />
          <Route path="/cadastros/clientes" element={<CadastroClientes />} />
          <Route path="/cadastros/colaboradores" element={<Colaboradores />} />
          <Route path="/cadastros/prestadores" element={<Prestadores />} />
          <Route path="/cadastros/fornecedores" element={<Fornecedores />} />
          <Route path="/cadastros/ranking-fornecedores" element={<RankingFornecedores />} />
          <Route path="/cadastros/bancos" element={<Bancos />} />
          <Route path="/cadastros/configuracoes" element={<Configuracoes />} />
        </Route>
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
