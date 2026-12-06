import { defaultDb } from '../../lib/supabase'
import { buildUserEmail } from '../auth/username'

export interface ResolvedAuditActor {
  username: string
  /** `profiles.id` — o mesmo identificador gravado em `app_audit_logs.actor_id`. */
  actorId: string
  label: string
}

const ACTOR_CACHE_TTL_MS = 60_000
const actorCache = new Map<string, { expiresAt: number; actor: ResolvedAuditActor | null }>()
const actorRequests = new Map<string, Promise<ResolvedAuditActor | null>>()

/**
 * Resolve `@username` pela fonte autoritativa de identidade: a mesma conversão
 * usada no login (`buildUserEmail`) mais `public.profiles.email`. Nunca faz
 * busca textual em `app_audit_logs` — o filtro posterior é feito por actor_id.
 *
 * Fail-closed: sem supabase, sem perfil, e-mail ambíguo ou erro de consulta
 * resulta em `null` (nenhum evento é exposto). A RLS de `profiles` continua
 * decidindo quais perfis o chamador pode resolver.
 */
export async function resolveAuditActor(username: string): Promise<ResolvedAuditActor | null> {
  const normalized = username.trim().toLowerCase().replace(/[^a-z0-9.-]/g, '')
  if (!normalized || !defaultDb) return null

  const cached = actorCache.get(normalized)
  if (cached && cached.expiresAt > Date.now()) return cached.actor
  if (cached) actorCache.delete(normalized)

  const pending = actorRequests.get(normalized)
  if (pending) return pending

  const request = (async (): Promise<ResolvedAuditActor | null> => {
    const { data, error } = await defaultDb
      .from('profiles')
      .select('id, name, email')
      .eq('email', buildUserEmail(normalized))

    if (error) {
      if (error.code === 'PGRST301' || error.code === '42P01') return null
      throw error
    }

    const rows = (data ?? []) as { id?: string; name?: string | null }[]
    if (rows.length !== 1 || !rows[0]?.id) return null
    return { username: normalized, actorId: rows[0].id, label: rows[0].name || normalized }
  })()

  actorRequests.set(normalized, request)
  try {
    const actor = await request
    actorCache.set(normalized, { actor, expiresAt: Date.now() + ACTOR_CACHE_TTL_MS })
    return actor
  } finally {
    actorRequests.delete(normalized)
  }
}
