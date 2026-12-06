import { defaultDb } from '../../lib/supabase'

/** Limite total por consulta lógica; a interface busca páginas menores sob demanda. */
export const AUDIT_WINDOW_LIMIT = 500
/** Tamanho de página legado usado pela tela Admin. */
export const AUDIT_PAGE_SIZE = 200
/** Quantidade de eventos transferidos por página sob demanda. */
export const AUDIT_FETCH_PAGE_SIZE = 50

export interface ServerAuditLog {
  id: string
  workspace_id: string | null
  actor_id: string | null
  actor_name: string
  action: string
  entity: string
  entity_id: string
  entity_label: string
  meta: Record<string, any>
  timestamp: string
}

export interface AuditCursor {
  timestamp: string
  id: string
}

export interface AuditWorkspaceFilters {
  periodDays?: number
  action?: string | null
  actorId?: string | null
  search?: string | null
}

export interface AuditWorkspacePage {
  rows: ServerAuditLog[]
  nextCursor: AuditCursor | null
  hasMore: boolean
}

function requireDb() {
  if (!defaultDb) throw new Error('Supabase não configurado. Verifique as variáveis de ambiente.')
  return defaultDb
}

function normalize(row: any): ServerAuditLog {
  return {
    id: row.id,
    workspace_id: row.workspace_id ?? null,
    actor_id: row.actor_id ?? null,
    actor_name: row.actor_name ?? '',
    action: row.action ?? '',
    entity: row.entity ?? 'user',
    entity_id: row.entity_id ?? '',
    entity_label: row.entity_label ?? '',
    meta: row.meta ?? {},
    timestamp: row.timestamp ?? new Date().toISOString(),
  }
}

function pageBounds(limit: number, offset: number): { limit: number; offset: number } {
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0
  const requested = Number.isFinite(limit) ? Math.floor(limit) : AUDIT_PAGE_SIZE
  return {
    offset: safeOffset,
    limit: Math.max(0, Math.min(requested, AUDIT_WINDOW_LIMIT - safeOffset)),
  }
}

const AUDIT_PAGE_CACHE_TTL_MS = 120_000
const AUDIT_PAGE_CACHE_MAX_ENTRIES = 100
const auditPageCache = new Map<string, { expiresAt: number; page: AuditWorkspacePage }>()
const auditPageRequests = new Map<string, Promise<AuditWorkspacePage>>()

function rememberAuditPage(key: string, page: AuditWorkspacePage): void {
  if (auditPageCache.size >= AUDIT_PAGE_CACHE_MAX_ENTRIES) {
    const oldestKey = auditPageCache.keys().next().value
    if (oldestKey) auditPageCache.delete(oldestKey)
  }
  auditPageCache.set(key, { page, expiresAt: Date.now() + AUDIT_PAGE_CACHE_TTL_MS })
}

/**
 * Auditoria somente leitura. RLS continua sendo a autoridade de autorização;
 * filtros e cursor apenas restringem o conjunto retornado.
 */
