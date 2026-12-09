import { authService } from '../auth/service'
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
let actorCacheGeneration = 0

/** Descarta também resultados de consultas que ainda estavam em andamento. */
function invalidateActorCache(): void {
  actorCacheGeneration++
  actorCache.clear()
  actorRequests.clear()
}

// O listener do Supabase invalida imediatamente na troca da sessão, antes mesmo
// de o perfil novo terminar de carregar no authService. Renovação de token não
// altera identidade nem permissões e, portanto, não precisa limpar o cache.
if (defaultDb?.auth?.onAuthStateChange) {
  defaultDb.auth.onAuthStateChange((event) => {
    if (event !== 'TOKEN_REFRESHED') invalidateActorCache()
  })
}

// Também invalida quando o perfil/permissões/memberships publicados pelo
// authService mudam, inclusive refreshProfile dentro da mesma sessão.
if (typeof authService.onAuthChange === 'function') {
  authService.onAuthChange(() => invalidateActorCache())
}

/**
 * Resolve `@username` pela fonte autoritativa de identidade: a mesma conversão
 * usada no login (`buildUserEmail`) mais `public.profiles.email`. Nunca faz
 * busca textual em `app_audit_logs` — o filtro posterior é feito por actor_id.
 *
 * O cache e a deduplicação são isolados por usuário autenticado. Uma resposta
 * iniciada antes de logout/troca de sessão/permissões é descartada e nunca
 * reaproveitada por outra sessão.
 *
 * Fail-closed: sem sessão, sem supabase, sem perfil, e-mail ambíguo ou erro de
 * consulta resulta em `null` (nenhum evento é exposto). A RLS de `profiles`
 * continua decidindo quais perfis o chamador pode resolver.
 */
export async function resolveAuditActor(username: string): Promise<ResolvedAuditActor | null> {
  const normalized = username.trim().toLowerCase().replace(/[^a-z0-9.-]/g, '')
  const userId = authService.getCurrentUser()?.id
  if (!normalized || !userId || !defaultDb) return null

  const generation = actorCacheGeneration
  const cacheKey = JSON.stringify({ userId, username: normalized })
  const cached = actorCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.actor
  if (cached) actorCache.delete(cacheKey)

  const pending = actorRequests.get(cacheKey)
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
  })().then((actor) => {
    // A sessão/permissão pode ter mudado enquanto a consulta estava pendente.
    if (
      generation !== actorCacheGeneration ||
      authService.getCurrentUser()?.id !== userId
    ) return null

    actorCache.set(cacheKey, { actor, expiresAt: Date.now() + ACTOR_CACHE_TTL_MS })
    return actor
  })

  // A Promise compartilhada já inclui a validação de sessão: nenhum chamador
  // deduplicado consegue receber o resultado bruto de uma sessão anterior.
  actorRequests.set(cacheKey, request)
  try {
    return await request
  } finally {
    // Uma requisição antiga nunca remove a requisição nova da mesma chave.
    if (actorRequests.get(cacheKey) === request) actorRequests.delete(cacheKey)
  }
}
