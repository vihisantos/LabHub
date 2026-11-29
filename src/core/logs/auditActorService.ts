import { defaultDb } from '../../lib/supabase'
import { buildUserEmail } from '../auth/username'

export interface ResolvedAuditActor {
  username: string
  /** `profiles.id` — o mesmo identificador gravado em `app_audit_logs.actor_id`. */
  actorId: string
  label: string
}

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
}
