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

/**
 * Auditoria por workspace (ou global para ADM ABS).
 * pageSize é opcional para preservar os consumidores existentes; quando
 * informado, a tela pode carregar páginas adicionais sob demanda, até 500.
 */
export function useWorkspaceLogs(
  workspaceId: string | null,
  limit = AUDIT_WINDOW_LIMIT,
  pageSize?: number,
) {
  const [logs, setLogs] = useState<ServerAuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)

  const fetchPage = useCallback(async (offset: number, forceRefresh = false) => {
    return workspaceId
      ? serverAuditService.getByWorkspace(workspaceId, pageSize ? pageSize + 1 : limit, offset, forceRefresh)
      : serverAuditService.getMy(pageSize ? pageSize + 1 : limit, offset, forceRefresh)
  }, [workspaceId, limit, pageSize])

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true)
    setLoadingMore(false)
    try {
      const data = await fetchPage(0, forceRefresh)
      setLogs(pageSize ? data.slice(0, pageSize) : data)
      setHasMore(Boolean(pageSize && data.length > pageSize && pageSize < limit))
    } catch {
      setLogs([])
      setHasMore(false)
    } finally {
      setLoading(false)
    }
  }, [fetchPage, pageSize, limit])

  const loadMore = useCallback(async () => {
    if (!pageSize || loading || loadingMore || !hasMore || logs.length >= limit) return
    setLoadingMore(true)
    try {
      const offset = logs.length
      const data = await fetchPage(offset)
      setLogs((current) => {
        const known = new Set(current.map((row) => row.id))
        return [...current, ...data.slice(0, pageSize).filter((row) => !known.has(row.id))]
      })
      setHasMore(data.length > pageSize && offset + pageSize < limit)
    } catch {
      setHasMore(false)
    } finally {
      setLoadingMore(false)
    }
  }, [pageSize, loading, loadingMore, hasMore, logs, limit, fetchPage])

  useEffect(() => {
    void load()
  }, [load])

  return { logs, loading, reload: () => load(true), loadMore, loadingMore, hasMore }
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
