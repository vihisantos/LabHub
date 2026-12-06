import { useCallback, useEffect, useState } from 'react'
import {
  AUDIT_WINDOW_LIMIT,
  serverAuditService,
  type ServerAuditLog,
} from './serverAuditService'
import { authService } from '../auth/service'

/** Atividade do usuário logado (home "Atividade Recente" = somente as minhas). */
export function useMyLogs(limit = 50) {
  const [logs, setLogs] = useState<ServerAuditLog[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true)
    try {
      const actorId = authService.getCurrentUser()?.id ?? ''
      const data = actorId ? await serverAuditService.getByActor(actorId, limit, 0, forceRefresh) : []
      setLogs(data)
    } catch {
      setLogs([])
    } finally {
      setLoading(false)
    }
  }, [limit])

  useEffect(() => {
    void load()
  }, [load])

  return { logs, loading, reload: () => load(true) }
}

export function useWorkspaceLogs(workspaceId: string | null, limit = AUDIT_WINDOW_LIMIT) {
  const [logs, setLogs] = useState<ServerAuditLog[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true)
    try {
      const data = workspaceId
        ? await serverAuditService.getByWorkspace(workspaceId, limit, 0, forceRefresh)
        : await serverAuditService.getMy(limit, 0, forceRefresh)
      setLogs(data)
    } catch {
      setLogs([])
    } finally {
      setLoading(false)
    }
  }, [workspaceId, limit])

  useEffect(() => {
    void load()
  }, [load])

  // O refresh explícito ignora o cache; a carga normal respeita os 2 minutos.
  return { logs, loading, reload: () => load(true) }
}

export function useActorLogs(actorId: string, limit = 50) {
  const [logs, setLogs] = useState<ServerAuditLog[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true)
    try {
      const data = actorId ? await serverAuditService.getByActor(actorId, limit, 0, forceRefresh) : []
      setLogs(data)
    } catch {
      setLogs([])
    } finally {
      setLoading(false)
    }
  }, [actorId, limit])

  useEffect(() => {
    void load()
  }, [load])

  return { logs, loading, reload: () => load(true) }
}