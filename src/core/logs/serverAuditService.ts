import { defaultDb } from '../../lib/supabase'
import { authService } from '../auth/service'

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

export const AUDIT_CACHE_TTL_MS = 120_000
const AUDIT_PAGE_CACHE_MAX_ENTRIES = 100
const auditPageCache = new Map<string, { expiresAt: number; page: AuditWorkspacePage }>()
const auditPageRequests = new Map<string, Promise<AuditWorkspacePage>>()
const auditRowsCache = new Map<string, { expiresAt: number; rows: ServerAuditLog[] }>()
const auditRowsRequests = new Map<string, Promise<ServerAuditLog[]>>()
let auditCacheGeneration = 0

function auditCacheScope(): string {
  return authService.getCurrentUser()?.id ?? 'anonymous'
}

/**
 * Reutiliza leituras por até 2 minutos. Ações que gravam auditoria NÃO
 * invalidam este cache; a atualização é sob demanda ou por refresh explícito.
 * O escopo do usuário e a limpeza em mudanças de autenticação evitam reutilizar
 * dados entre sessões/perfis com permissões diferentes.
 */
async function getCachedAuditRows(
  key: string,
  forceRefresh: boolean,
  fetchRows: () => Promise<ServerAuditLog[]>,
): Promise<ServerAuditLog[]> {
  const cached = auditRowsCache.get(key)
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.rows
  if (cached) auditRowsCache.delete(key)

  const pending = !forceRefresh ? auditRowsRequests.get(key) : undefined
  if (pending) {
    const generation = auditCacheGeneration
    const rows = await pending
    return generation === auditCacheGeneration ? rows : []
  }

  const generation = auditCacheGeneration
  const request = fetchRows()
  auditRowsRequests.set(key, request)
  try {
    const rows = await request
    if (generation !== auditCacheGeneration) return []
    if (auditRowsRequests.get(key) === request) {
      if (auditRowsCache.size >= AUDIT_PAGE_CACHE_MAX_ENTRIES) {
        const oldestKey = auditRowsCache.keys().next().value
        if (oldestKey) auditRowsCache.delete(oldestKey)
      }
      auditRowsCache.set(key, { rows, expiresAt: Date.now() + AUDIT_CACHE_TTL_MS })
    }
    return rows
  } finally {
    if (auditRowsRequests.get(key) === request) auditRowsRequests.delete(key)
  }
}

// Limpa dados e requisições quando a identidade/permissões da sessão mudam.
// Alguns consumidores/testes isolam authService com mocks parciais.
if (typeof authService.onAuthChange === 'function') {
  authService.onAuthChange(() => {
    auditCacheGeneration++
    auditPageCache.clear()
    auditPageRequests.clear()
    auditRowsCache.clear()
    auditRowsRequests.clear()
  })
}

function rememberAuditPage(key: string, page: AuditWorkspacePage): void {
  if (auditPageCache.size >= AUDIT_PAGE_CACHE_MAX_ENTRIES) {
    const oldestKey = auditPageCache.keys().next().value
    if (oldestKey) auditPageCache.delete(oldestKey)
  }
  auditPageCache.set(key, { page, expiresAt: Date.now() + AUDIT_CACHE_TTL_MS })
}

/**
 * Auditoria somente leitura. RLS continua sendo a autoridade de autorização;
 * filtros e cursor apenas restringem o conjunto retornado.
 */
export const serverAuditService = {
  async getMy(limit = 50, offset = 0, forceRefresh = false): Promise<ServerAuditLog[]> {
    const bounds = pageBounds(limit, offset)
    if (bounds.limit === 0) return []
    const cacheKey = JSON.stringify({ scope: auditCacheScope(), type: 'mine', limit: bounds.limit, offset: bounds.offset })
    return getCachedAuditRows(cacheKey, forceRefresh, async () => {
      const db = requireDb()
      let query = db.from('app_audit_logs').select('*').order('timestamp', { ascending: false })
      if (bounds.offset > 0) query = query.range(bounds.offset, bounds.offset + bounds.limit - 1)
      const { data, error } = await query.limit(bounds.limit)
      if (error) {
        if (error.code === 'PGRST301' || error.code === '42P01') return []
        throw error
      }
      return (data ?? []).map(normalize)
    })
  },

  async getByActor(
    actorId: string,
    limit = 50,
    offset = 0,
    forceRefresh = false,
  ): Promise<ServerAuditLog[]> {
    const bounds = pageBounds(limit, offset)
    if (bounds.limit === 0) return []
    const cacheKey = JSON.stringify({
      scope: auditCacheScope(),
      actorId,
      limit: bounds.limit,
      offset: bounds.offset,
    })
    return getCachedAuditRows(cacheKey, forceRefresh, async () => {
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
    })
  },

  async getByWorkspace(
    workspaceId: string,
    limit = AUDIT_WINDOW_LIMIT,
    offset = 0,
    forceRefresh = false,
  ): Promise<ServerAuditLog[]> {
    const bounds = pageBounds(limit, offset)
    if (bounds.limit === 0) return []
    const cacheKey = JSON.stringify({
      scope: auditCacheScope(),
      workspaceId,
      limit: bounds.limit,
      offset: bounds.offset,
    })
    return getCachedAuditRows(cacheKey, forceRefresh, async () => {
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
    })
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
    forceRefresh = false,
  ): Promise<AuditWorkspacePage> {
    const remaining = Math.max(0, AUDIT_WINDOW_LIMIT - Math.max(0, loadedCount))
    if (remaining === 0) return { rows: [], nextCursor: null, hasMore: false }

    const pageSize = Math.min(AUDIT_FETCH_PAGE_SIZE, remaining)
    const cacheKey = JSON.stringify({
      scope: auditCacheScope(),
      workspaceId,
      cursor,
      periodDays: filters.periodDays ?? null,
      action: filters.action ?? null,
      actorId: filters.actorId ?? null,
      loadedCount,
      pageSize,
    })
    const cached = auditPageCache.get(cacheKey)
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.page
    if (cached) auditPageCache.delete(cacheKey)

    const pending = !forceRefresh ? auditPageRequests.get(cacheKey) : undefined
    if (pending) {
      const generation = auditCacheGeneration
      const page = await pending
      return generation === auditCacheGeneration
        ? page
        : { rows: [], nextCursor: null, hasMore: false }
    }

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

    const generation = auditCacheGeneration
    auditPageRequests.set(cacheKey, request)
    try {
      const page = await request
      if (generation !== auditCacheGeneration) {
        return { rows: [], nextCursor: null, hasMore: false }
      }
      if (auditPageRequests.get(cacheKey) === request) rememberAuditPage(cacheKey, page)
      return page
    } finally {
      if (auditPageRequests.get(cacheKey) === request) auditPageRequests.delete(cacheKey)
    }
  }
}
