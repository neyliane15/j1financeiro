import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { rememberClient } from '@/components/layout/nav'
import { useClients } from './queries'

/** Cliente atual a partir de `/cliente/:id/...` + lista para o seletor. Guarda o último cliente aberto. */
export function useClientRoute() {
  const { id = '' } = useParams<{ id: string }>()
  const clients = useClients()
  const client = clients.data?.find((c) => c.id === id) ?? null

  useEffect(() => {
    if (id && client) rememberClient(id)
  }, [id, client])

  return { id, clients, client }
}
