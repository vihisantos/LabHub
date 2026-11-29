import { defaultDb } from '../../lib/supabase'

/** Janela máxima de histórico carregado por consulta (limite antigo: 200). */
export const AUDIT_WINDOW_LIMIT = 500
/** Tamanho de cada página exibida pela interface dentro dessa janela. */
export const AUDIT_PAGE_SIZE = 200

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

/**
 * Nenhuma paginação pode ultrapassar a janela de 500 registros — inclusive se
 * um chamador tentar enviar `limit`/`offset` arbitrários.
 */
function pageBounds(limit: number, offset: number): { limit: number; offset: number } {
  const safeOffset = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0
  const requested = Number.isFinite(limit) ? Math.floor(limit) : AUDIT_PAGE_SIZE
  return {
    offset: safeOffset,
    limit: Math.max(0, Math.min(requested, AUDIT_WINDOW_LIMIT - safeOffset)),
  }
}

/**
 * Auditoria server-based (`public.app_audit_logs`, migration 054).
 * A segurança vem da RLS `app_audit_logs_select` (super admin OU membro do
 * workspace) — nunca de parâmetros do chamador. Escrita é append-only via
 * service_role/owner; nada aqui insere/altera/remove.
 */
export const serverAuditService = {
  /** Últimos N logs visíveis ao chamador (RLS limita por pertencimento). */
  async getMy(limit = 50, offset = 0): Promise<ServerAuditLog[]> {
    const bounds = pageBounds(limit, offset)
    if (bounds.limit === 0) return []
    const db = requireDb()
    let query = db
      .from('app_audit_logs')
      .select('*')
      .order('timestamp', { ascending: false })
    if (bounds.offset > 0) {
      query = query.range(bounds.offset, bounds.offset + bounds.limit - 1)
    }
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
    let query = db
      .from('app_audit_logs')
      .select('*')
      .eq('actor_id', actorId)
      .order('timestamp', { ascending: false })
    if (bounds.offset > 0) {
      query = query.range(bounds.offset, bounds.offset + bounds.limit - 1)
    }
    const { data, error } = await query.limit(bounds.limit)
    if (error) {
      if (error.code === 'PGRST301' || error.code === '42P01') return []
      throw error
    }
    return (data ?? []).map(normalize)
  },

  /**
   * Logs de um workspace específico — super admin (outros recebem [] via RLS).
   * `workspace_id` continua sendo filtrado no banco; paginação não altera escopo.
   */
  async getByWorkspace(
    workspaceId: string,
    limit = AUDIT_WINDOW_LIMIT,
    offset = 0,
  ): Promise<ServerAuditLog[]> {
    const bounds = pageBounds(limit, offset)
    if (bounds.limit === 0) return []
    const db = requireDb()
    let query = db
      .from('app_audit_logs')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('timestamp', { ascending: false })
    if (bounds.offset > 0) {
      query = query.range(bounds.offset, bounds.offset + bounds.limit - 1)
    }
    const { data, error } = await query.limit(bounds.limit)
    if (error) {
      if (error.code === 'PGRST301' || error.code === '42P01') return []
      throw error
    }
    return (data ?? []).map(normalize)
  },
}
