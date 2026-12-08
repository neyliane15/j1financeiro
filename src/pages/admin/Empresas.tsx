import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import {
  Building2,
  ChevronDown,
  LineChart,
  Mail,
  Pencil,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  KpiCard,
  PageHeader,
  PageSpinner,
  Switch,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  useToast,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { QueryError } from '@/components/cliente/QueryError'
import { SegmentedControl } from '@/components/cliente/SegmentedControl'
import { initials, matchesSearch } from '@/components/cliente/utils'
import { adminKeys, adminUsers, useAdminCompanies, useAdminUsers } from '@/components/admin/api'
import { CompanyEditModal } from '@/components/admin/CompanyEditModal'
import { CreateUserModal } from '@/components/admin/CreateUserModal'
import { CredentialsModal, type Credentials } from '@/components/admin/CredentialsModal'
import { DeleteCompanyModal } from '@/components/admin/DeleteCompanyModal'
import { EditUserModal } from '@/components/admin/EditUserModal'
import { useAuth } from '@/contexts/AuthContext'
import { formatDate } from '@/lib/format'
import { getErrorMessage } from '@/lib/supabase'
import { USER_ROLE_LABEL, type AdminUserListItem, type Company } from '@/lib/types'

type StatusFilter = 'todas' | 'ativas' | 'inativas'

export default function Empresas() {
  const toast = useToast()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { setActiveCompany } = useAuth()
  const companies = useAdminCompanies()
  const users = useAdminUsers()

  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<StatusFilter>('todas')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const [createFor, setCreateFor] = useState<{ open: boolean; company: Company | null }>({ open: false, company: null })
  const [credentials, setCredentials] = useState<Credentials | null>(null)
  const [editingUser, setEditingUser] = useState<AdminUserListItem | null>(null)
  const [deletingUser, setDeletingUser] = useState<AdminUserListItem | null>(null)
  const [editingCompany, setEditingCompany] = useState<Company | null>(null)
  const [toggling, setToggling] = useState<Company | null>(null)
  const [deletingCompany, setDeletingCompany] = useState<Company | null>(null)
  const [busy, setBusy] = useState(false)

  const usersByCompany = useMemo(() => {
    const map = new Map<string, AdminUserListItem[]>()
    for (const u of users.data ?? []) {
      if (!u.company_id) continue
      const list = map.get(u.company_id) ?? []
      list.push(u)
      map.set(u.company_id, list)
    }
    for (const list of map.values()) list.sort((a, b) => (a.full_name ?? '').localeCompare(b.full_name ?? '', 'pt-BR'))
    return map
  }, [users.data])

  const systemAdmins = useMemo(() => (users.data ?? []).filter((u) => !u.company_id), [users.data])

  const list = useMemo(() => companies.data ?? [], [companies.data])
  const filtered = useMemo(
    () =>
      list.filter((c) => {
        if (status === 'ativas' && !c.active) return false
        if (status === 'inativas' && c.active) return false
        const companyUsers = usersByCompany.get(c.id) ?? []
        return matchesSearch(
          search,
          c.name,
          c.document,
          c.email,
          c.phone,
          ...companyUsers.flatMap((u) => [u.full_name, u.email]),
        )
      }),
    [list, status, search, usersByCompany],
  )

  const kpis = {
    total: list.length,
    ativas: list.filter((c) => c.active).length,
    users: (users.data ?? []).length,
    usersAtivos: (users.data ?? []).filter((u) => u.active).length,
  }

  async function invalidateAll() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: adminKeys.companies }),
      qc.invalidateQueries({ queryKey: adminKeys.users }),
      qc.invalidateQueries({ queryKey: ['companies'] }),
    ])
  }

  function toggleExpand(id: string) {
    setExpanded((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  async function confirmToggle() {
    if (!toggling) return
    setBusy(true)
    try {
      await adminUsers({ action: 'set_company_active', company_id: toggling.id, active: !toggling.active })
      await invalidateAll()
      toast.success(toggling.active ? 'Empresa desativada.' : 'Empresa ativada.')
      setToggling(null)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function confirmDeleteUser() {
    if (!deletingUser) return
    setBusy(true)
    try {
      await adminUsers({ action: 'delete_user', user_id: deletingUser.id })
      await qc.invalidateQueries({ queryKey: adminKeys.users })
      toast.success('Usuário excluído.')
      setDeletingUser(null)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function confirmDeleteCompany() {
    if (!deletingCompany) return
    setBusy(true)
    try {
      await adminUsers({ action: 'delete_company', company_id: deletingCompany.id })
      await invalidateAll()
      toast.success('Empresa excluída.')
      setDeletingCompany(null)
    } catch (err) {
      toast.error(getErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const companyName = (id: string | null) => list.find((c) => c.id === id)?.name ?? null

  return (
    <div>
      <PageHeader
        title="Empresas & Usuários"
        subtitle="Cadastro de empresas clientes do sistema e seus acessos"
        actions={
          <Button icon={<Plus size={16} />} onClick={() => setCreateFor({ open: true, company: null })}>
            Nova empresa
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard
          variant="accent"
          title="Empresas"
          value={String(kpis.total)}
          icon={<Building2 size={17} />}
          loading={companies.isLoading}
          hint={`${kpis.total - kpis.ativas} inativa(s)`}
        />
        <KpiCard
          title="Empresas ativas"
          value={String(kpis.ativas)}
          loading={companies.isLoading}
          hint={kpis.total ? `${Math.round((kpis.ativas / kpis.total) * 100)}% do total` : 'Nenhuma empresa'}
        />
        <KpiCard
          title="Usuários"
          value={String(kpis.users)}
          icon={<Users size={17} />}
          loading={users.isLoading}
          hint={users.isError ? 'Não foi possível carregar os usuários' : `${kpis.usersAtivos} ativo(s)`}
        />
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Input
          aria-label="Buscar empresa ou usuário"
          placeholder="Buscar empresa, CNPJ ou usuário..."
          leftIcon={<Search size={16} />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          containerClassName="w-full sm:max-w-sm"
          className="rounded-full"
        />
        <SegmentedControl<StatusFilter>
          label="Filtrar empresas"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'todas', label: 'Todas' },
            { value: 'ativas', label: 'Ativas' },
            { value: 'inativas', label: 'Inativas' },
          ]}
        />
      </div>

      {users.isError && (
        <Card className="mt-4 border-negative/40">
          <QueryError
            title="Não foi possível carregar os usuários"
            error={users.error}
            onRetry={() => void users.refetch()}
          />
        </Card>
      )}

      <div className="mt-4 space-y-3">
        {companies.isLoading ? (
          <PageSpinner />
        ) : companies.isError ? (
          <Card>
            <QueryError error={companies.error} onRetry={() => void companies.refetch()} />
          </Card>
        ) : list.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Building2 size={22} />}
              title="Nenhuma empresa cadastrada"
              description="Crie a primeira empresa e o usuário que terá acesso a ela."
              action={
                <Button icon={<Plus size={16} />} onClick={() => setCreateFor({ open: true, company: null })}>
                  Nova empresa
                </Button>
              }
            />
          </Card>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState icon={<Search size={22} />} title="Nenhuma empresa encontrada" description="Ajuste a busca ou o filtro." />
          </Card>
        ) : (
          filtered.map((c) => {
            const companyUsers = usersByCompany.get(c.id) ?? []
            const open = expanded.has(c.id)
            return (
              <Card key={c.id} className={cn(!c.active && 'opacity-80')}>
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
                  <button
                    type="button"
                    onClick={() => toggleExpand(c.id)}
                    aria-expanded={open}
                    aria-controls={`users-${c.id}`}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-sub text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/60"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
                        c.active ? 'bg-orange text-white' : 'border border-edge bg-subtle text-muted',
                      )}
                    >
                      {initials(c.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[15px] font-medium text-fg" title={c.name}>
                          {c.name}
                        </span>
                        <Badge variant={c.active ? 'success' : 'neutral'}>{c.active ? 'Ativa' : 'Inativa'}</Badge>
                        <Badge variant="info" icon={<Users size={11} />}>
                          {users.isLoading ? '…' : companyUsers.length} usuário(s)
                        </Badge>
                      </span>
                      <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                        {c.document && <span>CNPJ {c.document}</span>}
                        {c.email && (
                          <span className="inline-flex items-center gap-1">
                            <Mail size={12} aria-hidden="true" /> {c.email}
                          </span>
                        )}
                        {c.phone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone size={12} aria-hidden="true" /> {c.phone}
                          </span>
                        )}
                        <span>Desde {formatDate(c.created_at)}</span>
                      </span>
                    </span>
                    <ChevronDown
                      size={18}
                      className={cn('shrink-0 text-muted transition-transform', open && 'rotate-180')}
                      aria-hidden="true"
                    />
                  </button>
                  <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                    <Switch
                      checked={c.active}
                      onChange={() => setToggling(c)}
                      ariaLabel={c.active ? `Desativar ${c.name}` : `Ativar ${c.name}`}
                      className="mr-2"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<LineChart size={15} />}
                      aria-label={`Ver financeiro de ${c.name}`}
                      onClick={() => {
                        setActiveCompany(c.id)
                        navigate('/empresa')
                      }}
                    >
                      Ver financeiro
                    </Button>
                    <Button
                      size="sm"
                      variant="light"
                      icon={<UserPlus size={15} />}
                      onClick={() => setCreateFor({ open: true, company: c })}
                    >
                      Adicionar usuário
                    </Button>
                    <IconButton
                      size="sm"
                      label={`Editar ${c.name}`}
                      icon={<Pencil size={14} />}
                      onClick={() => setEditingCompany(c)}
                    />
                    <IconButton
                      size="sm"
                      label={`Excluir ${c.name}`}
                      icon={<Trash2 size={14} />}
                      onClick={() => setDeletingCompany(c)}
                      className="hover:border-negative/50 hover:text-negative"
                    />
                  </div>
                </div>

                {open && (
                  <div id={`users-${c.id}`} className="mt-5 border-t border-line pt-4">
                    {users.isLoading ? (
                      <PageSpinner label="Carregando usuários..." />
                    ) : companyUsers.length === 0 ? (
                      <EmptyState
                        className="py-6"
                        icon={<Users size={20} />}
                        title="Sem usuários"
                        description="Esta empresa ainda não tem acessos."
                        action={
                          <Button
                            size="sm"
                            icon={<UserPlus size={15} />}
                            onClick={() => setCreateFor({ open: true, company: c })}
                          >
                            Adicionar usuário
                          </Button>
                        }
                      />
                    ) : (
                      <UsersTable users={companyUsers} onEdit={setEditingUser} onDelete={setDeletingUser} />
                    )}
                  </div>
                )}
              </Card>
            )
          })
        )}

        {systemAdmins.length > 0 && !search && status === 'todas' && (
          <Card>
            <div className="mb-4 flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-edge bg-subtle text-yellow">
                <ShieldCheck size={18} />
              </span>
              <div>
                <h2 className="text-[15px] font-medium">Administradores do sistema</h2>
                <p className="text-xs text-muted">Usuários sem empresa vinculada</p>
              </div>
            </div>
            <UsersTable users={systemAdmins} onEdit={setEditingUser} onDelete={setDeletingUser} />
          </Card>
        )}
      </div>

      <CreateUserModal
        open={createFor.open}
        company={createFor.company}
        onClose={() => setCreateFor((s) => ({ ...s, open: false }))}
        onCreated={(cred) => {
          setCredentials(cred)
          if (createFor.company) setExpanded((s) => new Set(s).add(createFor.company!.id))
        }}
      />
      <CredentialsModal data={credentials} onClose={() => setCredentials(null)} />
      <EditUserModal
        user={editingUser}
        companyName={companyName(editingUser?.company_id ?? null)}
        onClose={() => setEditingUser(null)}
        onPasswordReset={setCredentials}
      />
      <CompanyEditModal company={editingCompany} onClose={() => setEditingCompany(null)} />
      <DeleteCompanyModal
        company={deletingCompany}
        userCount={deletingCompany ? (usersByCompany.get(deletingCompany.id)?.length ?? 0) : 0}
        loading={busy}
        onClose={() => setDeletingCompany(null)}
        onConfirm={() => void confirmDeleteCompany()}
      />
      <ConfirmDialog
        open={!!toggling}
        onClose={() => setToggling(null)}
        onConfirm={confirmToggle}
        loading={busy}
        tone={toggling?.active ? 'danger' : 'primary'}
        title={toggling?.active ? 'Desativar empresa' : 'Ativar empresa'}
        confirmLabel={toggling?.active ? 'Desativar' : 'Ativar'}
        message={
          toggling?.active ? (
            <p>
              Os usuários de <strong className="text-fg">{toggling?.name}</strong> perderão o acesso ao sistema até a
              empresa ser reativada. Os dados são mantidos.
            </p>
          ) : (
            <p>
              Reativar <strong className="text-fg">{toggling?.name}</strong>? Os usuários ativos voltarão a acessar o
              sistema.
            </p>
          )
        }
      />
      <ConfirmDialog
        open={!!deletingUser}
        onClose={() => setDeletingUser(null)}
        onConfirm={confirmDeleteUser}
        loading={busy}
        title="Excluir usuário"
        confirmLabel="Excluir usuário"
        message={
          <p>
            Excluir o acesso de <strong className="text-fg">{deletingUser?.full_name || deletingUser?.email}</strong>
            {deletingUser?.email ? ` (${deletingUser.email})` : ''}? O usuário não poderá mais entrar no sistema.
          </p>
        }
      />
    </div>
  )
}

function UsersTable({
  users,
  onEdit,
  onDelete,
}: {
  users: AdminUserListItem[]
  onEdit: (u: AdminUserListItem) => void
  onDelete: (u: AdminUserListItem) => void
}) {
  const { session } = useAuth()
  return (
    <Table>
      <THead>
        <tr>
          <TH>Nome</TH>
          <TH>E-mail</TH>
          <TH>Perfil</TH>
          <TH>Status</TH>
          <TH>Criado em</TH>
          <TH align="right">
            <span className="sr-only">Ações</span>
          </TH>
        </tr>
      </THead>
      <TBody>
        {users.map((u) => {
          const self = u.id === session?.user.id
          return (
            <TR key={u.id}>
              <TD className="whitespace-nowrap font-medium">
                {u.full_name || <span className="text-muted">Sem nome</span>}
                {self && <span className="ml-2 text-xs text-muted">(você)</span>}
              </TD>
              <TD className="whitespace-nowrap">{u.email}</TD>
              <TD>
                <Badge variant={u.role === 'company_user' ? 'info' : u.role === 'admin' ? 'warning' : 'comprado'}>
                  {u.role === 'company_admin' ? 'Administrador da empresa' : USER_ROLE_LABEL[u.role]}
                </Badge>
              </TD>
              <TD>
                <Badge variant={u.active ? 'success' : 'neutral'}>{u.active ? 'Ativo' : 'Inativo'}</Badge>
              </TD>
              <TD className="whitespace-nowrap tabular-nums text-muted">{formatDate(u.created_at)}</TD>
              <TD align="right" className="whitespace-nowrap">
                <div className="inline-flex gap-1">
                  <IconButton
                    size="sm"
                    label={`Editar ${u.full_name || u.email}`}
                    icon={<Pencil size={14} />}
                    onClick={() => onEdit(u)}
                  />
                  <IconButton
                    size="sm"
                    label={self ? 'Você não pode excluir o próprio usuário' : `Excluir ${u.full_name || u.email}`}
                    icon={<Trash2 size={14} />}
                    disabled={self}
                    onClick={() => onDelete(u)}
                    className="hover:border-negative/50 hover:text-negative"
                  />
                </div>
              </TD>
            </TR>
          )
        })}
      </TBody>
    </Table>
  )
}