export const serverAuditService = {
  async getMy(limit = 50, offset = 0): Promise<ServerAuditLog[]> {
    const bounds = pageBounds(limit, offset)
    if (bounds.limit === 0) return []
    const db = requireDb()
    let query = db.from('app_audit_logs').select('*').order('timestamp', { ascending: false })
    if (bounds.offset > 0) query = query.range(bounds.offset, bounds.offset + bounds.limit - 1)
    const { data, error } = await query.limit(bounds.limit)
    if (error) {
      if (error.code === 'PGRST301' || error.code === '42P01') return []
      throw error
    }
    return (data ?? []).map(normalize)
  },

  async getByActor(actorId: string, limit = 50, offset = 0): Promise<ServerAuditLog[]> {
    const bounds = pageBounds(limit, offset)
    if (bounds.limit === 0) return []
    const db = requireDb()
    let query = db.from('app_audit_logs').select('*').eq('actor_id', actorId)
      .order('timestamp', { ascending: false })
    if (bounds.offset > 0) query = query.range(bounds.offset, bounds.offset + bounds.limit - 1)
    const { data, error } = await query.limit(bounds.limit)
    if (error) {
      if (error.code === 'PGRST301' || error.code === '42P01') return []
      throw error
    }
    return (data ?? []).map(normalize)
  },

  async getByWorkspace(
    workspaceId: string,
    limit = AUDIT_WINDOW_LIMIT,
    offset = 0,
  ): Promise<ServerAuditLog[]> {
    const bounds = pageBounds(limit, offset)
    if (bounds.limit === 0) return []
    const db = requireDb()
    let query = db.from('app_audit_logs').select('*').eq('workspace_id', workspaceId)
      .order('timestamp', { ascending: false })
    if (bounds.offset > 0) query = query.range(bounds.offset, bounds.offset + bounds.limit - 1)
    const { data, error } = await query.limit(bounds.limit)
    if (error) {
      if (error.code === 'PGRST301' || error.code === '42P01') return []
      throw error
    }
    return (data ?? []).map(normalize)
  },

  /**
   * Página keyset: timestamp + id garantem ordenação estável mesmo quando
   * vários eventos compartilham o mesmo timestamp. O teto de 500 é mantido.
   */
  async getByWorkspacePage(
    workspaceId: string,
    cursor: AuditCursor | null = null,
    filters: AuditWorkspaceFilters = {},
    loadedCount = 0,
  ): Promise<AuditWorkspacePage> {
    const remaining = Math.max(0, AUDIT_WINDOW_LIMIT - Math.max(0, loadedCount))
    if (remaining === 0) return { rows: [], nextCursor: null, hasMore: false }

    const pageSize = Math.min(AUDIT_FETCH_PAGE_SIZE, remaining)
    const cacheKey = JSON.stringify({
      workspaceId,
      cursor,
      periodDays: filters.periodDays ?? null,
      action: filters.action ?? null,
      actorId: filters.actorId ?? null,
      loadedCount,
      pageSize,
    })
    const cached = auditPageCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) return cached.page
    if (cached) auditPageCache.delete(cacheKey)

    const pending = auditPageRequests.get(cacheKey)
    if (pending) return pending

    const request = (async (): Promise<AuditWorkspacePage> => {
      const db = requireDb()
      let query = db.from('app_audit_logs').select('*').eq('workspace_id', workspaceId)
        .order('timestamp', { ascending: false }).order('id', { ascending: false })

      if (filters.periodDays && filters.periodDays > 0) {
        const since = new Date(Date.now() - filters.periodDays * 24 * 60 * 60 * 1000).toISOString()
        query = query.gte('timestamp', since)
      }
      if (filters.action) query = query.eq('action', filters.action)
      if (filters.actorId) query = query.eq('actor_id', filters.actorId)
      if (cursor) {
        query = query.or(`timestamp.lt.${cursor.timestamp},and(timestamp.eq.${cursor.timestamp},id.lt.${cursor.id})`)
      }

      const { data, error } = await query.limit(pageSize + 1)
      if (error) {
        if (error.code === 'PGRST301' || error.code === '42P01') {
          return { rows: [], nextCursor: null, hasMore: false }
        }
        throw error
      }

      const fetched = (data ?? []).map(normalize)
      const hasMore = fetched.length > pageSize && loadedCount + pageSize < AUDIT_WINDOW_LIMIT
      const rows = fetched.slice(0, pageSize)
      const last = rows[rows.length - 1]
      return {
        rows,
        nextCursor: hasMore && last ? { timestamp: last.timestamp, id: last.id } : null,
        hasMore,
      }
    })()

    auditPageRequests.set(cacheKey, request)
    try {
      const page = await request
      rememberAuditPage(cacheKey, page)
      return page
    } finally {
      auditPageRequests.delete(cacheKey)
    }
  }
}
