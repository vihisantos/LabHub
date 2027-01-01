import { defaultDb } from './supabase'

export function clearLocalData(): void {
  const keys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key && key.startsWith('labhub_')) keys.push(key)
  }
  for (const key of keys) localStorage.removeItem(key)

  if (typeof indexedDB !== 'undefined') {
    const req = indexedDB.deleteDatabase('labhub')
    req.onerror = () => console.warn('[Reset] Falha ao apagar IndexedDB', req.error)
  }
}

export async function wipeAllData(): Promise<void> {
  if (!defaultDb) {
    throw new Error('Supabase não configurado. Não foi possível validar a sessão.')
  }
  const { data, error } = await defaultDb.auth.getSession()
  const token = data.session?.access_token
  if (error || !token) {
    throw new Error('Sessão indisponível ou expirada. Entre novamente para continuar.')
  }

  const resp = await fetch('/api/admin/wipe', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
  })
  if (!resp.ok) {
    const body = await resp.json().catch(() => null)
    throw new Error(body?.error || `Falha ao apagar dados no servidor (HTTP ${resp.status})`)
  }
  clearLocalData()
}
