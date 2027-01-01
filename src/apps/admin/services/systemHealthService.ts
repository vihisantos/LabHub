import { defaultDb } from '../../../lib/supabase'

export interface SystemHealthSnapshot {
  timestamp: number
  status: 'ok' | 'error'
  queue?: {
    status?: string
    fetched?: number | null
    delivered?: number | null
    failed?: number | null
    retried?: number | null
    acked?: number | null
  }
  chamados?: {
    enabled?: boolean
    claimed?: number | null
    published?: number | null
    retried?: number | null
    dead?: number | null
    reconciled?: number | null
    error?: string | null
    reconcile_error?: string | null
  }
  periodic?: Record<string, {
    checked?: number | null
    found?: number | null
    queued?: number | null
    sent?: number | null
    error?: string | null
  }>
}

export interface SystemHealthResponse {
  available: boolean
  last_tick: SystemHealthSnapshot | null
  periodic_heartbeat_age_seconds: number | null
  periodic_heartbeat_max_age_seconds: number
  snapshot_ttl_seconds: number
}

async function apiFetch<T>(path: string): Promise<T> {
  let token: string | undefined
  if (defaultDb) {
    const { data } = await defaultDb.auth.getSession()
    token = data.session?.access_token
  }
  const response = await fetch(path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = (body as Record<string, unknown>).error
    throw new Error(typeof message === 'string' ? message : `Erro ${response.status}`)
  }
  return body as T
}

export const systemHealthService = {
  get(): Promise<SystemHealthResponse> {
    return apiFetch<SystemHealthResponse>('/api/admin/system-health')
  },
}
